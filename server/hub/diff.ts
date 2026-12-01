// Diffing normalized sets and turning transitions into human-readable feed items.
import type { EntrantView, FeedItem, SetView } from '../../shared/model.js';

const stable = (s: SetView) => JSON.stringify(s);

export function diffSets(
  prev: Record<string, SetView>,
  incoming: SetView[],
  full: boolean,
): { changed: SetView[]; removed: string[] } {
  const changed: SetView[] = [];
  const seen = new Set<string>();
  for (const s of incoming) {
    seen.add(s.id);
    const p = prev[s.id];
    if (!p || stable(p) !== stable(s)) changed.push(s);
  }
  const removed = full ? Object.keys(prev).filter((id) => !seen.has(id)) : [];
  return { changed, removed };
}

const nameOf = (entrants: Record<string, EntrantView>, id: string | null) =>
  (id && entrants[id]?.player.gamerTag) || 'TBD';

export function versus(s: SetView, entrants: Record<string, EntrantView>): string {
  return `${nameOf(entrants, s.slots[0]?.entrantId ?? null)} vs ${nameOf(entrants, s.slots[1]?.entrantId ?? null)}`;
}

export function scoreLine(s: SetView, entrants: Record<string, EntrantView>): string {
  const [a, b] = s.slots;
  if (!a || !b) return versus(s, entrants);
  const winFirst = s.winnerId && b.entrantId === s.winnerId;
  const [w, l] = winFirst ? [b, a] : [a, b];
  const sc = (x: number | null) => (x === -1 ? 'DQ' : x ?? '?');
  return `${nameOf(entrants, w.entrantId)} ${sc(w.score)}–${sc(l.score)} ${nameOf(entrants, l.entrantId)}`;
}

export function feedFor(
  prev: SetView | undefined,
  next: SetView,
  entrants: Record<string, EntrantView>,
  now: number,
): FeedItem[] {
  const out: FeedItem[] = [];
  const push = (kind: FeedItem['kind'], text: string) =>
    out.push({ id: `${next.id}:${kind}:${now}`, ts: now, kind, setId: next.id, text });
  const round = next.fullRoundText ? ` · ${next.fullRoundText}` : '';
  if (prev?.state !== next.state) {
    if (next.state === 'CALLED') push('set.called', `Called: ${versus(next, entrants)}${round}`);
    if (next.state === 'IN_PROGRESS') push('set.started', `Now playing: ${versus(next, entrants)}${round}`);
    if (next.state === 'COMPLETED') {
      if (next.isDQ) push('dq', `DQ: ${scoreLine(next, entrants)}${round}`);
      else push('set.completed', `${scoreLine(next, entrants)}${round}`);
      if (next.upset) {
        const w = nameOf(entrants, next.winnerId);
        const loserId = next.slots.find((s) => s.entrantId && s.entrantId !== next.winnerId)?.entrantId ?? null;
        push(
          'upset',
          `UPSET! ${w} (seed ${next.upset.winnerSeed}) over ${nameOf(entrants, loserId)} (seed ${next.upset.loserSeed}) · UF ${next.upset.factor}`,
        );
      }
    }
  }
  if (next.streamName && next.streamName !== prev?.streamName && next.state !== 'COMPLETED') {
    push('stream.assigned', `On stream (${next.streamName}): ${versus(next, entrants)}${round}`);
  }
  return out;
}

/** Seed the ticker on first load with the most recent completed results. */
export function initialFeed(sets: Record<string, SetView>, entrants: Record<string, EntrantView>, limit = 12): FeedItem[] {
  return Object.values(sets)
    .filter((s) => s.state === 'COMPLETED' && s.completedAt)
    .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
    .slice(0, limit)
    .flatMap((s) => {
      const ts = s.completedAt!;
      const items: FeedItem[] = [{ id: `${s.id}:done`, ts, kind: s.isDQ ? 'dq' : 'set.completed', setId: s.id, text: `${scoreLine(s, entrants)} · ${s.fullRoundText}` }];
      if (s.upset) items.push({ id: `${s.id}:upset`, ts, kind: 'upset', setId: s.id, text: `UPSET! ${nameOf(entrants, s.winnerId)} (seed ${s.upset.winnerSeed}) · UF ${s.upset.factor}` });
      return items;
    })
    .sort((a, b) => a.ts - b.ts);
}
