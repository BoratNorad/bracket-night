// start.gg GraphQL client: one shared token bucket for the whole process,
// exponential backoff on rate limiting / 5xx, Zod validation of every response.
import type { z } from 'zod';
import { TokenBucket, RetryableError, withBackoff } from '../lib/rateLimiter.js';
import { log } from '../lib/log.js';

const ENDPOINT = 'https://api.start.gg/gql/alpha';

export const Priority = {
  LIVE: 0, // live polling of tonight's bracket
  CLICK: 1, // something a user clicked
  WARM: 3, // H2H for called/up-next sets
  BACKGROUND: 6, // rating history prefetch
} as const;

export class StartggError extends Error {
  constructor(
    message: string,
    public kind: 'auth' | 'rate' | 'complexity' | 'graphql' | 'network' | 'schema',
  ) {
    super(message);
  }
}

export interface StartggStats {
  requests: number;
  errors: number;
  rateLimited: number;
  lastError: string | null;
  lastOkAt: number | null;
  queue: number;
}

export class StartggClient {
  // 80 req / 60 s average. capacity 10 + 70/min refill → never more than 80 in any 60 s window.
  readonly bucket = new TokenBucket({ capacity: 10, refillPerSec: 70 / 60 });
  readonly stats: StartggStats = { requests: 0, errors: 0, rateLimited: 0, lastError: null, lastOkAt: null, queue: 0 };

  constructor(private token: string) {}

  get enabled() {
    return Boolean(this.token);
  }

  async query<S extends z.ZodTypeAny>(
    doc: string,
    variables: Record<string, unknown>,
    schema: S,
    priority: number = Priority.LIVE,
  ): Promise<z.infer<S>> {
    if (!this.token) throw new StartggError('STARTGG_TOKEN not configured', 'auth');
    const opName = /query\s+(\w+)/.exec(doc)?.[1] ?? 'query';
    return withBackoff(
      () =>
        this.bucket.schedule(async () => {
          this.stats.requests++;
          this.stats.queue = this.bucket.pending;
          let res: Response;
          try {
            res = await fetch(ENDPOINT, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
              body: JSON.stringify({ query: doc, variables }),
              signal: AbortSignal.timeout(15000),
            });
          } catch (e) {
            this.fail(`network: ${(e as Error).message}`);
            throw new RetryableError(`start.gg network error: ${(e as Error).message}`);
          }
          const text = await res.text();
          if (res.status === 429 || /rate limit exceeded/i.test(text)) {
            this.stats.rateLimited++;
            this.bucket.drain();
            this.fail('rate limited');
            log.warn('start.gg rate limited', { opName });
            throw new RetryableError('start.gg rate limited');
          }
          if (res.status === 401 || res.status === 403) {
            this.fail(`auth ${res.status}`);
            throw new StartggError(`start.gg auth failed (${res.status})`, 'auth');
          }
          if (res.status >= 500) {
            this.fail(`http ${res.status}`);
            throw new RetryableError(`start.gg ${res.status}`);
          }
          let json: { data?: unknown; errors?: { message: string }[] };
          try {
            json = JSON.parse(text);
          } catch {
            this.fail('bad json');
            throw new RetryableError('start.gg returned non-JSON');
          }
          // start.gg answers bad tokens with HTTP 200 and { success: false, message }.
          const top = json as { success?: boolean; message?: string };
          if (top.success === false) {
            const msg = top.message ?? 'start.gg request failed';
            this.fail(msg);
            if (/rate limit/i.test(msg)) {
              this.stats.rateLimited++;
              this.bucket.drain();
              throw new RetryableError(msg);
            }
            throw new StartggError(`start.gg: ${msg}`, /auth|token/i.test(msg) ? 'auth' : 'graphql');
          }
          if (json.errors?.length) {
            const msg = json.errors.map((e) => e.message).join('; ');
            if (/complexity/i.test(msg)) {
              this.fail(msg);
              throw new StartggError(msg, 'complexity');
            }
            if (/rate limit/i.test(msg)) {
              this.stats.rateLimited++;
              this.bucket.drain();
              throw new RetryableError(msg);
            }
            if (!json.data) {
              this.fail(msg);
              throw new StartggError(msg, 'graphql');
            }
            log.warn('start.gg partial errors', { opName, msg });
          }
          const parsed = schema.safeParse(json.data);
          if (!parsed.success) {
            this.fail('schema mismatch');
            log.error('start.gg response failed validation', { opName, issues: parsed.error.issues.slice(0, 5) });
            throw new StartggError(`start.gg response for ${opName} failed validation`, 'schema');
          }
          this.stats.lastOkAt = Date.now();
          return parsed.data;
        }, priority),
      { retries: 4, baseMs: 2000, maxMs: 30000 },
    );
  }

  private fail(msg: string) {
    this.stats.errors++;
    this.stats.lastError = msg;
  }
}
