// One hub per tournament+event. Owns the single polling loop all clients share,
// keeps the latest normalized snapshot, diffs every poll, and fans out patches over SSE.
import type { FeedItem, Patch, Snapshot, SourceStatus } from '../../shared/model.js';
import { computeUpset } from '../startgg/normalize.js';
import { computeMains } from '../startgg/normalize.js';
import { log } from '../lib/log.js';
import { diffSets, feedFor, initialFeed } from './diff.js';
import type { BracketSource, LoadResult } from './sources.js';

export interface Subscriber {
  send(event: string, data: unknown, id?: number): void;
}

const FEED_MAX = 80;
const IDLE_SHUTDOWN_MS = 2 * 60_000;

export class TournamentHub {
  state: LoadResult | null = null;
  feed: FeedItem[] = [];
  seq = 0;
  status: SourceStatus;
  private subs = new Set<Subscriber>();
  private timer: NodeJS.Timeout | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private loading: Promise<void> | null = null;
  private failures = 0;
  private stopped = false;
  fetchedAt = 0;
  /** Listeners for in-process consumers (e.g. LuckyStats prefetch priorities). */
  onPatch: ((p: Patch) => void) | null = null;

  constructor(
    readonly key: string,
    readonly source: BracketSource,
    private onIdle: (hub: TournamentHub) => void,
  ) {
    this.status = { name: 'startgg', state: 'degraded', detail: 'loading', at: Date.now() };
  }

  /** Resolves once the first load completes (or rejects if it fails). */
  ready(): Promise<void> {
    if (!this.loading) {
      this.loading = this.source.load().then((st) => {
        this.state = st;
        this.fetchedAt = Date.now();
        this.feed = initialFeed(st.sets, st.entrants);
        this.setStatus('ok');
        this.schedule();
      });
      this.loading.catch((e) => {
        this.setStatus('down', (e as Error).message);
        this.loading = null; // allow a retry on next subscribe
      });
    }
    return this.loading;
  }

  snapshot(): Snapshot | null {
    if (!this.state) return null;
    return {
      key: this.key,
      source: this.source.kind,
      tournament: this.state.tournament,
      event: this.state.event,
      entrants: this.state.entrants,
      sets: this.state.sets,
      streamQueue: this.state.streamQueue,
      feed: this.feed,
      fetchedAt: this.fetchedAt,
      now: this.source.now(),
      clockRate: this.source.clockRate,
    };
  }

  get subscriberCount() {
    return this.subs.size;
  }

  subscribe(sub: Subscriber): () => void {
    this.subs.add(sub);
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    return () => {
      this.subs.delete(sub);
      if (this.subs.size === 0 && !this.idleTimer) {
        this.idleTimer = setTimeout(() => {
          if (this.subs.size === 0) this.stop();
        }, IDLE_SHUTDOWN_MS);
      }
    };
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.onIdle(this);
  }

  broadcast(event: string, data: unknown, id?: number) {
    for (const s of this.subs) {
      try {
        s.send(event, data, id);
      } catch {
        this.subs.delete(s);
      }
    }
  }

  private setStatus(state: SourceStatus['state'], detail?: string) {
    const changed = state !== this.status.state || detail !== this.status.detail;
    this.status = { name: this.source.kind === 'demo' ? 'demo' : 'startgg', state, detail, at: Date.now() };
    if (changed) this.broadcast('status', this.status);
  }

  private schedule() {
    if (this.stopped || !this.state) return;
    const base = this.source.delay(this.state);
    const backoff = this.failures ? Math.min(120_000, base * 2 ** this.failures) : base;
    this.timer = setTimeout(() => void this.tick(), backoff);
  }

  /** Force an immediate poll (used by admin "refresh now"). */
  async pollNow() {
    if (this.timer) clearTimeout(this.timer);
    await this.tick();
  }

  private async tick() {
    if (this.stopped || !this.state) return;
    try {
      const res = await this.source.poll(this.state);
      this.apply(res);
      this.failures = 0;
      this.setStatus('ok');
    } catch (e) {
      this.failures++;
      log.warn('poll failed', { key: this.key, msg: (e as Error).message, failures: this.failures });
      this.setStatus(this.failures > 3 ? 'down' : 'degraded', (e as Error).message);
    } finally {
      this.schedule();
    }
  }

  private apply(res: Awaited<ReturnType<BracketSource['poll']>>) {
    const st = this.state!;
    const now = this.source.now();
    const patch: Patch = { seq: 0, now };
    if (res.entrants) {
      const changedEntrants = Object.values(res.entrants).filter(
        (e) => JSON.stringify({ ...e, mains: [] }) !== JSON.stringify({ ...(st.entrants[e.id] ?? {}), mains: [] }),
      );
      for (const e of Object.values(res.entrants)) e.mains = st.entrants[e.id]?.mains ?? [];
      st.entrants = res.entrants;
      if (changedEntrants.length) patch.entrants = changedEntrants;
    }
    for (const s of res.sets) s.upset = computeUpset(s, st.entrants);
    const { changed, removed } = diffSets(st.sets, res.sets, res.full);
    const feed: FeedItem[] = [];
    for (const s of changed) feed.push(...feedFor(st.sets[s.id], s, st.entrants, now));
    for (const s of changed) st.sets[s.id] = s;
    for (const id of removed) delete st.sets[id];
    if (changed.length) {
      const before = JSON.stringify(Object.values(st.entrants).map((e) => e.mains));
      computeMains(st.entrants, st.sets);
      if (JSON.stringify(Object.values(st.entrants).map((e) => e.mains)) !== before) patch.entrants = Object.values(st.entrants);
      patch.sets = changed;
    }
    if (removed.length) patch.removedSetIds = removed;
    if (res.streamQueue && JSON.stringify(res.streamQueue) !== JSON.stringify(st.streamQueue)) {
      st.streamQueue = res.streamQueue;
      patch.streamQueue = res.streamQueue;
    }
    if (feed.length) {
      this.feed = [...this.feed, ...feed].slice(-FEED_MAX);
      patch.feed = feed;
    }
    this.fetchedAt = Date.now();
    if (patch.sets || patch.removedSetIds || patch.entrants || patch.streamQueue || patch.feed) {
      patch.seq = ++this.seq;
      this.broadcast('patch', patch, patch.seq);
      this.onPatch?.(patch);
    } else {
      // Keep clients' clocks in sync even when nothing changed.
      this.broadcast('tick', { now, fetchedAt: this.fetchedAt });
    }
  }
}

export class HubRegistry {
  private hubs = new Map<string, TournamentHub>();

  constructor(
    private max: number,
    private factory: (key: string) => BracketSource,
  ) {}

  get(key: string): TournamentHub | undefined {
    return this.hubs.get(key);
  }

  all(): TournamentHub[] {
    return [...this.hubs.values()];
  }

  getOrCreate(key: string): TournamentHub {
    const existing = this.hubs.get(key);
    if (existing) return existing;
    const live = [...this.hubs.values()].filter((h) => h.source.kind === 'live');
    if (live.length >= this.max && !key.startsWith('demo')) {
      // Evict the hub with no subscribers, else refuse.
      const idle = live.find((h) => h.subscriberCount === 0);
      if (idle) idle.stop();
      else throw new Error(`Too many tournaments being tracked (max ${this.max}). Try again later.`);
    }
    const hub = new TournamentHub(key, this.factory(key), (h) => {
      if (this.hubs.get(h.key) === h) this.hubs.delete(h.key);
    });
    this.hubs.set(key, hub);
    return hub;
  }
}
