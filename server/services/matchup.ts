// Assembles the Matchup Card: start.gg H2H + tonight, LuckyStats (if available) or our Glicko-2,
// win probability, and each player's path tonight. Every number carries provenance.
import type { EntrantView, LuckyPlayerView, MatchupView, Provenance, SetView } from '../../shared/model.js';
import { mergeH2H } from '../../shared/h2h.js';
import { DEFAULT_RATING, winProbability } from '../../shared/glicko2.js';
import type { TournamentHub } from '../hub/TournamentHub.js';
import { Priority } from '../startgg/client.js';
import { log } from '../lib/log.js';
import { LSPriority, type LSStreamPlayer, type LuckyStatsService } from './luckystats.js';
import { LocalRatings, tonightRecords, type StartggStats } from './startggStats.js';

const prov = (kind: Provenance['kind'], source: Provenance['source'], asOf = Date.now()): Provenance => ({ kind, source, asOf });

export function pathTonight(entrantId: string | null, sets: Record<string, SetView>): string[] {
  if (!entrantId) return [];
  return Object.values(sets)
    .filter((s) => s.state === 'COMPLETED' && s.slots.some((sl) => sl.entrantId === entrantId))
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0))
    .map((s) => s.id);
}

export function toLuckyView(p: LSStreamPlayer | null): LuckyPlayerView | null {
  if (!p) return null;
  return {
    id: p.id,
    // Only link to URLs LuckyStats gives us; we don't guess their URL scheme.
    url: p.url ?? 'https://luckystats.gg/?tab=players',
    elo: p.elo ?? null,
    eloRd: p.eloRd ?? null,
    luckyRank: p.luckyRank ?? null,
    playerClass: null,
    primaryRegion: p.primaryRegion ?? null,
    regionRank: p.regionRank ?? null,
    characterName: p.characterName ?? null,
    advanced: p.advancedStats
      ? {
          opkPlus: p.advancedStats.opkPlus,
          defPlus: p.advancedStats.defPlus,
          neutralPlus: p.advancedStats.neutralPlus,
          overallPlus: p.advancedStats.overallPlus,
          games: p.advancedStats.games,
        }
      : null,
    twitch: null,
  };
}

export class MatchupService {
  private ratings = new Map<string, LocalRatings>();

  constructor(
    private sgg: StartggStats | null,
    private lucky: LuckyStatsService | null,
  ) {}

  localRatings(hub: TournamentHub): LocalRatings | null {
    if (!this.sgg || !hub.state) return null;
    let r = this.ratings.get(hub.key);
    if (!r) {
      r = new LocalRatings(this.sgg, hub.state.event.id);
      this.ratings.set(hub.key, r);
    }
    return r;
  }

  /** Kick off background rating prefetch for a hub's entrants. */
  warmRatings(hub: TournamentHub) {
    const r = this.localRatings(hub);
    if (!r || !hub.state) return;
    const pids = Object.values(hub.state.entrants)
      .map((e) => e.player.playerId)
      .filter((x): x is string => Boolean(x));
    r.ensure(pids).catch((e) => log.warn('ratings warm failed', { msg: (e as Error).message }));
  }

  luckyPriority(set: SetView): number {
    if (set.streamName || set.state === 'IN_PROGRESS') return LSPriority.ON_STREAM;
    if (set.state === 'CALLED' || set.queued) return LSPriority.CALLED;
    return LSPriority.CLICK;
  }

  async build(hub: TournamentHub, setId: string, clicked = true): Promise<MatchupView> {
    const st = hub.state;
    if (!st) throw new Error('Tournament not loaded');
    const set = st.sets[setId];
    if (!set) throw new Error('Set not found');
    const [ea, eb] = set.slots.map((s) => (s.entrantId ? st.entrants[s.entrantId] ?? null : null)) as [EntrantView | null, EntrantView | null];
    const view: MatchupView = {
      setId,
      a: ea,
      b: eb,
      h2h: null,
      ratingA: null,
      ratingB: null,
      winProbA: null,
      lucky: null,
      pathA: pathTonight(ea?.id ?? null, st.sets),
      pathB: pathTonight(eb?.id ?? null, st.sets),
      notes: [],
    };
    if (!ea || !eb) return view;
    const pa = ea.player.playerId;
    const pb = eb.player.playerId;
    const tonight = tonightRecords(Object.values(st.sets), st.entrants, st.tournament.name);
    const tonightAB = tonight.filter((r) => pa && pb && r.playerIds.includes(pa) && r.playerIds.includes(pb));
    const tA = tonightAB.filter((r) => r.winnerPlayerId === pa).length;
    const tB = tonightAB.length - tA;

    // LuckyStats first (if enabled), never blocking the rest.
    let lsDone = false;
    if (this.lucky?.enabled && hub.source.kind === 'live') {
      try {
        const pri = clicked ? Math.min(LSPriority.CLICK, this.luckyPriority(set)) : this.luckyPriority(set);
        const m = await this.lucky.matchup(ea.player, eb.player, pri);
        if (m) {
          view.lucky = { a: toLuckyView(m.a), b: toLuckyView(m.b), raw: m.raw };
          const asOf = m.fetchedAt;
          if (m.a?.elo != null) view.ratingA = { rating: m.a.elo, rd: m.a.eloRd ?? null, provenance: prov('cached', 'luckystats', asOf), label: 'LuckyStats Elo' };
          if (m.b?.elo != null) view.ratingB = { rating: m.b.elo, rd: m.b.eloRd ?? null, provenance: prov('cached', 'luckystats', asOf), label: 'LuckyStats Elo' };
          if (m.aWins != null && m.bWins != null) {
            const includes = await this.lucky.hasEvent(st.event.id);
            const merged = mergeH2H({ aWins: m.aWins, bWins: m.bWins }, { aWins: tA, bWins: tB }, includes);
            view.h2h = { ...merged, lastMeeting: null, provenance: prov('cached', 'luckystats', asOf), basis: 'luckystats' };
          }
          if (m.winProbA != null) {
            const v = m.winProbA > 1 ? m.winProbA / 100 : m.winProbA;
            view.winProbA = { value: v, provenance: prov('cached', 'luckystats', asOf), label: 'LuckyStats' };
          }
          lsDone = true;
        }
      } catch (e) {
        view.notes.push(`LuckyStats unavailable: ${(e as Error).message}`);
      }
    }

    // start.gg H2H (also gives "last meeting"), merged with tonight.
    if (this.sgg && pa && pb) {
      try {
        const hist = await this.sgg.h2hSets(pa, pb, clicked ? Priority.CLICK : Priority.WARM);
        const rec = this.sgg.h2h(hist, tonight, pa, pb, st.event.id);
        const last = rec.last
          ? {
              date: rec.last.completedAt,
              event: rec.last.eventName,
              score: rec.last.scores.every((x) => x != null) ? `${rec.last.scores[rec.last.playerIds.indexOf(pa)]}–${rec.last.scores[rec.last.playerIds.indexOf(pb)]}` : null,
              winner: (rec.last.winnerPlayerId === pa ? 'a' : 'b') as 'a' | 'b',
            }
          : null;
        if (!view.h2h) {
          view.h2h = { aWins: rec.aWins, bWins: rec.bWins, tonightA: tA, tonightB: tB, lastMeeting: last, provenance: prov('cached', 'startgg'), basis: 'startgg' };
        } else view.h2h.lastMeeting = last;
      } catch (e) {
        view.notes.push(`start.gg H2H unavailable: ${(e as Error).message}`);
      }
    }

    // Local Glicko-2 fallback.
    const lr = this.localRatings(hub);
    if (lr) {
      if (!lr.ready) {
        this.warmRatings(hub);
        view.notes.push(`Computing local ratings (${lr.progress.done}/${lr.progress.total} players)…`);
      }
      // Players with no prior history are "unrated": the Glicko-2 prior 1500 ± 350.
      const ra = lr.ready ? lr.get(pa) ?? DEFAULT_RATING : null;
      const rb = lr.ready ? lr.get(pb) ?? DEFAULT_RATING : null;
      const asOf = lr.asOf;
      const label = (r: typeof ra) => (r === DEFAULT_RATING ? 'Local Glicko-2 (unrated)' : 'Local Glicko-2');
      if (!view.ratingA && ra) view.ratingA = { rating: ra.rating, rd: ra.rd, provenance: prov('computed', 'bracket-night', asOf), label: label(ra) };
      if (!view.ratingB && rb) view.ratingB = { rating: rb.rating, rd: rb.rd, provenance: prov('computed', 'bracket-night', asOf), label: label(rb) };
      if (!view.winProbA && ra && rb) {
        view.winProbA = { value: winProbability(ra, rb), provenance: prov('computed', 'bracket-night', asOf), label: 'Local Glicko-2' };
      }
    }
    if (!lsDone && this.lucky?.enabled && hub.source.kind === 'demo') view.notes.push('Demo mode: LuckyStats calls are disabled to save quota.');
    return view;
  }
}
