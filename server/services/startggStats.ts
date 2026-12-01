// start.gg-backed H2H and our local Glicko-2 ratings.
import type { EntrantView, SetView } from '../../shared/model.js';
import { computeH2H, type H2HSet } from '../../shared/h2h.js';
import { rateHistory, type HistorySet, type Rating } from '../../shared/glicko2.js';
import type { Cache } from '../lib/cache.js';
import { log } from '../lib/log.js';
import { Priority, type StartggClient } from '../startgg/client.js';
import { H2H_PER_PAGE, H2H_QUERY, HISTORY_MAX_PAGES, HISTORY_PER_PAGE, PLAYER_HISTORY_QUERY } from '../startgg/queries.js';
import { RawPlayerSets } from '../startgg/raw.js';

const H = 3600_000;

type RawNode = NonNullable<NonNullable<NonNullable<RawPlayerSets['player']>['sets']>['nodes']>[number];

export interface HistoryRecord extends H2HSet {
  eventId: string | null;
  eventStart: number | null;
}

function toRecord(n: RawNode): HistoryRecord | null {
  if (String(n.event?.videogame?.id ?? '1') !== '1') return null;
  const slots = n.slots ?? [];
  if (slots.length !== 2) return null;
  const pids = slots.map((s) => s.entrant?.participants?.[0]?.player?.id ?? null);
  const eids = slots.map((s) => s.entrant?.id ?? null);
  if (!pids[0] || !pids[1] || (slots[0].entrant?.participants?.length ?? 0) > 1) return null; // singles only
  const wIdx = eids.indexOf(n.winnerId ?? null);
  if (wIdx < 0) return null;
  return {
    id: n.id,
    completedAt: n.completedAt ? n.completedAt * 1000 : null,
    eventName: [n.event?.tournament?.name, n.event?.name].filter(Boolean).join(' · ') || null,
    isOnline: Boolean(n.event?.isOnline),
    winnerPlayerId: pids[wIdx]!,
    playerIds: [pids[0], pids[1]],
    scores: [slots[0].standing?.stats?.score?.value ?? null, slots[1].standing?.stats?.score?.value ?? null],
    eventId: n.event?.id ?? null,
    eventStart: n.event?.startAt ? n.event.startAt * 1000 : null,
  };
}

/** Convert tonight's completed sets to H2H records (entrant ids → player ids). */
export function tonightRecords(sets: SetView[], entrants: Record<string, EntrantView>, eventName: string): HistoryRecord[] {
  const out: HistoryRecord[] = [];
  for (const s of sets) {
    if (s.state !== 'COMPLETED' || !s.winnerId || s.slots.length !== 2) continue;
    const pids = s.slots.map((sl) => (sl.entrantId ? entrants[sl.entrantId]?.player.playerId : null));
    const w = entrants[s.winnerId]?.player.playerId;
    if (!pids[0] || !pids[1] || !w) continue;
    out.push({
      id: s.id,
      completedAt: s.completedAt,
      eventName,
      isOnline: false,
      winnerPlayerId: w,
      playerIds: [pids[0], pids[1]],
      scores: [s.slots[0].score, s.slots[1].score],
      eventId: null,
      eventStart: s.completedAt,
    });
  }
  return out;
}

export class StartggStats {
  constructor(
    private client: StartggClient,
    private cache: Cache,
  ) {}

  /** All historical sets between two players (both directions are the same set list). */
  async h2hSets(a: string, b: string, priority: number = Priority.CLICK): Promise<HistoryRecord[]> {
    const [x, y] = [a, b].sort();
    return this.cache.wrap(`sgg:h2h:${x}:${y}`, 24 * H, async () => {
      const out: HistoryRecord[] = [];
      for (let page = 1; page <= 3; page++) {
        const r = await this.client.query(H2H_QUERY, { playerId: x, opponentId: y, page, perPage: H2H_PER_PAGE }, RawPlayerSets, priority);
        for (const n of r.player?.sets?.nodes ?? []) {
          const rec = toRecord(n);
          if (rec) out.push(rec);
        }
        if (page >= (r.player?.sets?.pageInfo?.totalPages ?? 1)) break;
      }
      return out;
    });
  }

  async history(playerId: string, priority: number = Priority.BACKGROUND): Promise<HistoryRecord[]> {
    return this.cache.wrap(`sgg:hist:${playerId}`, 12 * H, async () => {
      const out: HistoryRecord[] = [];
      for (let page = 1; page <= HISTORY_MAX_PAGES; page++) {
        const r = await this.client.query(PLAYER_HISTORY_QUERY, { playerId, page, perPage: HISTORY_PER_PAGE }, RawPlayerSets, priority);
        for (const n of r.player?.sets?.nodes ?? []) {
          const rec = toRecord(n);
          if (rec) out.push(rec);
        }
        if (page >= (r.player?.sets?.pageInfo?.totalPages ?? 1)) break;
      }
      return out;
    });
  }

  h2h(history: HistoryRecord[], tonight: HistoryRecord[], a: string, b: string, excludeEventId: string | null) {
    const hist = excludeEventId ? history.filter((h) => h.eventId !== excludeEventId) : history;
    return computeH2H([...tonight, ...hist], a, b);
  }
}

/** Local Glicko-2 for one tournament's entrants, from their recent start.gg history (pre-event). */
export class LocalRatings {
  private ratings = new Map<string, Rating>();
  private computedAt = 0;
  private running: Promise<void> | null = null;
  progress = { done: 0, total: 0 };

  constructor(
    private stats: StartggStats,
    private excludeEventId: string,
  ) {}

  get(playerId: string | null): Rating | null {
    return playerId ? this.ratings.get(playerId) ?? null : null;
  }

  get ready() {
    return this.computedAt > 0;
  }

  get asOf() {
    return this.computedAt;
  }

  /** Fetches histories at background priority and recomputes. Safe to call repeatedly. */
  ensure(playerIds: string[]): Promise<void> {
    if (this.running) return this.running;
    if (this.computedAt && Date.now() - this.computedAt < 30 * 60_000) return Promise.resolve();
    this.progress = { done: 0, total: playerIds.length };
    this.running = (async () => {
      const all = new Map<string, HistoryRecord>();
      await Promise.all(
        playerIds.map(async (pid) => {
          try {
            for (const r of await this.stats.history(pid)) all.set(r.id, r);
          } catch (e) {
            log.warn('history fetch failed', { pid, msg: (e as Error).message });
          } finally {
            this.progress.done++;
          }
        }),
      );
      const hist: HistorySet[] = [...all.values()]
        .filter((r) => r.eventId !== this.excludeEventId && !r.isOnline && !r.scores.includes(-1))
        .map((r) => ({
          periodKey: r.eventId ?? r.id,
          periodTime: r.eventStart ?? r.completedAt ?? 0,
          a: r.playerIds[0],
          b: r.playerIds[1],
          winner: r.winnerPlayerId,
        }));
      this.ratings = rateHistory(hist);
      this.computedAt = Date.now();
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }
}
