import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Cache } from '../server/lib/cache.js';
import { LSPriority, LuckyError, LuckyStatsClient, LuckyStatsService, parseMatchupBlock, type FetchLike } from '../server/services/luckystats.js';

type Resp = { status: number; headers?: Record<string, string>; body?: unknown };

function mockFetch(handler: (url: URL) => Resp) {
  const calls: URL[] = [];
  const f: FetchLike = async (url, init) => {
    expect(init.headers.Authorization).toBe('Bearer l7_testkey');
    const u = new URL(url);
    calls.push(u);
    const r = handler(u);
    const h = new Map(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
    return { status: r.status, headers: { get: (n: string) => h.get(n.toLowerCase()) ?? null }, text: async () => JSON.stringify(r.body ?? {}) };
  };
  return { f, calls };
}

const quota = (hour: number, day = 200) => ({
  'X-RateLimit-Tier': 'free',
  'X-RateLimit-Remaining-Hour': String(hour),
  'X-RateLimit-Limit-Hour': '60',
  'X-RateLimit-Remaining-Day': String(day),
  'X-RateLimit-Limit-Day': '300',
});
const player = (id: string, uid: string, elo: number) => ({ id, gamerTag: `P${id}`, startggUserId: uid, elo, advancedStats: null, tournamentCount: 3 });
const noSleep = async () => {};

describe('LuckyStatsClient budget manager', () => {
  it('syncs quota headers and enforces reserve thresholds by priority', async () => {
    const { f } = mockFetch(() => ({ status: 200, headers: quota(20), body: { players: [] } }));
    const c = new LuckyStatsClient('l7_testkey', new Cache(), f, Date.now, noSleep);
    await c.get('/stream/players', { ids: '1' }, LSPriority.PREFETCH);
    expect(c.status.remainingHour).toBe(20);
    expect(c.status.tier).toBe('free');
    c.status.remainingHour = 14;
    expect(c.allowed(LSPriority.PREFETCH)).toBe(false); // < 15: no background prefetch
    expect(c.allowed(LSPriority.CALLED)).toBe(true);
    c.status.remainingHour = 4;
    expect(c.allowed(LSPriority.CLICK)).toBe(false); // < 5: on-stream only
    expect(c.allowed(LSPriority.ON_STREAM)).toBe(true);
    c.status.remainingHour = 0;
    expect(c.allowed(LSPriority.ON_STREAM)).toBe(false); // 0: cache only
    await expect(c.get('/stream/players', { ids: '2' }, LSPriority.ON_STREAM)).rejects.toThrow(/reserve/);
  });

  it('pauses the whole queue for Retry-After on 429', async () => {
    let now = 1_000_000;
    const { f, calls } = mockFetch(() => ({ status: 429, headers: { 'Retry-After': '120', ...quota(30) } }));
    const c = new LuckyStatsClient('l7_testkey', new Cache(), f, () => now, noSleep);
    await expect(c.get('/stream/players', { ids: '1' }, LSPriority.CLICK)).rejects.toBeInstanceOf(LuckyError);
    expect(c.status.pausedUntil).toBe(now + 120_000);
    await expect(c.get('/stream/players', { ids: '2' }, LSPriority.ON_STREAM)).rejects.toThrow(/paused/);
    expect(calls.length).toBe(1);
    now += 121_000;
    await expect(c.get('/stream/players', { ids: '3' }, LSPriority.ON_STREAM)).rejects.toThrow();
    expect(calls.length).toBe(2); // allowed to try again after the pause
  });

  it('retries 503 up to 3 times with backoff, then fails', async () => {
    const { f, calls } = mockFetch(() => ({ status: 503 }));
    const c = new LuckyStatsClient('l7_testkey', new Cache(), f, Date.now, noSleep);
    await expect(c.get('/x', {}, LSPriority.CLICK)).rejects.toThrow('HTTP 503');
    expect(calls.length).toBe(4);
  });

  it('disables itself on 401, and treats the Vercel challenge as blocked', async () => {
    const a = mockFetch(() => ({ status: 401 }));
    const c = new LuckyStatsClient('l7_testkey', new Cache(), a.f, Date.now, noSleep);
    await expect(c.get('/x', {}, 1)).rejects.toThrow(/invalid/);
    expect(c.enabled).toBe(false);
    const b = mockFetch(() => ({ status: 429, headers: { 'X-Vercel-Mitigated': 'challenge' }, body: { error: { code: 'challenge' } } }));
    const d = new LuckyStatsClient('l7_testkey', new Cache(), b.f, Date.now, noSleep);
    await expect(d.get('/x', {}, 1)).rejects.toThrow(/challenge/);
    expect(d.status.state).toBe('blocked');
  });

  it('dedupes concurrent identical requests', async () => {
    const { f, calls } = mockFetch(() => ({ status: 200, headers: quota(50), body: { players: [] } }));
    const c = new LuckyStatsClient('l7_testkey', new Cache(), f, Date.now, noSleep);
    await Promise.all([1, 2, 3].map(() => c.get('/stream/players', { ids: '1,2' }, 1)));
    expect(calls.length).toBe(1);
  });

  it('is disabled with no key and never calls out', async () => {
    const { f, calls } = mockFetch(() => ({ status: 200 }));
    const c = new LuckyStatsClient('', new Cache(), f, Date.now, noSleep);
    expect(c.enabled).toBe(false);
    await expect(c.get('/x', {}, 0)).rejects.toThrow(/disabled/);
    expect(calls.length).toBe(0);
  });
});

describe('LuckyStatsService', () => {
  it('matchup: falls back from user ids to player ids on 404, caches, and orients to the caller', async () => {
    const { f, calls } = mockFetch((u) => {
      const ids = u.searchParams.get('ids');
      if (ids === '100,200') return { status: 404 };
      if (ids === '1,2')
        return {
          status: 200,
          headers: quota(40),
          body: { players: [player('L1', '100', 2100), player('L2', '200', 1900)], matchup: { ok: true, order: ['100', '200'], h2h: { player1Wins: 5, player2Wins: 2 }, winProbability: { bestOf: 5, blended: { player1: 0.7, player2: 0.3 } } } },
        };
      return { status: 500 };
    });
    const cache = new Cache();
    const svc = new LuckyStatsService(new LuckyStatsClient('l7_testkey', cache, f, Date.now, noSleep), cache);
    const a = { userId: '100', playerId: '1' };
    const b = { userId: '200', playerId: '2' };
    const m = await svc.matchup(b, a, LSPriority.CLICK); // asked in reverse order
    expect(m?.a?.elo).toBe(1900);
    expect([m?.aWins, m?.bWins]).toEqual([2, 5]);
    expect(calls.map((c) => c.searchParams.get('ids'))).toEqual(['100,200', '1,2']);
    expect(calls[0].searchParams.get('source')).toBe('startgg');
    const again = await svc.matchup(a, b, LSPriority.CLICK);
    expect([again?.aWins, again?.bWins]).toEqual([5, 2]);
    expect(calls.length).toBe(2); // served from cache
  });

  it('matchup: 403 on multi-id falls back to single lookups and remembers it', async () => {
    const { f } = mockFetch((u) => {
      const ids = u.searchParams.get('ids')!;
      if (ids.includes(',')) return { status: 403 };
      return { status: 200, headers: quota(40), body: { players: [player(`L${ids}`, ids, 2000)] } };
    });
    const cache = new Cache();
    const client = new LuckyStatsClient('l7_testkey', cache, f, Date.now, noSleep);
    const svc = new LuckyStatsService(client, cache);
    const m = await svc.matchup({ userId: '10', playerId: null }, { userId: '20', playerId: null }, 1);
    expect(m?.a?.startggUserId).toBe('10');
    expect(m?.b?.startggUserId).toBe('20');
    expect(m?.aWins).toBeNull();
    expect(client.batchSize).toBe(1);
  });

  it('caches negative results for the night', async () => {
    const { f, calls } = mockFetch(() => ({ status: 404 }));
    const cache = new Cache();
    const svc = new LuckyStatsService(new LuckyStatsClient('l7_testkey', cache, f, Date.now, noSleep), cache);
    expect(await svc.matchup({ userId: '1', playerId: null }, { userId: '2', playerId: null }, 1)).toBeNull();
    expect(await svc.matchup({ userId: '1', playerId: null }, { userId: '2', playerId: null }, 1)).toBeNull();
    expect(calls.length).toBe(1);
  });

  it('warm: batches 10 ids per call and skips already-cached players', async () => {
    const { f, calls } = mockFetch((u) => ({
      status: 200,
      headers: quota(50),
      body: { players: u.searchParams.get('ids')!.split(',').map((id) => player(`L${id}`, id, 1800)) },
    }));
    const cache = new Cache();
    const svc = new LuckyStatsService(new LuckyStatsClient('l7_testkey', cache, f, Date.now, noSleep), cache);
    const players = Array.from({ length: 23 }, (_, i) => ({ userId: String(i + 1), playerId: null }));
    await svc.warm(players);
    expect(calls.map((c) => c.searchParams.get('ids')!.split(',').length)).toEqual([10, 10, 3]);
    await svc.warm(players);
    expect(calls.length).toBe(3);
    expect((await svc.cachedPlayer('7'))?.elo).toBe(1800);
  });
});

describe('parseMatchupBlock (real response recorded from the live API)', () => {
  // hotdaniel (player1) vs RoccoChief (player2), 6–0 H2H, Bo5 set win prob ≈ 0.9947
  const block = JSON.parse(fs.readFileSync('server/fixtures/luckystats/matchup-block.json', 'utf8'));

  it('reads nested H2H, set + game win probability, deltas, RD, streak and recent sets', () => {
    const m = parseMatchupBlock(block, true);
    expect([m.aWins, m.bWins, m.totalSets]).toEqual([6, 0, 6]);
    expect(m.winProbA).toBeCloseTo(0.9947, 3);
    expect(m.gameWinProbA).toBeCloseTo(0.9155, 3);
    expect(m.bestOf).toBe(5);
    expect(m.ifAWins).toEqual({ a: 1.3, b: -1.2 });
    expect(m.ifBWins).toEqual({ a: -29.4, b: 27 });
    expect(m.rd).toEqual({ a: 72.6, b: 69.5 });
    expect(m.streak).toEqual({ leader: 'a', length: 6 });
    expect(m.daysSinceLast).toBe(11);
    expect(m.recent[0]).toMatchObject({ winner: 'a', score: '3-0', round: 'Winners Semi-Final' });
    expect(m.glickoRank).toEqual({ a: 14894, b: 114770 });
  });

  it('flips everything when LuckyStats player1 is our side b', () => {
    const m = parseMatchupBlock(block, false);
    expect([m.aWins, m.bWins]).toEqual([0, 6]);
    expect(m.winProbA).toBeCloseTo(0.0053, 3);
    expect(m.ifAWins).toEqual({ a: 27, b: -29.4 });
    expect(m.streak).toEqual({ leader: 'b', length: 6 });
    expect(m.recent[0].winner).toBe('b');
  });

  it('tolerates a missing or empty block', () => {
    const m = parseMatchupBlock(null, true);
    expect(m.aWins).toBeNull();
    expect(m.recent).toEqual([]);
    expect(m.streak).toBeNull();
  });
});
