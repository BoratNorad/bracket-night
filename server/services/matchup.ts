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

export interface SetOdds {
  p: number; // win probability for slot 0
  src: 'luckystats' | 'luckystats-rating' | 'local';
}

export function pathTonight(entrantId: string | null, sets: Record<string, SetView>): string[] {
  if (!entrantId) return [];
  return Object.values(sets)
    .filter((s) => s.state === 'COMPLETED' && s.slots.some((sl) => sl.entrantId === entrantId))
    .sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0))
    .map((s) => s.id);
}

export function toLuckyView(p: LSStreamPlayer | null, rd: number | null = null): LuckyPlayerView | null {
  if (!p) return null;
  return {
    id: p.id,
    // Only link to URLs LuckyStats gives us; we don't guess their URL scheme.
    url: p.url ?? 'https://luckystats.gg/?tab=players',
    elo: p.elo ?? null,
    eloRd: rd ?? p.eloRd ?? null,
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

  private oddsCache = new Map<string, { at: number; v: Record<string, SetOdds> }>();

  /**
   * Win probability for every unfinished set with both players known, for bracket-wide odds.
   * Uses only cached data, best source first: LuckyStats' own matchup probability, then the two
   * players' LuckyStats ratings, then our local Glicko-2. Never makes a LuckyStats request.
   */
  async odds(hub: TournamentHub): Promise<Record<string, SetOdds>> {
    const st = hub.state;
    if (!st) return {};
    const hit = this.oddsCache.get(hub.key);
    if (hit && Date.now() - hit.at < 20_000) return hit.v;
    const lr = this.localRatings(hub);
    const useLucky = Boolean(this.lucky?.enabled) && hub.source.kind === 'live';
    const out: Record<string, SetOdds> = {};
    for (const s of Object.values(st.sets)) {
      if (s.state === 'COMPLETED') continue;
      const [ea, eb] = s.slots.map((x) => (x.entrantId ? st.entrants[x.entrantId] ?? null : null));
      if (!ea || !eb) continue;
      if (useLucky) {
        const m = await this.lucky!.cachedMatchup(ea.player, eb.player);
        if (m?.winProbA != null) {
          out[s.id] = { p: m.winProbA, src: 'luckystats' };
          continue;
        }
        const [la, lb] = await Promise.all([this.lucky!.cachedPlayer(ea.player.userId), this.lucky!.cachedPlayer(eb.player.userId)]);
        if (la?.elo != null && lb?.elo != null) {
          out[s.id] = { p: winProbability({ rating: la.elo, rd: la.eloRd ?? null }, { rating: lb.elo, rd: lb.eloRd ?? null }), src: 'luckystats-rating' };
          continue;
        }
      }
      if (lr?.ready) {
        const ra = lr.get(ea.player.playerId) ?? DEFAULT_RATING;
        const rb = lr.get(eb.player.playerId) ?? DEFAULT_RATING;
        out[s.id] = { p: winProbability(ra, rb), src: 'local' };
      }
    }
    if (lr && !lr.ready) this.warmRatings(hub);
    this.oddsCache.set(hub.key, { at: Date.now(), v: out });
    return out;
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
          const asOf = m.fetchedAt;
          view.lucky = {
            a: toLuckyView(m.a, m.rd?.a ?? null),
            b: toLuckyView(m.b, m.rd?.b ?? null),
            match: m.recent
              ? {
                  winProbA: m.winProbA,
                  gameWinProbA: m.gameWinProbA,
                  bestOf: m.bestOf,
                  ifAWins: m.ifAWins,
                  ifBWins: m.ifBWins,
                  glickoRank: m.glickoRank,
                  careerSets: m.careerSets,
                  streak: m.streak,
                  daysSinceLast: m.daysSinceLast,
                  totalSets: m.totalSets,
                  recent: m.recent,
                }
              : null,
          };
          const lsProv = prov('cached', 'luckystats', asOf);
          if (m.a?.elo != null) view.ratingA = { rating: m.a.elo, rd: m.rd?.a ?? m.a.eloRd ?? null, provenance: lsProv, label: 'LuckyStats rating' };
          if (m.b?.elo != null) view.ratingB = { rating: m.b.elo, rd: m.rd?.b ?? m.b.eloRd ?? null, provenance: lsProv, label: 'LuckyStats rating' };
          if (m.aWins != null && m.bWins != null) {
            // LuckyStats only counts events it has ingested. Tonight usually isn't yet; never double-count.
            const includes = m.recent?.some((r) => r.event === st.tournament.name) || (await this.lucky.hasEvent(st.event.id));
            const merged = mergeH2H({ aWins: m.aWins, bWins: m.bWins }, { aWins: tA, bWins: tB }, includes);
            const last = m.recent?.[0];
            view.h2h = {
              ...merged,
              lastMeeting: last ? { date: last.date, event: [last.event, last.round].filter(Boolean).join(' · ') || null, score: last.score, winner: last.winner } : null,
              provenance: lsProv,
              basis: 'luckystats',
            };
          }
          if (m.winProbA != null) {
            view.winProbA = { value: m.winProbA, provenance: lsProv, label: m.bestOf ? `LuckyStats · Bo${m.bestOf} set` : 'LuckyStats' };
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
