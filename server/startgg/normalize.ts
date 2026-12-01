// Raw start.gg → our normalized model.
import type { EntrantView, EventView, SetState, SetView, TournamentMeta } from '../../shared/model.js';
import { upsetFactor } from '../../shared/upset.js';
import type { RawEntrants, RawSet, RawTournament } from './raw.js';
import { MELEE_VIDEOGAME_ID } from './queries.js';

// start.gg ActivityState: 1 CREATED, 2 ACTIVE, 3 COMPLETED, 4 READY, 5 INVALID, 6 CALLED, 7 QUEUED
export function mapSetState(n: number | null | undefined): { state: SetState; queued: boolean } {
  switch (n) {
    case 2:
      return { state: 'IN_PROGRESS', queued: false };
    case 3:
      return { state: 'COMPLETED', queued: false };
    case 6:
      return { state: 'CALLED', queued: false };
    case 7:
      return { state: 'NOT_STARTED', queued: true };
    default:
      return { state: 'NOT_STARTED', queued: false };
  }
}

const ms = (sec: number | null | undefined) => (sec ? sec * 1000 : null);

export function normalizeTournament(raw: NonNullable<RawTournament['tournament']>): { meta: TournamentMeta; events: EventView[] } {
  const melee = (raw.events ?? []).filter((e) => String(e.videogame?.id ?? '') === String(MELEE_VIDEOGAME_ID));
  const events: EventView[] = melee.map((e) => ({
    id: e.id,
    name: e.name,
    slug: e.slug ?? null,
    state: e.state ?? null,
    numEntrants: e.numEntrants ?? null,
    groups: (e.phases ?? [])
      .slice()
      .sort((a, b) => (a.phaseOrder ?? 0) - (b.phaseOrder ?? 0))
      .flatMap((p) =>
        (p.phaseGroups?.nodes ?? []).map((g) => ({
          id: g.id,
          ident: g.displayIdentifier ?? '1',
          bracketType: g.bracketType ?? p.bracketType ?? null,
          phaseId: p.id,
          phaseName: p.name,
        })),
      ),
  }));
  const img = raw.images?.find((i) => i.type === 'profile')?.url ?? raw.images?.[0]?.url ?? null;
  const meta: TournamentMeta = {
    id: raw.id,
    slug: raw.slug,
    name: raw.name,
    startAt: ms(raw.startAt),
    location: [raw.city, raw.addrState].filter(Boolean).join(', ') || null,
    image: img,
    streams: (raw.streams ?? [])
      .filter((s): s is NonNullable<typeof s> => Boolean(s?.streamName))
      .map((s) => ({ name: s.streamName!, source: s.streamSource ?? null })),
    events: events.map((e) => ({ id: e.id, name: e.name, numEntrants: e.numEntrants })),
  };
  return { meta, events };
}

/** Pick the main Melee singles event: prefer names containing "singles", then most entrants. */
export function pickMainEvent(events: EventView[]): EventView | null {
  if (!events.length) return null;
  const score = (e: EventView) => (/singles/i.test(e.name) ? 1e6 : 0) - (/doubles|ladder|amateur|redemption/i.test(e.name) ? 1e6 : 0) + (e.numEntrants ?? 0);
  return events.slice().sort((a, b) => score(b) - score(a))[0];
}

type RawEntrant = NonNullable<RawEntrants['event']>['entrants']['nodes'][number];

export function normalizeEntrant(e: RawEntrant): EntrantView {
  const p = e.participants?.[0];
  const user = p?.user ?? null;
  const loc = user?.location;
  const auth = (type: string) => user?.authorizations?.find((a) => a?.type === type)?.externalUsername ?? null;
  const gamerTag = p?.player?.gamerTag ?? p?.gamerTag ?? e.name ?? 'Unknown';
  return {
    id: e.id,
    name: e.name ?? gamerTag,
    seed: e.initialSeedNum ?? null,
    placement: e.standing?.placement ?? null,
    dq: Boolean(e.isDisqualified),
    player: {
      playerId: p?.player?.id ?? null,
      userId: user?.id ?? null,
      userSlug: user?.slug ?? null,
      gamerTag,
      prefix: (p?.player?.prefix ?? p?.prefix) || null,
      location: [loc?.city, loc?.state, loc?.country].filter(Boolean).join(', ') || null,
      image: user?.images?.find((i) => i.type === 'profile')?.url ?? null,
      twitch: auth('TWITCH'),
      twitter: auth('TWITTER'),
    },
    mains: [],
  };
}

export function normalizeSet(r: RawSet, entrants: Record<string, EntrantView>): SetView {
  const { state, queued } = mapSetState(r.state);
  const slots = (r.slots ?? [])
    .slice()
    .sort((a, b) => (a.slotIndex ?? 0) - (b.slotIndex ?? 0))
    .map((sl) => ({
      entrantId: sl.entrant?.id ?? null,
      prereqType: sl.prereqType ?? null,
      prereqId: sl.prereqId ?? null,
      prereqPlacement: sl.prereqPlacement ?? null,
      score: sl.standing?.stats?.score?.value ?? null,
    }));
  const winnerId = r.winnerId ?? null;
  const isDQ = slots.some((s) => s.score === -1);
  const set: SetView = {
    id: r.id,
    groupId: r.phaseGroup?.id ?? null,
    round: r.round ?? 0,
    fullRoundText: r.fullRoundText ?? '',
    identifier: r.identifier ?? '',
    state,
    queued,
    slots,
    winnerId,
    totalGames: r.totalGames ?? null,
    startedAt: ms(r.startedAt),
    completedAt: ms(r.completedAt),
    updatedAt: ms(r.updatedAt),
    streamName: r.stream?.streamName ?? null,
    station: r.station?.number ?? null,
    games: (r.games ?? [])
      .slice()
      .sort((a, b) => (a.orderNum ?? 0) - (b.orderNum ?? 0))
      .map((g) => ({
        order: g.orderNum ?? 0,
        winnerId: g.winnerId ?? null,
        stage: g.stage?.name ?? null,
        selections: (g.selections ?? [])
          .filter((x) => x.entrant?.id && x.character?.id != null)
          .map((x) => ({ entrantId: x.entrant!.id, characterId: x.character!.id })),
      })),
    isDQ,
    upset: null,
  };
  set.upset = computeUpset(set, entrants);
  return set;
}

export interface PrereqRef {
  prereqType: string | null;
  prereqId: string | null;
  prereqPlacement: number | null;
}

/**
 * For sets that start.gg hides by default (byes), record the one real feeder slot behind each.
 * `all` comes from the showByes:true query; `visibleIds` are the sets we actually display.
 */
export function buildByePassThrough(
  all: { id: string; slots?: { prereqId?: string | null; prereqType?: string | null; prereqPlacement?: number | null }[] | null }[],
  visibleIds: Set<string>,
): Map<string, PrereqRef> {
  const map = new Map<string, PrereqRef>();
  for (const s of all) {
    if (visibleIds.has(s.id)) continue;
    const feeders = (s.slots ?? []).filter((x) => x.prereqId && x.prereqType && x.prereqType !== 'bye');
    if (feeders.length === 1) {
      const f = feeders[0];
      map.set(s.id, { prereqType: f.prereqType ?? null, prereqId: f.prereqId ?? null, prereqPlacement: f.prereqPlacement ?? null });
    }
  }
  return map;
}

/** Rewrite slots that point at hidden bye sets so they point at the real feeder (in place). */
export function applyByePassThrough(sets: Iterable<SetView>, map: Map<string, PrereqRef>): void {
  if (map.size === 0) return;
  for (const s of sets) {
    s.slots = s.slots.map((sl) => {
      let cur: PrereqRef = { prereqType: sl.prereqType, prereqId: sl.prereqId, prereqPlacement: sl.prereqPlacement };
      for (let hop = 0; hop < 4 && cur.prereqType === 'set' && cur.prereqId && map.has(cur.prereqId); hop++) cur = map.get(cur.prereqId)!;
      return { ...sl, ...cur };
    });
  }
}

export function computeUpset(set: SetView, entrants: Record<string, EntrantView>): SetView['upset'] {
  if (set.state !== 'COMPLETED' || !set.winnerId || set.isDQ) return null;
  const loserId = set.slots.map((s) => s.entrantId).find((id) => id && id !== set.winnerId);
  const ws = entrants[set.winnerId]?.seed;
  const ls = loserId ? entrants[loserId]?.seed : null;
  if (!ws || !ls) return null;
  const factor = upsetFactor(ws, ls);
  return factor > 0 ? { factor, winnerSeed: ws, loserSeed: ls } : null;
}

/** Most-played characters per entrant, from tonight's reported games. */
export function computeMains(entrants: Record<string, EntrantView>, sets: Record<string, SetView>): void {
  const counts = new Map<string, Map<number, number>>();
  for (const s of Object.values(sets)) {
    for (const g of s.games) {
      for (const sel of g.selections) {
        const m = counts.get(sel.entrantId) ?? new Map<number, number>();
        m.set(sel.characterId, (m.get(sel.characterId) ?? 0) + 1);
        counts.set(sel.entrantId, m);
      }
    }
  }
  for (const [id, m] of counts) {
    const e = entrants[id];
    if (e) e.mains = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }
}
