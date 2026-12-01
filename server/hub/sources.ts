// Bracket data sources. LiveSource polls start.gg; DemoSource (demo/DemoSource.ts) replays a fixture.
import type { EntrantView, EventView, SetView, StreamQueueEntry, TournamentMeta } from '../../shared/model.js';
import { Priority, StartggClient, StartggError } from '../startgg/client.js';
import {
  ENTRANTS_PER_PAGE,
  ENTRANTS_QUERY,
  SETS_PER_PAGE,
  SETS_QUERY,
  SET_PREREQS_PER_PAGE,
  SET_PREREQS_WITH_BYES_QUERY,
  STREAM_QUEUE_QUERY,
  TOURNAMENT_QUERY,
} from '../startgg/queries.js';
import { RawEntrants, RawSetPrereqs, RawSets, RawStreamQueue, RawTournament, type RawSet } from '../startgg/raw.js';
import { log } from '../lib/log.js';
import { applyByePassThrough, buildByePassThrough, computeMains, normalizeEntrant, normalizeSet, normalizeTournament, pickMainEvent, type PrereqRef } from '../startgg/normalize.js';

export interface LoadResult {
  tournament: TournamentMeta;
  event: EventView;
  entrants: Record<string, EntrantView>;
  sets: Record<string, SetView>;
  streamQueue: StreamQueueEntry[];
}

export interface PollResult {
  sets: SetView[];
  full: boolean;
  entrants?: Record<string, EntrantView>;
  streamQueue?: StreamQueueEntry[];
  eventState?: string | null;
}

export interface BracketSource {
  readonly kind: 'live' | 'demo';
  readonly clockRate: number;
  now(): number;
  load(): Promise<LoadResult>;
  poll(current: LoadResult): Promise<PollResult>;
  /** Next poll delay given current state. */
  delay(current: LoadResult): number;
}

export class LiveSource implements BracketSource {
  readonly kind = 'live' as const;
  readonly clockRate = 1;
  private tick = 0;
  private maxUpdatedSec = 0;
  private eventId: string | null;

  constructor(
    private client: StartggClient,
    private slug: string,
    eventId?: string,
  ) {
    this.eventId = eventId ?? null;
  }

  now() {
    return Date.now();
  }

  async load(): Promise<LoadResult> {
    const t = await this.client.query(TOURNAMENT_QUERY, { slug: this.slug }, RawTournament, Priority.LIVE);
    if (!t.tournament) throw new StartggError(`Tournament not found: ${this.slug}`, 'graphql');
    const { meta, events } = normalizeTournament(t.tournament);
    const event = (this.eventId && events.find((e) => e.id === this.eventId)) || pickMainEvent(events);
    if (!event) throw new StartggError('No Melee event in this tournament', 'graphql');
    this.eventId = event.id;
    const entrants = await this.fetchEntrants();
    const sets = await this.fetchSets(entrants, null);
    computeMains(entrants, sets);
    const streamQueue = await this.fetchStreamQueue().catch(() => []);
    return { tournament: meta, event, entrants, sets, streamQueue };
  }

  async poll(cur: LoadResult): Promise<PollResult> {
    this.tick++;
    const fullResync = this.tick % 30 === 0; // ≈ every 5 min at the 10 s live cadence
    let entrants: Record<string, EntrantView> | undefined;
    if (fullResync || this.tick % 12 === 0) entrants = await this.fetchEntrants();
    const ents = entrants ?? cur.entrants;
    const since = fullResync ? null : Math.max(0, this.maxUpdatedSec - 30);
    const setsMap = await this.fetchSets(ents, since);
    let sets = Object.values(setsMap);
    let full = fullResync;
    // When a bracket starts, preview_ ids are replaced with real ids: do a full resync.
    if (!full && sets.some((s) => !cur.sets[s.id]) && Object.keys(cur.sets).some((id) => id.startsWith('preview'))) {
      sets = Object.values(await this.fetchSets(ents, null));
      full = true;
    }
    const streamQueue = this.tick % 2 === 0 ? await this.fetchStreamQueue().catch(() => undefined) : undefined;
    return { sets, full, entrants, streamQueue };
  }

  delay(cur: LoadResult): number {
    const states = Object.values(cur.sets).map((s) => s.state);
    if (states.some((s) => s === 'IN_PROGRESS' || s === 'CALLED')) return 10_000;
    if (cur.event.state === 'COMPLETED' || (states.length > 0 && states.every((s) => s === 'COMPLETED'))) return 120_000;
    return 30_000;
  }

  private async fetchEntrants(): Promise<Record<string, EntrantView>> {
    const out: Record<string, EntrantView> = {};
    for (let page = 1; page <= 40; page++) {
      const r = await this.client.query(ENTRANTS_QUERY, { eventId: this.eventId, page, perPage: ENTRANTS_PER_PAGE }, RawEntrants, Priority.LIVE);
      const nodes = r.event?.entrants.nodes ?? [];
      for (const n of nodes) out[n.id] = normalizeEntrant(n);
      const totalPages = r.event?.entrants.pageInfo?.totalPages ?? 1;
      if (page >= totalPages || nodes.length === 0) break;
    }
    return out;
  }

  private async fetchSets(entrants: Record<string, EntrantView>, updatedAfterSec: number | null): Promise<Record<string, SetView>> {
    const raw: RawSet[] = [];
    for (let page = 1; page <= 100; page++) {
      const r = await this.client.query(
        SETS_QUERY,
        { eventId: this.eventId, page, perPage: SETS_PER_PAGE, updatedAfter: updatedAfterSec },
        RawSets,
        Priority.LIVE,
      );
      const nodes = r.event?.sets.nodes ?? [];
      raw.push(...nodes);
      const totalPages = r.event?.sets.pageInfo?.totalPages ?? 1;
      if (page >= totalPages || nodes.length === 0) break;
    }
    const out: Record<string, SetView> = {};
    for (const r of raw) {
      out[r.id] = normalizeSet(r, entrants);
      if (r.updatedAt && r.updatedAt > this.maxUpdatedSec) this.maxUpdatedSec = r.updatedAt;
    }
    // On full fetches, (re)learn which hidden bye sets sit between visible sets.
    if (updatedAfterSec == null) await this.refreshByes(new Set(Object.keys(out)));
    applyByePassThrough(Object.values(out), this.byes);
    return out;
  }

  private byes = new Map<string, PrereqRef>();

  /** Non-fatal: if this fails, slots just keep pointing at the hidden set ("TBD"). */
  private async refreshByes(visibleIds: Set<string>): Promise<void> {
    try {
      const all: { id: string; slots?: { prereqId?: string | null; prereqType?: string | null; prereqPlacement?: number | null }[] | null }[] = [];
      for (let page = 1; page <= 20; page++) {
        const r = await this.client.query(SET_PREREQS_WITH_BYES_QUERY, { eventId: this.eventId, page, perPage: SET_PREREQS_PER_PAGE }, RawSetPrereqs, Priority.LIVE);
        const nodes = r.event?.sets.nodes ?? [];
        all.push(...nodes);
        if (page >= (r.event?.sets.pageInfo?.totalPages ?? 1) || nodes.length === 0) break;
      }
      this.byes = buildByePassThrough(all, visibleIds);
    } catch (e) {
      log.warn('bye prereq lookup failed', { msg: (e as Error).message });
    }
  }

  private async fetchStreamQueue(): Promise<StreamQueueEntry[]> {
    const r = await this.client.query(STREAM_QUEUE_QUERY, { slug: this.slug }, RawStreamQueue, Priority.LIVE);
    return (r.tournament?.streamQueue ?? [])
      .filter((q) => q.stream?.streamName)
      .map((q) => ({ stream: q.stream!.streamName!, setIds: (q.sets ?? []).map((s) => s.id) }));
  }
}
