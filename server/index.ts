// BRACKET NIGHT server: caching proxy + aggregator + SSE fan-out + static SPA.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { parseTournamentSlug, type CharacterInfo } from '../shared/model.js';
import { config } from './config.js';
import { Cache } from './lib/cache.js';
import { log } from './lib/log.js';
import { StartggClient } from './startgg/client.js';
import { CHARACTERS_QUERY } from './startgg/queries.js';
import { RawCharacters } from './startgg/raw.js';
import { HubRegistry, type TournamentHub } from './hub/TournamentHub.js';
import { LiveSource } from './hub/sources.js';
import { DemoSource, type DemoFixture } from './demo/DemoSource.js';
import { StartggStats } from './services/startggStats.js';
import { LuckyStatsClient, LuckyStatsService, probeLuckyStats } from './services/luckystats.js';
import { TwitchService } from './services/twitch.js';
import { NflService } from './services/nfl.js';
import { isLeague, LEAGUES, ScoresService } from './services/scores.js';
import { MatchupService } from './services/matchup.js';
import { isZip, LocalService } from './services/local.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const findUp = (rel: string) => [path.resolve(here, rel), path.resolve(here, '..', rel), path.resolve(process.cwd(), rel)].find((p) => fs.existsSync(p));

// ---- services ----
const cache = new Cache(config.redisUrl);
const sgg = new StartggClient(config.startggToken);
const sggStats = sgg.enabled ? new StartggStats(sgg, cache) : null;
const luckyClient = new LuckyStatsClient(config.luckyKey, cache);
const lucky = new LuckyStatsService(luckyClient, cache, config.luckyIncludeOnline);
const twitch = new TwitchService(config.twitchClientId, config.twitchClientSecret);
const nfl = new NflService();
const scores = new ScoresService();
const local = new LocalService(config.tomtomKey, config.transitlandKey);
const matchups = new MatchupService(sggStats, lucky);

const fixturePath = findUp('server/fixtures/demo.json') ?? findUp('fixtures/demo.json');
const demoFixture: DemoFixture | null = fixturePath ? JSON.parse(fs.readFileSync(fixturePath, 'utf8')) : null;
const charsPath = findUp('server/fixtures/characters.json') ?? findUp('fixtures/characters.json');
let characters: CharacterInfo[] = charsPath ? JSON.parse(fs.readFileSync(charsPath, 'utf8')) : [];

const hubs = new HubRegistry(config.maxHubs, (key) => {
  if (key.startsWith('demo')) {
    if (!demoFixture) throw new Error('No demo fixture recorded (npm run record -- <slug>)');
    const speed = Number(key.split('@')[1]) || config.demoSpeed;
    return new DemoSource(demoFixture, Math.min(200, Math.max(1, speed)));
  }
  const [slug, eventId] = key.split('#');
  return new LiveSource(sgg, slug, eventId || undefined);
});

function hubKey(q: { t?: string; event?: string; speed?: string }): string {
  const t = (q.t ?? '').trim();
  if (!t || t === 'demo') return q.speed ? `demo@${Number(q.speed) || config.demoSpeed}` : 'demo';
  const slug = parseTournamentSlug(t);
  if (!slug) throw Object.assign(new Error('Invalid tournament URL or slug'), { statusCode: 400 });
  if (!sgg.enabled) throw Object.assign(new Error('Server has no STARTGG_TOKEN; only demo mode is available'), { statusCode: 503 });
  const ev = q.event && /^\d{1,12}$/.test(q.event) ? q.event : '';
  return `${slug}#${ev}`;
}

async function readyHub(q: { t?: string; event?: string; speed?: string }): Promise<TournamentHub> {
  const hub = hubs.getOrCreate(hubKey(q));
  await hub.ready();
  if (hub.source.kind === 'live') {
    matchups.warmRatings(hub);
    if (lucky.enabled && config.luckyRegion) void lucky.regionPR(config.luckyRegion);
  }
  return hub;
}

// ---- app ----
const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 64 * 1024 });

await app.register(helmet, {
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://player.twitch.tv', 'https://embed.twitch.tv'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      connectSrc: ["'self'"],
      frameSrc: ['https://player.twitch.tv', 'https://embed.twitch.tv', 'https://www.twitch.tv', 'https://clips.twitch.tv'],
      mediaSrc: ["'self'", 'blob:', 'https:'],
      frameAncestors: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false, // Twitch iframes are not COEP-compliant
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  hsts: config.isProd ? { maxAge: 15552000, includeSubDomains: false } : false,
});

await app.register(rateLimit, {
  global: false,
});

app.setErrorHandler((err: Error & { statusCode?: number }, _req, reply) => {
  const code = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
  if (code >= 500) log.error('request failed', { msg: err.message });
  reply.code(code).send({ error: err.message });
});

const requireAdmin = (req: FastifyRequest, reply: FastifyReply): boolean => {
  if (!config.adminKey) return true;
  if (req.headers['x-admin-key'] === config.adminKey) return true;
  reply.code(401).send({ error: 'Admin key required' });
  return false;
};

app.get('/health', async () => ({
  ok: true,
  uptimeSec: Math.round(process.uptime()),
  startgg: !sgg.enabled ? 'no-token' : sgg.stats.lastError && !sgg.stats.lastOkAt ? 'error' : 'ok',
  redis: cache.status(),
  luckystats: luckyClient.status.state,
  twitch: twitch.enabled ? 'ok' : 'disabled',
  demo: Boolean(demoFixture),
  hubs: hubs.all().length,
}));

const limited = { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } };

app.get('/api/config', limited, async () => ({
  parents: config.publicHostnames,
  twitchHelix: twitch.enabled,
  luckystats: { enabled: luckyClient.status.enabled, state: luckyClient.status.state },
  demoDefault: config.demo,
  hasStartgg: sgg.enabled,
  nfl: config.nflEnabled,
  adminKeyRequired: Boolean(config.adminKey),
  local: { traffic: local.trafficEnabled, transit: local.transitEnabled },
}));

app.get('/api/characters', async (_req, reply) => {
  reply.header('Cache-Control', 'public, max-age=86400');
  return characters;
});

app.get<{ Querystring: { t?: string; event?: string; speed?: string } }>('/api/tournament', limited, async (req) => {
  const hub = await readyHub(req.query);
  return hub.snapshot();
});

// SSE: one snapshot on connect, then patches from the hub's single shared poller.
app.get<{ Querystring: { t?: string; event?: string; speed?: string } }>('/api/stream', limited, async (req, reply) => {
  let hub: TournamentHub;
  try {
    hub = await readyHub(req.query);
  } catch (e) {
    const err = e as Error & { statusCode?: number };
    reply.code(err.statusCode ?? 502).send({ error: err.message });
    return reply;
  }
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (event: string, data: unknown, id?: number) => {
    raw.write(`${id != null ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  raw.write('retry: 3000\n\n');
  send('snapshot', hub.snapshot(), hub.seq);
  send('status', hub.status);
  const unsub = hub.subscribe({ send });
  const hb = setInterval(() => raw.write(`: hb ${Date.now()}\n\n`), 20_000);
  req.raw.on('close', () => {
    clearInterval(hb);
    unsub();
  });
});

app.get<{ Querystring: { t?: string; event?: string; speed?: string; set?: string; auto?: string } }>(
  '/api/matchup',
  limited,
  async (req) => {
    const hub = await readyHub(req.query);
    if (!req.query.set || req.query.set.length > 64) throw Object.assign(new Error('set is required'), { statusCode: 400 });
    return matchups.build(hub, req.query.set, req.query.auto !== '1');
  },
);

// Bracket-wide odds: win probability for every unfinished set, from cached data only.
app.get<{ Querystring: { t?: string; event?: string; speed?: string } }>('/api/odds', limited, async (req) => {
  const hub = await readyHub(req.query);
  return { bySet: await matchups.odds(hub) };
});

app.get<{ Querystring: { t?: string; event?: string; entrant?: string } }>('/api/player', limited, async (req) => {
  const hub = await readyHub(req.query);
  const e = req.query.entrant ? hub.state?.entrants[req.query.entrant] : undefined;
  if (!e) throw Object.assign(new Error('entrant not found'), { statusCode: 404 });
  const local = matchups.localRatings(hub)?.get(e.player.playerId) ?? null;
  let profile: unknown = null;
  let luckyState = 'disabled';
  if (lucky.enabled && hub.source.kind === 'live') {
    try {
      profile = await lucky.profile(e.player);
      luckyState = profile === 'private' ? 'private' : profile ? 'ok' : 'not-found';
    } catch (err) {
      luckyState = `unavailable: ${(err as Error).message}`;
    }
  }
  const pr = config.luckyRegion && e.player.userId ? (await lucky.regionPR(config.luckyRegion))?.byUser[e.player.userId] ?? null : null;
  return { entrant: e, local, lucky: { state: luckyState, profile }, prRank: pr };
});

app.get<{ Querystring: { t?: string; event?: string } }>('/api/pr', limited, async (req) => {
  if (!config.luckyRegion || !lucky.enabled) return { region: null, byEntrant: {} };
  const hub = await readyHub(req.query);
  const pr = await lucky.regionPR(config.luckyRegion);
  const byEntrant: Record<string, number> = {};
  for (const e of Object.values(hub.state?.entrants ?? {})) {
    const r = e.player.userId ? pr?.byUser[e.player.userId] : undefined;
    if (r) byEntrant[e.id] = r;
  }
  return { region: config.luckyRegion, provisional: pr?.source !== 'published', byEntrant };
});

app.get<{ Querystring: { channels?: string } }>('/api/twitch/status', limited, async (req) => {
  if (!twitch.enabled) return { enabled: false, channels: {} };
  const logins = (req.query.channels ?? '').split(',').slice(0, 20);
  return { enabled: true, channels: await twitch.status(logins) };
});

app.get('/api/nfl', limited, async () => {
  if (!config.nflEnabled) return { enabled: false, game: null };
  return { enabled: true, game: await nfl.current(), error: nfl.lastError };
});

app.get('/api/scores/leagues', async () => Object.entries(LEAGUES).map(([id, l]) => ({ id, label: l.label })));

app.get<{ Querystring: { league?: string } }>('/api/scores', limited, async (req, reply) => {
  const league = (req.query.league ?? '').toLowerCase();
  if (!isLeague(league)) return reply.code(400).send({ error: 'Unknown league' });
  return scores.board(league);
});

app.get('/api/scores/tonight', limited, async () => ({ boards: await scores.all() }));

app.get<{ Querystring: { league?: string; id?: string } }>('/api/scores/game', limited, async (req, reply) => {
  const league = (req.query.league ?? '').toLowerCase();
  const id = req.query.id ?? '';
  if (!isLeague(league) || !/^\d{1,15}$/.test(id)) return reply.code(400).send({ error: 'Need league and numeric game id' });
  try {
    return await scores.game(league, id);
  } catch (e) {
    return reply.code(502).send({ error: `Gamecast unavailable: ${(e as Error).message}` });
  }
});

// Weather / traffic / transit around a US ZIP code.
const localRoute = (fn: (zip: string) => Promise<unknown>) => async (req: FastifyRequest<{ Querystring: { zip?: string } }>, reply: FastifyReply) => {
  const zip = (req.query.zip ?? '').trim();
  if (!isZip(zip)) return reply.code(400).send({ error: 'Enter a 5-digit US ZIP code' });
  try {
    return await fn(zip);
  } catch (e) {
    const err = e as Error & { statusCode?: number };
    return reply.code(err.statusCode ?? 502).send({ error: err.statusCode ? err.message : `Upstream error: ${err.message}` });
  }
};
app.get('/api/local/weather', limited, localRoute((z) => local.weather(z)));
app.get('/api/local/traffic', limited, localRoute((z) => local.traffic(z)));
app.get('/api/local/transit', limited, localRoute((z) => local.transit(z)));

// Traffic-flow map tiles (TomTom), proxied so the API key never reaches the browser.
app.get<{ Params: { z: string; x: string; y: string } }>(
  '/api/tiles/traffic/:z/:x/:y.png',
  { config: { rateLimit: { max: 900, timeWindow: '1 minute' } } },
  async (req, reply) => {
    const [z, x, y] = [req.params.z, req.params.x, req.params.y].map(Number);
    if (![z, x, y].every(Number.isInteger) || z < 3 || z > 18 || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) return reply.code(400).send({ error: 'Bad tile' });
    try {
      const t = await local.trafficTile(z, x, y);
      return reply.header('Content-Type', t.type).header('Cache-Control', 'public, max-age=120').send(t.body);
    } catch (e) {
      const err = e as Error & { statusCode?: number };
      return reply.code(err.statusCode ?? 502).send({ error: err.message });
    }
  },
);

app.get('/api/admin/status', limited, async () => ({
  startgg: { enabled: sgg.enabled, ...sgg.stats, queue: sgg.bucket.pending, tokens: Math.floor(sgg.bucket.available()) },
  luckystats: { ...luckyClient.status, regionSlug: config.luckyRegion || null },
  redis: cache.status(),
  twitch: { enabled: twitch.enabled, lastError: twitch.lastError },
  nfl: { enabled: config.nflEnabled, lastError: nfl.lastError },
  scores: { lastError: scores.lastError },
  local: { traffic: local.trafficEnabled, transit: local.transitEnabled, lastError: local.lastError },
  hubs: hubs.all().map((h) => ({
    key: h.key,
    kind: h.source.kind,
    subscribers: h.subscriberCount,
    status: h.status,
    sets: Object.keys(h.state?.sets ?? {}).length,
    ratings: matchups.localRatings(h)?.progress ?? null,
  })),
}));

app.post<{ Querystring: { t?: string; event?: string } }>('/api/admin/luckystats/warm', limited, async (req, reply) => {
  if (!requireAdmin(req, reply)) return reply;
  if (!lucky.enabled) return { started: false, reason: 'LuckyStats disabled' };
  const hub = await readyHub(req.query);
  const players = Object.values(hub.state?.entrants ?? {}).map((e) => e.player);
  void lucky.warm(players).catch((e) => log.warn('warm failed', { msg: (e as Error).message }));
  if (config.luckyRegion) void lucky.regionPR(config.luckyRegion);
  return { started: true, total: players.length };
});

// Manual LuckyStats check from this server's IP. Spends one request of quota.
// Browser-friendly: /api/admin/luckystats/probe?key=<ADMIN_KEY>&ids=<startgg user id>,<startgg user id>
app.get<{ Querystring: { key?: string; ids?: string; source?: string } }>(
  '/api/admin/luckystats/probe',
  { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } },
  async (req, reply) => {
    if (config.adminKey && req.query.key !== config.adminKey && req.headers['x-admin-key'] !== config.adminKey)
      return reply.code(401).send({ error: 'Add ?key=<ADMIN_KEY> to the URL' });
    if (!config.luckyKey) return { ok: false, verdict: 'LUCKYSTATS_API_KEY is not set on this server.' };
    const ids = (req.query.ids ?? '1906561,985473')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[A-Za-z0-9_-]{1,40}$/.test(s))
      .slice(0, 10);
    if (!ids.length) return reply.code(400).send({ error: 'ids must be comma-separated start.gg user ids' });
    const source = ['startgg', 'parrygg', 'luckystats'].includes(req.query.source ?? '') ? req.query.source! : 'startgg';
    const result = await probeLuckyStats(config.luckyKey, ids, source);
    // A successful probe un-sticks the client so the dashboard starts using LuckyStats right away.
    if (result.ok) {
      luckyClient.status.state = 'ok';
      luckyClient.status.pausedUntil = null;
      luckyClient.status.lastError = null;
    }
    return result;
  },
);

app.post<{ Querystring: { t?: string; event?: string } }>('/api/admin/refresh', limited, async (req, reply) => {
  if (!requireAdmin(req, reply)) return reply;
  const hub = await readyHub(req.query);
  await hub.pollNow();
  return { ok: true };
});

// ---- static SPA ----
const webDist = findUp('dist/web');
if (webDist) {
  await app.register(fastifyStatic, {
    root: webDist,
    wildcard: true,
    cacheControl: false,
    setHeaders: (reply, filePath) => {
      // Hashed assets are immutable; index.html must always revalidate so deploys show up.
      reply.header('Cache-Control', filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/assets/') || /\.[a-z0-9]{2,5}(\?|$)/i.test(req.url))
      return reply.code(404).send({ error: 'Not found' });
    return reply.type('text/html').sendFile('index.html');
  });
} else {
  app.get('/', async () => 'BRACKET NIGHT API is running. Start the web app with `npm run dev`.');
}

// Refresh the character list from start.gg in the background (fixture is the fallback).
if (sgg.enabled) {
  sgg
    .query(CHARACTERS_QUERY, {}, RawCharacters, 6)
    .then((r) => {
      const list = (r.videogame?.characters ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        image: c.images?.find((i) => i.type === 'stockIcon')?.url ?? c.images?.[0]?.url ?? null,
      }));
      if (list.length) characters = list;
    })
    .catch(() => undefined);
}

await app.listen({ port: config.port, host: '0.0.0.0' });
log.info('bracket night listening', {
  port: config.port,
  startgg: sgg.enabled,
  luckystats: luckyClient.status.state,
  twitch: twitch.enabled,
  redis: cache.status(),
  demoFixture: Boolean(demoFixture),
});
