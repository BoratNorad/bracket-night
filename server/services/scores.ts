// Multi-league scoreboards from ESPN's public (undocumented) site API. Best effort, server-side only,
// cached 30 s while any game is live and 5 min otherwise. Unknown leagues are rejected (allowlist).
import { log } from '../lib/log.js';

export const LEAGUES = {
  nfl: { path: 'football/nfl', label: 'NFL' },
  ncaaf: { path: 'football/college-football', label: 'College Football' },
  nba: { path: 'basketball/nba', label: 'NBA' },
  wnba: { path: 'basketball/wnba', label: 'WNBA' },
  ncaam: { path: 'basketball/mens-college-basketball', label: "Men's College Hoops" },
  nhl: { path: 'hockey/nhl', label: 'NHL' },
  mlb: { path: 'baseball/mlb', label: 'MLB' },
  mls: { path: 'soccer/usa.1', label: 'MLS' },
  epl: { path: 'soccer/eng.1', label: 'Premier League' },
  ucl: { path: 'soccer/uefa.champions', label: 'Champions League' },
} as const;
export type LeagueId = keyof typeof LEAGUES;
export const isLeague = (s: string): s is LeagueId => Object.prototype.hasOwnProperty.call(LEAGUES, s);

export interface ScoreTeam {
  abbr: string;
  name: string;
  score: string | null;
  logo: string | null;
  winner: boolean;
  record: string | null;
}

export interface ScoreGame {
  id: string;
  state: 'pre' | 'in' | 'post';
  detail: string; // "Q3 4:12", "Final", "7:30 PM EST"
  startTime: string | null;
  home: ScoreTeam;
  away: ScoreTeam;
  broadcast: string | null;
}

export interface Scoreboard {
  league: LeagueId;
  label: string;
  games: ScoreGame[];
  fetchedAt: number;
}

type Any = Record<string, any>; // ESPN payloads are large and unversioned; read defensively.

export class ScoresService {
  private cache = new Map<LeagueId, { at: number; ttl: number; v: Scoreboard }>();
  private inflight = new Map<LeagueId, Promise<Scoreboard>>();
  lastError: string | null = null;

  async board(league: LeagueId): Promise<Scoreboard> {
    const hit = this.cache.get(league);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.v;
    const running = this.inflight.get(league);
    if (running) return running;
    const p = this.fetchBoard(league, hit?.v).finally(() => this.inflight.delete(league));
    this.inflight.set(league, p);
    return p;
  }

  /** Every league's board at once, for the "tonight" view (each is cached on its own). */
  async all(): Promise<Scoreboard[]> {
    return Promise.all((Object.keys(LEAGUES) as LeagueId[]).map((l) => this.board(l)));
  }

  private async fetchBoard(league: LeagueId, stale: Scoreboard | undefined): Promise<Scoreboard> {
    const { path, label } = LEAGUES[league];
    try {
      const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`ESPN ${res.status}`);
      const j = (await res.json()) as Any;
      const games: ScoreGame[] = (j.events ?? []).map((e: Any) => {
        const comp = e.competitions?.[0] ?? {};
        const team = (side: 'home' | 'away'): ScoreTeam => {
          const c = (comp.competitors ?? []).find((x: Any) => x.homeAway === side) ?? {};
          return {
            abbr: c.team?.abbreviation ?? '?',
            name: c.team?.shortDisplayName ?? c.team?.displayName ?? '?',
            score: c.score != null && c.score !== '' ? String(c.score) : null,
            logo: c.team?.logo ?? null,
            winner: Boolean(c.winner),
            record: c.records?.[0]?.summary ?? null,
          };
        };
        return {
          id: String(e.id),
          state: (e.status?.type?.state ?? 'pre') as ScoreGame['state'],
          detail: e.status?.type?.shortDetail ?? '',
          startTime: e.date ?? null,
          home: team('home'),
          away: team('away'),
          broadcast: comp.broadcasts?.[0]?.names?.[0] ?? null,
        };
      });
      const order = { in: 0, pre: 1, post: 2 } as const;
      games.sort((a, b) => order[a.state] - order[b.state] || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
      const v: Scoreboard = { league, label, games, fetchedAt: Date.now() };
      this.cache.set(league, { at: Date.now(), ttl: games.some((g) => g.state === 'in') ? 30_000 : 300_000, v });
      this.lastError = null;
      return v;
    } catch (e) {
      this.lastError = `${label}: ${(e as Error).message}`;
      log.warn('scores fetch failed', { league, msg: (e as Error).message });
      const v = stale ?? { league, label, games: [], fetchedAt: 0 };
      this.cache.set(league, { at: Date.now(), ttl: 60_000, v });
      return v;
    }
  }
}
