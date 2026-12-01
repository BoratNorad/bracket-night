// Priority-aware token bucket. Every outbound call to a rate-limited API goes
// through schedule(); higher-priority work (live polling, on-stream matchups)
// always runs before background prefetch when tokens are scarce.

export interface TokenBucketOptions {
  capacity: number; // burst size
  refillPerSec: number; // steady rate
  now?: () => number; // ms; injectable for tests
  setTimer?: (fn: () => void, ms: number) => unknown;
}

interface Job<T> {
  priority: number; // lower runs first (0 = most urgent)
  seq: number;
  run: () => Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

export class TokenBucket {
  private tokens: number;
  private last: number;
  private queue: Job<unknown>[] = [];
  private seq = 0;
  private timer: unknown = null;
  private pausedUntil = 0;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;

  constructor(private opts: TokenBucketOptions) {
    this.now = opts.now ?? Date.now;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.tokens = opts.capacity;
    this.last = this.now();
  }

  get pending(): number {
    return this.queue.length;
  }

  available(): number {
    this.refill();
    return this.tokens;
  }

  /** Pause all scheduling until `untilMs` (e.g. Retry-After). */
  pauseUntil(untilMs: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, untilMs);
    this.kick();
  }

  isPaused(): boolean {
    return this.now() < this.pausedUntil;
  }

  /** Drain tokens (e.g. on a 429 we didn't expect: assume the server's view is stricter). */
  drain(): void {
    this.refill();
    this.tokens = 0;
  }

  schedule<T>(run: () => Promise<T>, priority = 5): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ priority, seq: this.seq++, run, resolve, reject } as Job<unknown>);
      this.queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
      this.kick();
    });
  }

  /** Try to take a token synchronously. */
  tryTake(): boolean {
    this.refill();
    if (this.isPaused() || this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  private refill(): void {
    const t = this.now();
    const dt = (t - this.last) / 1000;
    this.last = t;
    this.tokens = Math.min(this.opts.capacity, this.tokens + dt * this.opts.refillPerSec);
  }

  private kick(): void {
    if (this.timer) return;
    this.pump();
  }

  private pump(): void {
    this.timer = null;
    while (this.queue.length) {
      if (this.isPaused()) {
        this.arm(this.pausedUntil - this.now());
        return;
      }
      if (!this.tryTake()) {
        const wait = ((1 - this.tokens) / this.opts.refillPerSec) * 1000;
        this.arm(Math.max(5, wait));
        return;
      }
      const job = this.queue.shift()!;
      job.run().then(job.resolve, job.reject);
    }
  }

  private arm(ms: number): void {
    if (this.timer) return;
    this.timer = this.setTimer(() => this.pump(), Math.ceil(ms));
  }
}

export interface BackoffOptions {
  retries: number;
  baseMs: number;
  maxMs: number;
  random?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class RetryableError extends Error {
  constructor(
    message: string,
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

/** Exponential backoff with full jitter. Only RetryableError triggers a retry. */
export async function withBackoff<T>(fn: (attempt: number) => Promise<T>, o: BackoffOptions): Promise<T> {
  const random = o.random ?? Math.random;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      if (!(e instanceof RetryableError) || attempt >= o.retries) throw e;
      const exp = Math.min(o.maxMs, o.baseMs * 2 ** attempt);
      const delay = e.retryAfterMs ?? Math.round(exp / 2 + random() * (exp / 2));
      await sleep(delay);
    }
  }
}
