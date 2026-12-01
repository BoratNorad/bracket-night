// Which set a "Stream Match" view should show: on stream now → next in the stream queue → last on stream.
import type { SetView, Snapshot } from './model.js';

export type StreamPick = { set: SetView; kind: 'now' | 'next' | 'last'; stream: string | null };

const live = (s: SetView) => s.state !== 'COMPLETED';
const rank = (s: SetView) => (s.state === 'IN_PROGRESS' ? 0 : s.state === 'CALLED' ? 1 : 2);

/** Which set the Stream Match panel should show, given the streams on this dashboard. */
export function pickStreamSet(snap: Snapshot, channels: string[], prefer: string | null): StreamPick | null {
  const wanted = (prefer ? [prefer] : channels).map((c) => c.toLowerCase());
  const sets = Object.values(snap.sets);
  const onStream = sets.filter((s) => s.streamName && live(s));
  const mine = onStream.filter((s) => wanted.includes(s.streamName!.toLowerCase()));
  const best = (list: SetView[]) => list.slice().sort((a, b) => rank(a) - rank(b) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
  const now = best(mine.length ? mine : prefer ? [] : onStream);
  if (now) return { set: now, kind: 'now', stream: now.streamName };
  // Next in the start.gg stream queue.
  const queues = snap.streamQueue.filter((q) => !wanted.length || wanted.includes(q.stream.toLowerCase()));
  for (const q of queues.length ? queues : prefer ? [] : snap.streamQueue) {
    const next = q.setIds.map((id) => snap.sets[id]).find((s) => s && live(s));
    if (next) return { set: next, kind: 'next', stream: q.stream };
  }
  // Most recent set that was on stream.
  const done = sets
    .filter((s) => s.streamName && s.state === 'COMPLETED' && (!wanted.length || wanted.includes(s.streamName.toLowerCase())))
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))[0];
  return done ? { set: done, kind: 'last', stream: done.streamName } : null;
}
