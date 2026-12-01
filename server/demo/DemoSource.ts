// Replays a completed tournament (recorded fixture) as if it were live, on a virtual clock.
// Every set gets a synthetic call → start → complete timeline derived from its real
// timestamps; entrants only appear in a slot once the prereq set has finished.
import type { SetView } from '../../shared/model.js';
import { computeUpset, computeMains } from '../startgg/normalize.js';
import type { BracketSource, LoadResult, PollResult } from '../hub/sources.js';

export interface DemoFixture {
  recordedAt: number;
  data: LoadResult;
}

interface Timeline {
  called: number;
  start: number;
  end: number;
}

const MIN = 60_000;

export function buildTimelines(sets: Record<string, SetView>): Map<string, Timeline> {
  const list = Object.values(sets).filter((s) => s.completedAt);
  const durations = list
    .map((s) => (s.startedAt && s.completedAt ? s.completedAt - s.startedAt : 0))
    .filter((d) => d > 3 * MIN && d < 60 * MIN)
    .sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor(durations.length / 2)] : 12 * MIN;
  const tl = new Map<string, Timeline>();
  const resolve = (s: SetView, depth = 0): Timeline => {
    const hit = tl.get(s.id);
    if (hit) return hit;
    const end = s.completedAt ?? 0;
    let prereqEnd = 0;
    if (depth < 50) {
      for (const sl of s.slots) {
        const p = sl.prereqType === 'set' && sl.prereqId ? sets[sl.prereqId] : undefined;
        if (p?.completedAt) prereqEnd = Math.max(prereqEnd, resolve(p, depth + 1).end);
      }
      // Also wait for each entrant's previous set (prereqs may point at hidden bye sets).
      const mine = new Set(s.slots.map((x) => x.entrantId).filter(Boolean));
      for (const o of list) {
        if (o.id === s.id || !o.completedAt || o.completedAt >= end) continue;
        if (o.slots.some((x) => x.entrantId && mine.has(x.entrantId))) prereqEnd = Math.max(prereqEnd, resolve(o, depth + 1).end);
      }
    }
    let start = s.startedAt && s.completedAt && s.completedAt - s.startedAt > 3 * MIN ? s.startedAt : end - median;
    let fixedEnd = end;
    if (prereqEnd && start < prereqEnd + MIN) start = prereqEnd + MIN;
    if (fixedEnd < start + 3 * MIN) fixedEnd = start + Math.max(3 * MIN, median * 0.6);
    const called = Math.max(prereqEnd + 15_000, start - 2 * MIN);
    const t = { called, start, end: fixedEnd };
    tl.set(s.id, t);
    return t;
  };
  for (const s of list) resolve(s);
  return tl;
}

export class DemoSource implements BracketSource {
  readonly kind = 'demo' as const;
  private timelines: Map<string, Timeline>;
  private t0: number;
  private tEnd: number;
  private realStart = Date.now();
  private streamOwner: string | null = null;

  constructor(
    private fixture: DemoFixture,
    readonly clockRate: number,
  ) {
    this.timelines = buildTimelines(fixture.data.sets);
    const all = [...this.timelines.values()];
    this.t0 = Math.min(...all.map((t) => t.called)) - 3 * MIN;
    this.tEnd = Math.max(...all.map((t) => t.end)) + 8 * MIN;
  }

  now(): number {
    const span = this.tEnd - this.t0;
    const elapsed = (Date.now() - this.realStart) * this.clockRate;
    return this.t0 + (elapsed % span); // loops forever
  }

  async load(): Promise<LoadResult> {
    return this.render(this.now());
  }

  async poll(): Promise<PollResult> {
    const st = this.render(this.now());
    return { sets: Object.values(st.sets), full: true, entrants: st.entrants, streamQueue: st.streamQueue };
  }

  delay(): number {
    return 2_000;
  }

  private render(t: number): LoadResult {
    const src = this.fixture.data;
    const sets: Record<string, SetView> = {};
    const entrants = structuredClone(src.entrants);
    for (const e of Object.values(entrants)) {
      e.placement = null;
      e.mains = [];
    }
    const streams = src.tournament.streams.map((s) => s.name);
    const stream = streams[0] ?? null;

    for (const s of Object.values(src.sets)) {
      const tl = this.timelines.get(s.id);
      const v: SetView = structuredClone(s);
      v.queued = false;
      v.streamName = null;
      // An entrant shows in a set-fed slot only once every earlier set they played has finished.
      // (Prereqs can point at hidden bye sets that aren't in the fixture, so we can't rely on them alone.)
      const visible = (entrantId: string | null, prereqType: string | null, prereqId: string | null) => {
        if (!entrantId || prereqType !== 'set') return true;
        const p = prereqId ? this.timelines.get(prereqId) : undefined;
        if (p && p.end > t) return false;
        const myDone = s.completedAt ?? Infinity;
        for (const other of Object.values(src.sets)) {
          if (other.id === s.id || !other.completedAt || other.completedAt >= myDone) continue;
          if (!other.slots.some((x) => x.entrantId === entrantId)) continue;
          const ot = this.timelines.get(other.id);
          if (ot && ot.end > t) return false;
        }
        return true;
      };
      v.slots = s.slots.map((sl) => ({
        ...sl,
        entrantId: visible(sl.entrantId, sl.prereqType, sl.prereqId) ? sl.entrantId : null,
        score: null,
      }));
      if (!tl || t < tl.called) {
        v.state = 'NOT_STARTED';
        v.startedAt = v.completedAt = null;
        v.winnerId = null;
        v.games = [];
      } else if (t < tl.start) {
        v.state = 'CALLED';
        v.startedAt = v.completedAt = null;
        v.winnerId = null;
        v.games = [];
      } else if (t < tl.end) {
        v.state = 'IN_PROGRESS';
        v.startedAt = tl.start;
        v.completedAt = null;
        v.winnerId = null;
        const n = s.games.length || 1;
        const shown = Math.floor(((t - tl.start) / (tl.end - tl.start)) * n);
        v.games = s.games.slice(0, shown);
      } else {
        v.state = 'COMPLETED';
        v.startedAt = tl.start;
        v.completedAt = tl.end;
        v.slots = s.slots.map((sl) => ({ ...sl }));
      }
      v.updatedAt = tl ? (t >= tl.end ? tl.end : t >= tl.start ? tl.start : t >= tl.called ? tl.called : null) : null;
      sets[v.id] = v;
    }

    // One stream: sticky on the latest-round live set.
    if (stream) {
      const live = Object.values(sets).filter((s) => s.state === 'IN_PROGRESS' || s.state === 'CALLED');
      if (!this.streamOwner || !live.some((s) => s.id === this.streamOwner)) {
        const pick = live.sort((a, b) => Math.abs(b.round) - Math.abs(a.round))[0];
        this.streamOwner = pick?.id ?? null;
      }
      if (this.streamOwner && sets[this.streamOwner]) sets[this.streamOwner].streamName = stream;
    }
    for (const s of Object.values(sets)) s.upset = computeUpset(s, entrants);
    computeMains(entrants, sets);
    const queueIds = Object.values(sets)
      .filter((s) => s.state === 'NOT_STARTED' && s.slots.every((x) => x.entrantId))
      .sort((a, b) => Math.abs(b.round) - Math.abs(a.round))
      .slice(0, 2)
      .map((s) => s.id);
    for (const id of queueIds) sets[id].queued = true;
    return {
      tournament: src.tournament,
      event: { ...src.event, state: 'ACTIVE' },
      entrants,
      sets,
      streamQueue: stream ? [{ stream, setIds: [...(this.streamOwner ? [this.streamOwner] : []), ...queueIds] }] : [],
    };
  }
}
