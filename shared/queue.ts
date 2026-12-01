// TO-panel derivations (pure): up next, on deck, in progress, alerts,
// who's waiting on whom, and a projected end-time range.
import type { EntrantView, SetView } from './model.js';

export interface QueueView {
  inProgress: { set: SetView; elapsedMs: number }[];
  called: { set: SetView; waitingMs: number }[];
  upNext: { set: SetView; readyMs: number }[];
  onDeck: { set: SetView; blockedOn: string | null }[];
  waiting: WaitInfo[];
  alerts: Alert[];
  projection: Projection | null;
  completed: number;
  total: number;
}

export interface WaitInfo {
  setId: string;
  waitingEntrantId: string;
  onSetId: string | null; // set that must finish first
  onEntrantIds: string[]; // the players being waited on (if known)
  reason: 'prereq' | 'busy';
  sinceMs: number | null;
}

export interface Alert {
  id: string;
  setId: string;
  level: 'warn' | 'crit';
  text: string;
}

export interface Projection {
  remainingSets: number;
  avgSetMs: number;
  parallel: number;
  criticalPath: number;
  earliest: number; // ms epoch
  latest: number;
}

export interface QueueOptions {
  staleInProgressMin: number;
  staleCalledMin: number;
  idleReadyMin: number;
}

export const DEFAULT_QUEUE_OPTIONS: QueueOptions = { staleInProgressMin: 20, staleCalledMin: 10, idleReadyMin: 15 };

const active = (s: SetView) => s.state === 'IN_PROGRESS' || s.state === 'CALLED';

function previousSetEnd(entrantId: string, sets: SetView[], before?: SetView): number | null {
  let best: number | null = null;
  for (const s of sets) {
    if (s === before || s.state !== 'COMPLETED' || !s.completedAt) continue;
    if (s.slots.some((x) => x.entrantId === entrantId)) best = Math.max(best ?? 0, s.completedAt);
  }
  return best;
}

export function deriveQueue(
  setsById: Record<string, SetView>,
  entrants: Record<string, EntrantView>,
  now: number,
  opts: QueueOptions = DEFAULT_QUEUE_OPTIONS,
): QueueView {
  const sets = Object.values(setsById);
  const busy = new Map<string, SetView>();
  for (const s of sets) if (active(s)) for (const sl of s.slots) if (sl.entrantId) busy.set(sl.entrantId, s);
  const name = (id: string | null | undefined) => (id && entrants[id]?.player.gamerTag) || 'TBD';

  const inProgress = sets
    .filter((s) => s.state === 'IN_PROGRESS')
    .map((set) => ({ set, elapsedMs: Math.max(0, now - (set.startedAt ?? set.updatedAt ?? now)) }))
    .sort((a, b) => b.elapsedMs - a.elapsedMs);
  const called = sets
    .filter((s) => s.state === 'CALLED')
    .map((set) => ({ set, waitingMs: Math.max(0, now - (set.updatedAt ?? now)) }))
    .sort((a, b) => b.waitingMs - a.waitingMs);

  const waiting: WaitInfo[] = [];
  const ready: { set: SetView; readyAt: number }[] = [];
  const onDeck: { set: SetView; blockedOn: string | null }[] = [];
  for (const s of sets) {
    if (s.state !== 'NOT_STARTED') continue;
    const known = s.slots.filter((x) => x.entrantId);
    if (known.length === 2) {
      const busySet = known.map((k) => busy.get(k.entrantId!)).find(Boolean);
      if (busySet) {
        const free = known.find((k) => !busy.get(k.entrantId!));
        const playing = known.find((k) => busy.get(k.entrantId!));
        if (free?.entrantId && playing?.entrantId) {
          waiting.push({
            setId: s.id,
            waitingEntrantId: free.entrantId,
            onSetId: busySet.id,
            onEntrantIds: busySet.slots.map((x) => x.entrantId).filter((x): x is string => Boolean(x)),
            reason: 'busy',
            sinceMs: previousSetEnd(free.entrantId, sets),
          });
        }
        onDeck.push({ set: s, blockedOn: busySet.id });
        continue;
      }
      const readyAt = Math.max(0, ...known.map((k) => previousSetEnd(k.entrantId!, sets) ?? 0));
      ready.push({ set: s, readyAt });
    } else if (known.length === 1) {
      const emptySlot = s.slots.find((x) => !x.entrantId);
      const feeder = emptySlot?.prereqType === 'set' && emptySlot.prereqId ? setsById[emptySlot.prereqId] ?? null : null;
      waiting.push({
        setId: s.id,
        waitingEntrantId: known[0].entrantId!,
        onSetId: feeder?.id ?? null,
        onEntrantIds: feeder ? feeder.slots.map((x) => x.entrantId).filter((x): x is string => Boolean(x)) : [],
        reason: 'prereq',
        sinceMs: previousSetEnd(known[0].entrantId!, sets),
      });
      if (feeder && active(feeder)) onDeck.push({ set: s, blockedOn: feeder.id });
    }
  }
  ready.sort((a, b) => Number(b.set.queued) - Number(a.set.queued) || a.readyAt - b.readyAt || Math.abs(a.set.round) - Math.abs(b.set.round) || a.set.identifier.localeCompare(b.set.identifier));
  const upNext = ready.map((r) => ({ set: r.set, readyMs: r.readyAt ? Math.max(0, now - r.readyAt) : 0 }));
  waiting.sort((a, b) => (a.sinceMs ?? now) - (b.sinceMs ?? now));

  const alerts: Alert[] = [];
  for (const { set, elapsedMs } of inProgress) {
    const min = elapsedMs / 60000;
    if (min >= opts.staleInProgressMin)
      alerts.push({
        id: `stale:${set.id}`,
        setId: set.id,
        level: min >= opts.staleInProgressMin * 1.5 ? 'crit' : 'warn',
        text: `${name(set.slots[0]?.entrantId)} vs ${name(set.slots[1]?.entrantId)} in progress ${Math.floor(min)} min`,
      });
  }
  for (const { set, waitingMs } of called) {
    const min = waitingMs / 60000;
    if (min >= opts.staleCalledMin)
      alerts.push({ id: `called:${set.id}`, setId: set.id, level: 'warn', text: `Called ${Math.floor(min)} min ago, not started: ${name(set.slots[0]?.entrantId)} vs ${name(set.slots[1]?.entrantId)}` });
  }
  for (const { set, readyMs } of upNext) {
    const min = readyMs / 60000;
    if (readyMs && min >= opts.idleReadyMin)
      alerts.push({ id: `idle:${set.id}`, setId: set.id, level: 'warn', text: `Ready ${Math.floor(min)} min, not called: ${name(set.slots[0]?.entrantId)} vs ${name(set.slots[1]?.entrantId)}` });
  }

  const completed = sets.filter((s) => s.state === 'COMPLETED').length;
  return {
    inProgress,
    called,
    upNext,
    onDeck,
    waiting,
    alerts,
    projection: projectEnd(setsById, now),
    completed,
    total: sets.length,
  };
}

/** Projected finish window from observed set durations, parallelism, and the remaining critical path. */
export function projectEnd(setsById: Record<string, SetView>, now: number): Projection | null {
  const sets = Object.values(setsById);
  const remaining = sets.filter((s) => s.state !== 'COMPLETED');
  if (sets.length === 0) return null;
  if (remaining.length === 0) return { remainingSets: 0, avgSetMs: 0, parallel: 0, criticalPath: 0, earliest: now, latest: now };
  const durs = sets
    .filter((s) => s.state === 'COMPLETED' && s.startedAt && s.completedAt)
    .map((s) => s.completedAt! - s.startedAt!)
    .filter((d) => d > 2 * 60000 && d < 60 * 60000)
    .sort((a, b) => a - b);
  const avg = durs.length >= 2 ? durs[Math.floor(durs.length / 2)] : 12 * 60000;
  const inProg = remaining.filter((s) => s.state === 'IN_PROGRESS').length;
  const parallel = Math.max(1, inProg);
  // Critical path: longest chain of remaining sets through set-prereqs.
  const depth = new Map<string, number>();
  const visit = (s: SetView, guard = 0): number => {
    const d = depth.get(s.id);
    if (d != null) return d;
    if (guard > 60) return 1;
    let best = 0;
    for (const sl of s.slots) {
      const p = sl.prereqType === 'set' && sl.prereqId ? setsById[sl.prereqId] : undefined;
      if (p && p.state !== 'COMPLETED') best = Math.max(best, visit(p, guard + 1));
    }
    const v = best + 1;
    depth.set(s.id, v);
    return v;
  };
  let critical = 0;
  for (const s of remaining) critical = Math.max(critical, visit(s));
  // A GF reset that may never be played counts half.
  const resetish = remaining.filter((s) => /reset/i.test(s.fullRoundText)).length;
  const effective = remaining.length - resetish * 0.5;
  const byThroughput = (effective / parallel) * avg;
  const byPath = critical * avg;
  const est = Math.max(byThroughput, byPath);
  return {
    remainingSets: remaining.length,
    avgSetMs: avg,
    parallel,
    criticalPath: critical,
    earliest: now + est * 0.8,
    latest: now + est * 1.3,
  };
}
