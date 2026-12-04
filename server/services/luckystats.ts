// LuckyStats official API client (https://luckystats.gg/api/v1), per LUCKYSTATS_INTEGRATION.md.
// Single choke point for every call: token bucket, header-synced hour/day budgets,
// priority + reserve thresholds, Retry-After pauses, 503 backoff, in-flight dedupe, caching.
// The API key never leaves this module (never logged, never serialized).
import { z } from 'zod';
import { TokenBucket } from '../lib/rateLimiter.js';
import type { Cache } from '../lib/cache.js';
import { log } from '../lib/log.js';

const BASE = 'https://luckystats.gg/api/v1';
const H = 3600_000;
const NIGHT = 12 * H;

export const LSPriority = { ON_STREAM: 0, CLICK: 1, CALLED: 2, PREFETCH: 3 } as const;

export type LSState = 'ok' | 'disabled' | 'invalid-key' | 'blocked' | 'quota' | 'paused' | 'degraded';

const TIERS: Record<string, { burst: number; batch: number }> = {
  free: { burst: 10, batch: 1 },
  premium: { burst: 30, batch: 25 },
  power: { burst: 60, batch: 25 }, // header value observed in production
  'power user': { burst: 60, batch: 25 },
  power_user: { burst: 60, batch: 25 },
};

// ---- Response schemas (lenient; refined from recorded fixtures) ----
const num = z.number().nullable().optional();
const str = z.string().nullable().optional();

export const LSAdvanced = z
  .object({ opkPlus: z.number(), defPlus: z.number(), neutralPlus: z.number(), overallPlus: z.number(), games: z.number() })
  .passthrough();

export const LSStreamPlayer = z
  .object({
    id: z.union([z.string(), z.number()]).transform(String),
    gamerTag: z.string(),
    startggUserId: z.union([z.string(), z.number()]).transform(String).nullable().optional(),
    parryggUserId: str,
    elo: num,
    eloRd: num,
    advancedStats: LSAdvanced.nullable().optional(),
    country: str,
    primaryRegion: str,
    regionRank: num,
    luckyRank: z.object({ rank: z.number(), points: z.number() }).nullable().optional(),
    characterId: num,
    characterName: str,
    tournamentCount: num,
    url: str,
  })
  .passthrough();
export type LSStreamPlayer = z.infer<typeof LSStreamPlayer>;

export const LSStreamPlayersResponse = z
  .object({
    players: z.array(LSStreamPlayer),
    matchup: z.object({ ok: z.boolean().optional(), player1Wins: num, player2Wins: num }).passthrough().nullable().optional(),
  })
  .passthrough();
export type LSStreamPlayersResponse = z.infer<typeof LSStreamPlayersResponse>;

export const LSProfile = z
  .object({
    id: z.union([z.string(), z.number()]).transform(String),
    gamerTag: z.string().optional(),
    url: str,
    elo: num,
    eloRd: num,
    eloRank: num,
    luckyRank: z.object({ rank: z.number(), points: z.number() }).nullable().optional(),
    playerClass: z.object({ name: z.string() }).passthrough().nullable().optional(),
    mainCharacter: z.unknown().optional(),
    mainCharacterPercentage: num,
    secondaryCharacter: z.unknown().optional(),
    secondaryCharacterPercentage: num,
    characterRatings: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
    advancedStats: LSAdvanced.nullable().optional(),
    primaryRegion: str,
    regionRank: num,
    tournamentCount: num,
    totalSets: num,
    socials: z.object({ twitter: str, twitch: str, youtube: str, discord: str }).passthrough().nullable().optional(),
    profileImageUrl: str,
    bio: str,
  })
  .passthrough();
export type LSProfile = z.infer<typeof LSProfile>;

export const LSRegion = z
  .object({
    rankings: z
      .object({
        source: str,
        rows: z
          .array(
            z
              .object({
                rank: z.number(),
                rating: num,
                elo: num,
                externalIds: z.object({ startggUserId: z.union([z.string(), z.number()]).transform(String).nullable().optional() }).passthrough().nullable().optional(),
              })
              .passthrough(),
          )
          .optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
  })
  .passthrough();

export interface ProbeResult {
  ok: boolean;
  status: number;
  verdict: string;
  challenged: boolean;
  url: string; // without the key
  quota: { tier: string | null; remainingHour: string | null; limitHour: string | null; remainingDay: string | null; limitDay: string | null; retryAfter: string | null };
  body: unknown;
  ms: number;
}

/**
 * One raw call to /stream/players, bypassing the client's pause/queue so it can be run by hand
 * (scripts/probe-luckystats.ts and GET /api/admin/luckystats/probe). Spends one request of quota.
 */
export async function probeLuckyStats(key: string, ids: string[], source = 'startgg'): Promise<ProbeResult> {
  const qs = new URLSearchParams({ ids: ids.join(','), source });
  const url = `${BASE}/stream/players?${qs}`;
  const t0 = Date.now();
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', 'User-Agent': 'BracketNight/1.0 (weekly Melee dashboard)' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let body: unknown = text.slice(0, 2000);
  try {
    body = JSON.parse(text);
  } catch {
    /* keep text */
  }
  const h = (k: string) => res.headers.get(k);
  const challenged = h('x-vercel-mitigated') === 'challenge' || (body as { error?: { code?: string } })?.error?.code === 'challenge';
  const verdict = challenged
    ? 'BLOCKED: Vercel bot checkpoint in front of the API (not a key or quota problem). Ask LuckyStats to exempt /api/v1.'
    : res.ok
      ? 'OK: LuckyStats answered. The dashboard will use it.'
      : res.status === 401
        ? 'Key rejected (401). Check LUCKYSTATS_API_KEY.'
        : res.status === 404
          ? 'Reached the API, but these ids are not on LuckyStats (404). Try other start.gg user ids.'
          : res.status === 429
            ? `Rate limited (429). Retry after ${h('retry-after') ?? '?'} s.`
            : `Unexpected HTTP ${res.status}.`;
  return {
    ok: res.ok,
    status: res.status,
    verdict,
    challenged,
    url,
    quota: {
      tier: h('x-ratelimit-tier'),
      remainingHour: h('x-ratelimit-remaining-hour'),
      limitHour: h('x-ratelimit-limit-hour'),
      remainingDay: h('x-ratelimit-remaining-day'),
      limitDay: h('x-ratelimit-limit-day'),
      retryAfter: h('retry-after'),
    },
    body,
    ms: Date.now() - t0,
  };
}

export class LuckyError extends Error {
  constructor(
    message: string,
    public status: number,
    public body?: unknown,
  ) {
    super(message);
  }
}

export interface LuckyStatus {
  enabled: boolean;
  state: LSState;
  tier: string;
  remainingHour: number | null;
  limitHour: number | null;
  remainingDay: number | null;
  limitDay: number | null;
  pausedUntil: number | null;
  batchSupported: boolean | null;
  lastError: string | null;
  warm: { done: number; total: number; running: boolean };
  calls: number;
}

export interface FetchLike {
  (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }): Promise<{
    status: number;
    headers: { get(name: string): string | null };
    text(): Promise<string>;
  }>;
}

export class LuckyStatsClient {
  private bucket: TokenBucket;
  private inflight = new Map<string, Promise<unknown>>();
  readonly status: LuckyStatus;
  private loggedMatchupShape = false;

  constructor(
    private key: string,
    private cache: Cache,
    private fetchImpl: FetchLike = fetch as unknown as FetchLike,
    private now: () => number = Date.now,
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.bucket = new TokenBucket({ capacity: 10, refillPerSec: 10 / 60, now });
    this.status = {
      enabled: Boolean(key),
      state: key ? 'ok' : 'disabled',
      tier: 'free',
      remainingHour: null,
      limitHour: 60,
      remainingDay: null,
      limitDay: 300,
      pausedUntil: null,
      batchSupported: null,
      lastError: null,
      warm: { done: 0, total: 0, running: false },
      calls: 0,
    };
  }

  get enabled() {
    return this.status.enabled && this.status.state !== 'invalid-key';
  }

  /** stream/players takes 1–10 ids. Whether free tier allows >1 is an open question (§3.1 Q1):
   *  try 10, and fall back to 1 permanently for the session on a 403. */
  get batchSize(): number {
    return this.status.batchSupported === false ? 1 : 10;
  }

  /** Reserve thresholds from the integration doc §5.4. */
  allowed(priority: number): boolean {
    const rem = this.status.remainingHour;
    const day = this.status.remainingDay;
    if (rem === 0 || day === 0) return false;
    if (rem != null && rem < 5 && priority > LSPriority.ON_STREAM) return false;
    if (rem != null && rem < 15 && priority >= LSPriority.PREFETCH) return false;
    return true;
  }

  private syncHeaders(h: { get(name: string): string | null }) {
    const n = (k: string) => {
      const v = h.get(k);
      return v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
    };
    const tier = h.get('x-ratelimit-tier');
    if (tier) {
      this.status.tier = tier;
      const t = TIERS[tier.toLowerCase()];
      if (t) this.bucket = new TokenBucket({ capacity: t.burst, refillPerSec: t.burst / 60, now: this.now });
    }
    this.status.limitHour = n('x-ratelimit-limit-hour') ?? this.status.limitHour;
    this.status.remainingHour = n('x-ratelimit-remaining-hour') ?? this.status.remainingHour;
    this.status.limitDay = n('x-ratelimit-limit-day') ?? this.status.limitDay;
    this.status.remainingDay = n('x-ratelimit-remaining-day') ?? this.status.remainingDay;
    if (this.status.remainingHour === 0 || this.status.remainingDay === 0) this.status.state = 'quota';
    else if (this.status.state === 'quota') this.status.state = 'ok';
  }

  /** Raw GET with all policies. Resolves parsed JSON; throws LuckyError for non-2xx. */
  async get(path: string, params: Record<string, string | number | boolean | undefined>, priority: number): Promise<unknown> {
    if (!this.enabled) throw new LuckyError('LuckyStats disabled', 0);
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    const url = `${BASE}${path}?${qs}`;
    const dedupeKey = url;
    const existing = this.inflight.get(dedupeKey);
    if (existing) return existing;
    const p = this.run(url, path, priority).finally(() => this.inflight.delete(dedupeKey));
    this.inflight.set(dedupeKey, p);
    return p;
  }

  private async run(url: string, path: string, priority: number): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      if (this.status.pausedUntil && this.now() < this.status.pausedUntil) {
        throw new LuckyError('LuckyStats paused (rate limited)', 429);
      }
      if (!this.allowed(priority)) throw new LuckyError('LuckyStats quota reserve: skipped', 429);
      const res = await this.bucket.schedule(async () => {
        this.status.calls++;
        return this.fetchImpl(url, {
          headers: { Authorization: `Bearer ${this.key}`, Accept: 'application/json', 'User-Agent': 'BracketNight/1.0 (weekly Melee dashboard)' },
          signal: AbortSignal.timeout(12000),
        });
      }, priority);
      this.syncHeaders(res.headers);
      const text = await res.text();
      let body: unknown = null;
      try {
        body = text ? JSON.parse(text) : null;
      } catch {
        body = null;
      }
      const errCode = (body as { error?: { code?: string } } | null)?.error?.code;
      if (res.status >= 200 && res.status < 300) {
        if (this.status.state !== 'quota') this.status.state = 'ok';
        return body;
      }
      // Vercel bot checkpoint in front of the API: not a quota problem, back off for a while.
      if (res.headers.get('x-vercel-mitigated') === 'challenge' || errCode === 'challenge') {
        this.status.state = 'blocked';
        this.status.lastError = 'Blocked by LuckyStats edge challenge (Vercel). Ask the maintainer to allowlist API traffic.';
        this.status.pausedUntil = this.now() + 15 * 60_000;
        throw new LuckyError('LuckyStats edge challenge', 429, body);
      }
      switch (res.status) {
        case 400:
          this.status.lastError = `400 on ${path} — request bug`;
          log.error('luckystats 400', { path, body });
          throw new LuckyError('Bad request', 400, body);
        case 401:
          this.status.state = 'invalid-key';
          this.status.lastError = 'LuckyStats key invalid';
          throw new LuckyError('LuckyStats key invalid', 401, body);
        case 403:
          throw new LuckyError('Forbidden (premium feature or suspended)', 403, body);
        case 404:
          throw new LuckyError('Not found', 404, body);
        case 409:
          throw new LuckyError('Ambiguous id', 409, body);
        case 429: {
          const ra = Number(res.headers.get('retry-after') ?? '60');
          this.status.pausedUntil = this.now() + (Number.isFinite(ra) ? ra : 60) * 1000;
          this.status.state = 'paused';
          this.status.lastError = `Rate limited; paused ${ra}s`;
          throw new LuckyError('Rate limited', 429, body);
        }
        case 503:
        default:
          if (attempt < 3 && (res.status === 503 || res.status >= 500)) {
            const exp = 1000 * 2 ** attempt;
            await this.sleep(exp / 2 + Math.random() * (exp / 2));
            continue;
          }
          this.status.state = 'degraded';
          this.status.lastError = `HTTP ${res.status} on ${path}`;
          throw new LuckyError(`HTTP ${res.status}`, res.status, body);
      }
    }
  }

  logMatchupShapeOnce(m: unknown) {
    if (this.loggedMatchupShape || !m) return;
    this.loggedMatchupShape = true;
    log.info('luckystats matchup block shape (first use)', { keys: Object.keys(m as object), sample: m });
  }
}

// ---------- Domain service on top of the client ----------

export interface LSIds {
  userId: string | null;
  playerId: string | null;
}

type Pair<T> = { a: T; b: T };

export interface LSRecentSet {
  date: number | null;
  winner: 'a' | 'b';
  score: string | null;
  event: string | null;
  round: string | null;
  online: boolean;
}

/** stream/players matchup block, oriented to (a, b). Shape verified against the live API on 2026-12-01. */
export interface LSMatchupResult {
  a: LSStreamPlayer | null;
  b: LSStreamPlayer | null;
  aWins: number | null;
  bWins: number | null;
  totalSets: number | null;
  winProbA: number | null; // set win probability (best-of aware)
  gameWinProbA: number | null;
  bestOf: number | null;
  rd: Pair<number | null>;
  ifAWins: Pair<number | null> | null; // projected rating deltas
  ifBWins: Pair<number | null> | null;
  glickoRank: Pair<number | null>;
  careerSets: Pair<number | null>;
  streak: { leader: 'a' | 'b'; length: number } | null;
  daysSinceLast: number | null;
  recent: LSRecentSet[];
  raw: unknown;
  fetchedAt: number;
}

const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' ? (v as Record<string, unknown>) : null);
const iso = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

/** Parse the matchup block. p1IsA says whether LuckyStats' player1 is our side a. */
export function parseMatchupBlock(m: Record<string, unknown> | null, p1IsA: boolean): Omit<LSMatchupResult, 'a' | 'b' | 'raw' | 'fetchedAt'> {
  const side = (v: unknown): Pair<number | null> => {
    const o = obj(v);
    const p1 = asNum(o?.player1);
    const p2 = asNum(o?.player2);
    return p1IsA ? { a: p1, b: p2 } : { a: p2, b: p1 };
  };
  const who = (v: unknown): 'a' | 'b' | null => (v === 'player1' ? (p1IsA ? 'a' : 'b') : v === 'player2' ? (p1IsA ? 'b' : 'a') : null);
  const h2h = obj(m?.h2h);
  const wins = h2h ? (p1IsA ? [asNum(h2h.player1Wins), asNum(h2h.player2Wins)] : [asNum(h2h.player2Wins), asNum(h2h.player1Wins)]) : [null, null];
  const wp = obj(m?.winProbability);
  const setWp = side(obj(wp?.blended) ?? obj(wp?.glickoOnly));
  const gameWp = side(wp?.game);
  const est = obj(m?.estimatedGlickoAfterNextSet);
  const deltas = (v: unknown): Pair<number | null> | null => {
    const o = obj(v);
    if (!o) return null;
    return side({ player1: asNum(obj(o.player1)?.ratingDelta), player2: asNum(obj(o.player2)?.ratingDelta) });
  };
  const if1 = deltas(est?.ifPlayer1Wins);
  const if2 = deltas(est?.ifPlayer2Wins);
  const rdSrc = obj(obj(est?.ifPlayer1Wins));
  const rd = side({ player1: asNum(obj(rdSrc?.player1)?.rdBefore), player2: asNum(obj(rdSrc?.player2)?.rdBefore) });
  const cmp = obj(m?.comparison);
  const meta = obj(m?.matchupMeta);
  const streakO = obj(meta?.activeWinStreakFromMostRecentSet);
  const leader = who(streakO?.leader);
  const recent = (Array.isArray(h2h?.recentSets) ? (h2h!.recentSets as unknown[]) : [])
    .map(obj)
    .filter((r): r is Record<string, unknown> => Boolean(r))
    .map((r) => ({
      date: iso(r.completedAt),
      winner: who(r.winner) ?? 'a',
      score: typeof r.score === 'string' ? r.score : null,
      event: typeof r.tournamentName === 'string' ? r.tournamentName : null,
      round: typeof r.fullRoundText === 'string' ? r.fullRoundText : null,
      online: Boolean(r.isOnline),
    }))
    .slice(0, 8);
  return {
    aWins: wins[0],
    bWins: wins[1],
    totalSets: asNum(h2h?.totalSets),
    winProbA: setWp.a,
    gameWinProbA: gameWp.a,
    bestOf: asNum(wp?.bestOf),
    rd,
    ifAWins: p1IsA ? if1 : if2,
    ifBWins: p1IsA ? if2 : if1,
    glickoRank: side(cmp?.glickoRank),
    careerSets: side(cmp?.careerTotalSets),
    streak: leader && asNum(streakO?.length) ? { leader, length: asNum(streakO?.length)! } : null,
    daysSinceLast: asNum(meta?.daysSinceLastMatch),
    recent,
  };
}

const flip = <T,>(p: Pair<T>): Pair<T> => ({ a: p.b, b: p.a });

export class LuckyStatsService {
  constructor(
    readonly client: LuckyStatsClient,
    private cache: Cache,
    private includeOnline = false,
  ) {}

  get enabled() {
    return this.client.enabled;
  }

  /** stream/players for exactly two players, with id-type fallback (§3.1 Q2, §6). */
  async matchup(a: LSIds, b: LSIds, priority: number): Promise<LSMatchupResult | null> {
    if (!a.userId && !a.playerId) return null;
    if (!b.userId && !b.playerId) return null;
    const keyA = a.userId ?? `p${a.playerId}`;
    const keyB = b.userId ?? `p${b.playerId}`;
    const [x, y] = [keyA, keyB].sort();
    const cacheKey = `ls:mu2:${x}:${y}`; // v2: full matchup block
    const cached = await this.cache.get<LSMatchupResult | { none: true }>(cacheKey);
    if (cached) return 'none' in cached ? null : this.orient(cached, keyA === x);
    // Always request in sorted order so the cached orientation is stable.
    const [ix, iy] = keyA === x ? [a, b] : [b, a];
    const attempt = async (kind: 'user' | 'player'): Promise<LSStreamPlayersResponse | null> => {
      const ids = kind === 'user' ? [ix.userId, iy.userId] : [ix.playerId, iy.playerId];
      if (!ids[0] || !ids[1]) return null;
      try {
        const body = await this.client.get(
          '/stream/players',
          { ids: ids.join(','), source: 'startgg', include_online: this.includeOnline ? 'true' : undefined },
          priority,
        );
        const parsed = LSStreamPlayersResponse.safeParse(body);
        if (!parsed.success) {
          log.warn('luckystats stream/players shape mismatch', { issues: parsed.error.issues.slice(0, 3) });
          return null;
        }
        return parsed.data;
      } catch (e) {
        if (e instanceof LuckyError && e.status === 404) return null;
        if (e instanceof LuckyError && e.status === 403) {
          // Multi-id not allowed on this tier: fetch the two player blocks individually (no matchup block).
          this.client.status.batchSupported = false;
          const players: LSStreamPlayer[] = [];
          for (const id of ids) {
            try {
              const one = LSStreamPlayersResponse.safeParse(await this.client.get('/stream/players', { ids: id!, source: 'startgg' }, priority));
              if (one.success && one.data.players[0]) players.push(one.data.players[0]);
            } catch (err) {
              if (!(err instanceof LuckyError && err.status === 404)) throw err;
            }
          }
          return players.length ? { players, matchup: null } : null;
        }
        if (e instanceof LuckyError && e.status === 409) {
          const allowed = (e.body as { error?: { allowed_sources?: string[] } })?.error?.allowed_sources;
          log.warn('luckystats 409 ambiguous id', { allowed });
          return null;
        }
        throw e;
      }
    };
    let res = await attempt('user');
    if (!res) res = await attempt('player');
    if (!res || res.players.length === 0) {
      await this.cache.set(cacheKey, { none: true }, NIGHT);
      return null;
    }
    const m = (res.matchup ?? null) as Record<string, unknown> | null;
    this.client.logMatchupShapeOnce(m);
    const px = res.players.find((p) => p.startggUserId && p.startggUserId === ix.userId) ?? res.players[0] ?? null;
    const py = res.players.find((p) => p.startggUserId && p.startggUserId === iy.userId) ?? res.players[1] ?? null;
    // LuckyStats says which id is player1 in matchup.order; fall back to request order.
    const order = Array.isArray(m?.order) ? (m!.order as unknown[]).map(String) : null;
    const p1IsX = order ? order[0] === (ix.userId ?? ix.playerId) || order[1] !== (ix.userId ?? ix.playerId) : true;
    const result: LSMatchupResult = { a: px, b: py, ...parseMatchupBlock(m, p1IsX), raw: m, fetchedAt: Date.now() };
    await this.cache.set(cacheKey, result, NIGHT);
    for (const [ids, p] of [
      [ix, px],
      [iy, py],
    ] as const)
      if (p && ids.userId) await this.cache.set(`ls:sp:${ids.userId}`, p, 24 * H);
    return this.orient(result, keyA === x);
  }

  private orient(r: LSMatchupResult, aIsFirst: boolean): LSMatchupResult {
    if (aIsFirst) return r;
    const inv = (v: number | null) => (v == null ? null : 1 - v);
    return {
      ...r,
      a: r.b,
      b: r.a,
      aWins: r.bWins,
      bWins: r.aWins,
      winProbA: inv(r.winProbA),
      gameWinProbA: inv(r.gameWinProbA),
      rd: flip(r.rd),
      ifAWins: r.ifBWins ? flip(r.ifBWins) : null,
      ifBWins: r.ifAWins ? flip(r.ifAWins) : null,
      glickoRank: flip(r.glickoRank),
      careerSets: flip(r.careerSets),
      streak: r.streak ? { ...r.streak, leader: r.streak.leader === 'a' ? 'b' : 'a' } : null,
      recent: r.recent.map((x) => ({ ...x, winner: x.winner === 'a' ? 'b' : 'a' })),
    };
  }

  /** The matchup block only if it's already cached (no API call). */
  async cachedMatchup(a: LSIds, b: LSIds): Promise<LSMatchupResult | null> {
    if ((!a.userId && !a.playerId) || (!b.userId && !b.playerId)) return null;
    const keyA = a.userId ?? `p${a.playerId}`;
    const keyB = b.userId ?? `p${b.playerId}`;
    const [x, y] = [keyA, keyB].sort();
    const cached = await this.cache.get<LSMatchupResult | { none: true }>(`ls:mu2:${x}:${y}`);
    if (!cached || 'none' in cached) return null;
    return this.orient(cached, keyA === x);
  }

  async cachedPlayer(userId: string | null): Promise<LSStreamPlayer | null> {
    if (!userId) return null;
    return (await this.cache.get<LSStreamPlayer>(`ls:sp:${userId}`)) ?? null;
  }

  /** Full profile (player card, on click only). Negative results cached for the night. */
  async profile(ids: LSIds, priority = LSPriority.CLICK): Promise<LSProfile | 'private' | null> {
    const k = ids.userId ? `u${ids.userId}` : ids.playerId ? `p${ids.playerId}` : null;
    if (!k) return null;
    const cacheKey = `ls:prof:${k}`;
    const hit = await this.cache.get<LSProfile | { none: true } | { private: true }>(cacheKey);
    if (hit) return 'none' in hit ? null : 'private' in hit ? 'private' : (hit as LSProfile);
    const tryOne = async (params: Record<string, string>) => {
      try {
        return await this.client.get('/players/resolve', params, priority);
      } catch (e) {
        if (e instanceof LuckyError && (e.status === 404 || e.status === 409)) return null;
        throw e;
      }
    };
    let body = ids.userId ? await tryOne({ startgg_user_id: ids.userId }) : null;
    if (!body && ids.playerId) body = await tryOne({ startgg_player_id: ids.playerId });
    if (!body) {
      await this.cache.set(cacheKey, { none: true }, NIGHT);
      return null;
    }
    const inner = (body as { player?: unknown }).player ?? body;
    const parsed = LSProfile.safeParse(inner);
    if (!parsed.success) {
      log.warn('luckystats profile shape mismatch', { issues: parsed.error.issues.slice(0, 3) });
      await this.cache.set(cacheKey, { private: true }, NIGHT);
      return 'private';
    }
    await this.cache.set(cacheKey, parsed.data, 24 * H);
    return parsed.data;
  }

  /** Region PR rows keyed by start.gg user id (one call per night). */
  async regionPR(slug: string): Promise<{ source: string | null; byUser: Record<string, number> } | null> {
    if (!slug) return null;
    return this.cache.wrap(`ls:region:${slug}`, NIGHT, async () => {
      try {
        const body = await this.client.get('/regions/resolve', { slug }, LSPriority.CALLED);
        const parsed = LSRegion.safeParse((body as { region?: unknown })?.region ?? body);
        const rows = parsed.success ? parsed.data.rankings?.rows ?? [] : [];
        const byUser: Record<string, number> = {};
        for (const r of rows) if (r.externalIds?.startggUserId) byUser[r.externalIds.startggUserId] = r.rank;
        return { source: parsed.success ? parsed.data.rankings?.source ?? null : null, byUser };
      } catch (e) {
        log.warn('luckystats region failed', { msg: (e as Error).message });
        return { source: null, byUser: {} };
      }
    });
  }

  /** Whether LuckyStats has already ingested tonight's event (so its H2H includes tonight). */
  async hasEvent(startggEventId: string): Promise<boolean> {
    return this.cache.wrap(`ls:event:${startggEventId}`, NIGHT, async () => {
      try {
        await this.client.get('/events/resolve', { startgg_event_id: startggEventId, standings_limit: 1 }, LSPriority.CALLED);
        return true;
      } catch {
        return false;
      }
    });
  }

  /** Pre-warm player blocks for every entrant (§5 prefetch plan). */
  async warm(players: LSIds[]): Promise<void> {
    const st = this.client.status.warm;
    if (st.running) return;
    const todo: LSIds[] = [];
    for (const p of players) if (p.userId && !(await this.cachedPlayer(p.userId))) todo.push(p);
    st.running = true;
    st.done = 0;
    st.total = todo.length;
    try {
      let i = 0;
      while (i < todo.length) {
        const size = this.client.batchSize;
        const chunk = todo.slice(i, i + size);
        try {
          const body = await this.client.get('/stream/players', { ids: chunk.map((c) => c.userId).join(','), source: 'startgg' }, LSPriority.PREFETCH);
          const parsed = LSStreamPlayersResponse.safeParse(body);
          if (parsed.success) {
            for (const p of parsed.data.players) if (p.startggUserId) await this.cache.set(`ls:sp:${p.startggUserId}`, p, 24 * H);
            if (chunk.length > 1) this.client.status.batchSupported = true;
          }
          i += chunk.length;
          st.done = i;
        } catch (e) {
          if (e instanceof LuckyError && e.status === 403 && chunk.length > 1) {
            this.client.status.batchSupported = false; // retry same chunk one-by-one
            continue;
          }
          if (e instanceof LuckyError && e.status === 404) {
            i += chunk.length;
            st.done = i;
            continue;
          }
          throw e;
        }
      }
    } finally {
      st.running = false;
    }
  }
}
