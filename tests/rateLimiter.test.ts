import { describe, expect, it } from 'vitest';
import { RetryableError, TokenBucket, withBackoff } from '../server/lib/rateLimiter.js';

/** Deterministic fake clock + timer queue. */
function fakeClock() {
  let now = 0;
  const timers: { at: number; fn: () => void }[] = [];
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => timers.push({ at: now + ms, fn }),
    flush,
    async advance(ms: number) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
        await flush();
      }
      now = end;
      await flush();
    },
  };
}

describe('TokenBucket', () => {
  it('allows a burst up to capacity then throttles to the refill rate', async () => {
    const c = fakeClock();
    const b = new TokenBucket({ capacity: 10, refillPerSec: 70 / 60, now: c.now, setTimer: c.setTimer });
    let done = 0;
    for (let i = 0; i < 30; i++) void b.schedule(async () => void done++);
    await c.flush();
    expect(done).toBe(10);
    await c.advance(10_000);
    expect(done).toBe(21); // 10 burst + ~11.7 refilled in 10 s
    await c.advance(60_000);
    expect(done).toBe(30);
  });

  it('never exceeds 80 requests in any 60 s window under sustained load (start.gg limit)', async () => {
    const c = fakeClock();
    const b = new TokenBucket({ capacity: 10, refillPerSec: 70 / 60, now: c.now, setTimer: c.setTimer });
    const times: number[] = [];
    for (let i = 0; i < 400; i++) void b.schedule(async () => void times.push(c.now()));
    await c.advance(5 * 60_000);
    for (let i = 0; i < times.length; i++) {
      const inWindow = times.filter((t) => t >= times[i] && t < times[i] + 60_000).length;
      expect(inWindow).toBeLessThanOrEqual(80);
    }
    expect(times.length).toBeGreaterThan(300);
  });

  it('runs higher-priority jobs first when tokens are scarce', async () => {
    const c = fakeClock();
    const b = new TokenBucket({ capacity: 1, refillPerSec: 1, now: c.now, setTimer: c.setTimer });
    const order: string[] = [];
    void b.schedule(async () => void order.push('first'), 5);
    void b.schedule(async () => void order.push('background'), 6);
    void b.schedule(async () => void order.push('live'), 0);
    void b.schedule(async () => void order.push('click'), 1);
    await c.advance(5000);
    expect(order).toEqual(['first', 'live', 'click', 'background']);
  });

  it('pauseUntil holds all work until the deadline (Retry-After)', async () => {
    const c = fakeClock();
    const b = new TokenBucket({ capacity: 5, refillPerSec: 5, now: c.now, setTimer: c.setTimer });
    b.pauseUntil(30_000);
    let ran = false;
    void b.schedule(async () => void (ran = true));
    await c.advance(29_000);
    expect(ran).toBe(false);
    await c.advance(2_000);
    expect(ran).toBe(true);
  });

  it('drain() empties tokens so the next call waits for refill', async () => {
    const c = fakeClock();
    const b = new TokenBucket({ capacity: 10, refillPerSec: 1, now: c.now, setTimer: c.setTimer });
    b.drain();
    let ran = false;
    void b.schedule(async () => void (ran = true));
    await c.flush();
    expect(ran).toBe(false);
    await c.advance(1100);
    expect(ran).toBe(true);
  });
});

describe('withBackoff', () => {
  it('retries RetryableError with exponential delays and then succeeds', async () => {
    const delays: number[] = [];
    let calls = 0;
    const v = await withBackoff(
      async () => {
        calls++;
        if (calls < 4) throw new RetryableError('Rate limit exceeded');
        return 'ok';
      },
      { retries: 5, baseMs: 1000, maxMs: 30000, random: () => 1, sleep: async (ms) => void delays.push(ms) },
    );
    expect(v).toBe('ok');
    expect(delays).toEqual([1000, 2000, 4000]);
  });

  it('caps delay at maxMs', async () => {
    const delays: number[] = [];
    let calls = 0;
    await withBackoff(
      async () => {
        if (calls++ < 6) throw new RetryableError('x');
        return 1;
      },
      { retries: 10, baseMs: 1000, maxMs: 5000, random: () => 1, sleep: async (ms) => void delays.push(ms) },
    );
    expect(Math.max(...delays)).toBe(5000);
  });

  it('does not retry non-retryable errors and gives up after max retries', async () => {
    let calls = 0;
    await expect(
      withBackoff(
        async () => {
          calls++;
          throw new Error('auth');
        },
        { retries: 3, baseMs: 1, maxMs: 1, sleep: async () => {} },
      ),
    ).rejects.toThrow('auth');
    expect(calls).toBe(1);
    calls = 0;
    await expect(
      withBackoff(
        async () => {
          calls++;
          throw new RetryableError('rl');
        },
        { retries: 2, baseMs: 1, maxMs: 1, sleep: async () => {} },
      ),
    ).rejects.toThrow('rl');
    expect(calls).toBe(3);
  });

  it('honors retryAfterMs over computed backoff', async () => {
    const delays: number[] = [];
    let n = 0;
    await withBackoff(
      async () => {
        if (n++ === 0) throw new RetryableError('x', 7000);
        return 1;
      },
      { retries: 2, baseMs: 10, maxMs: 10, sleep: async (ms) => void delays.push(ms) },
    );
    expect(delays).toEqual([7000]);
  });
});
