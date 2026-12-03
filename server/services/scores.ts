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
  color: string | null; // "#bd1c36"
}

/** Live football state from the scoreboard (null for other sports or when not live). */
export interface FootballSituation {
  possession: string | null; // team abbr
  downDistance: string | null; // "3rd & 4 at KC 35"
  ballOn: number | null; // 0-100, yards from the possessing team's own goal line
  toGo: number | null;
  redZone: boolean;
  lastPlay: string | null;
}

export interface ScoreGame {
  id: string;
  state: 'pre' | 'in' | 'post';
  detail: string; // "Q3 4:12", "Final", "7:30 PM EST"
  startTime: string | null;
  home: ScoreTeam;
  away: ScoreTeam;
  broadcast: string | null;
  situation: FootballSituation | null;
}

export interface GamePlay {
  period: number | null;
  clock: string | null;
  text: string;
  team: string | null; // abbr
  scoring: boolean;
}
export interface GameShot {
  x: number; // 0-50 ft across the court
  y: number; // 0-47 ft from the baseline
  made: boolean;
  team: string; // abbr
  three: boolean;
}
/** Condensed ESPN game summary for the gamecast view. */
export interface GameCast {
  id: string;
  league: LeagueId;
  sport: 'football' | 'basketball' | 'hockey' | 'baseball' | 'soccer';
  winProb: number[]; // home win %, 0-1, downsampled over the game
  leaders: { team: string; items: { label: string; name: string; value: string }[] }[];
  plays: GamePlay[]; // most recent first
  scoring: GamePlay[]; // football scoring summary, most recent first
  shots: GameShot[]; // basketball only
  fetchedAt: number;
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

  private casts = new Map<string, { at: number; ttl: number; v: GameCast }>();

  /** Gamecast data for one game: win probability, leaders, recent plays, shot chart. */
  async game(league: LeagueId, id: string): Promise<GameCast> {
    const key = `${league}:${id}`;
    const hit = this.casts.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.v;
    const { path } = LEAGUES[league];
    const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}/summary?event=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(9000) });
    if (!res.ok) {
      if (hit) return hit.v;
      throw new Error(`ESPN ${res.status}`);
    }
    const v = parseGameCast(league, id, (await res.json()) as Any);
    const live = (await this.board(league)).games.find((g) => g.id === id)?.state === 'in';
    if (this.casts.size > 200) this.casts.delete(this.casts.keys().next().value!);
    this.casts.set(key, { at: Date.now(), ttl: live ? 15_000 : 600_000, v });
    return v;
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
            color: c.team?.color ? `#${c.team.color}` : null,
          };
        };
        const state = (e.status?.type?.state ?? 'pre') as ScoreGame['state'];
        return {
          id: String(e.id),
          state,
          detail: e.status?.type?.shortDetail ?? '',
          startTime: e.date ?? null,
          home: team('home'),
          away: team('away'),
          broadcast: comp.broadcasts?.[0]?.names?.[0] ?? null,
          situation: state === 'in' && path.startsWith('football') ? footballSituation(comp) : null,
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

/** "KC 35" + possessing team -> yards from the possessing team's own goal line. */
export function ballOn(possessionText: string | undefined, possAbbr: string | null): number | null {
  if (!possessionText) return null;
  const m = possessionText.trim().match(/^([A-Za-z]+)?\s*(\d{1,2})$/);
  if (!m) return null;
  const yd = Number(m[2]);
  if (!m[1] || yd === 50) return yd;
  return possAbbr && m[1].toUpperCase() === possAbbr.toUpperCase() ? yd : 100 - yd;
}

function footballSituation(comp: Any): FootballSituation | null {
  const sit = comp.situation;
  if (!sit) return null;
  const poss = (comp.competitors ?? []).find((x: Any) => x.team?.id === sit.possession)?.team?.abbreviation ?? null;
  return {
    possession: poss,
    downDistance: sit.downDistanceText ?? sit.shortDownDistanceText ?? null,
    ballOn: ballOn(sit.possessionText, poss),
    toGo: typeof sit.distance === 'number' && sit.distance > 0 ? sit.distance : null,
    redZone: Boolean(sit.isRedZone),
    lastPlay: sit.lastPlay?.text ?? null,
  };
}

const SPORT: Record<string, GameCast['sport']> = { football: 'football', basketball: 'basketball', hockey: 'hockey', baseball: 'baseball', soccer: 'soccer' };

/** Keep at most n points, evenly spaced, always including the last one. */
export function downsample<T>(xs: T[], n: number): T[] {
  if (xs.length <= n) return xs;
  const out: T[] = [];
  for (let i = 0; i < n - 1; i++) out.push(xs[Math.floor((i * (xs.length - 1)) / (n - 1))]);
  out.push(xs[xs.length - 1]);
  return out;
}

export function parseGameCast(league: LeagueId, id: string, j: Any): GameCast {
  const sport = SPORT[LEAGUES[league].path.split('/')[0]] ?? 'football';
  const comps: Any[] = j.header?.competitions?.[0]?.competitors ?? [];
  const abbrById = new Map<string, string>(comps.map((c) => [String(c.team?.id), c.team?.abbreviation ?? '?']));
  const toPlay = (p: Any): GamePlay => ({
    period: p.period?.number ?? null,
    clock: p.clock?.displayValue ?? null,
    text: p.text ?? p.type?.text ?? '',
    team: p.team?.id ? abbrById.get(String(p.team.id)) ?? null : null,
    scoring: Boolean(p.scoringPlay),
  });

  const winProb = downsample<number>(
    (j.winprobability ?? []).map((w: Any): unknown => w.homeWinPercentage).filter((x: unknown): x is number => typeof x === 'number'),
    120,
  );

  const leaders = (j.leaders ?? []).map((l: Any) => ({
    team: l.team?.abbreviation ?? '?',
    items: (l.leaders ?? [])
      .filter((c: Any) => c.leaders?.length)
      .slice(0, 3)
      .map((c: Any) => ({
        label: c.displayName ?? c.name ?? '',
        name: c.leaders[0].athlete?.shortName ?? c.leaders[0].athlete?.displayName ?? '',
        value: c.leaders[0].displayValue ?? '',
      })),
  }));

  // Recent plays: basketball/hockey/soccer have `plays`; football has drives.
  let raw: Any[] = j.plays ?? [];
  if (!raw.length && j.drives) {
    const drives: Any[] = [...(j.drives.previous ?? []), ...(j.drives.current ? [j.drives.current] : [])];
    raw = drives.flatMap((d) => (d.plays ?? []).map((p: Any) => ({ ...p, team: p.team ?? d.team })));
  }
  const plays = raw
    .filter((p) => p.text && !/^(end of|start of|game end|end game)/i.test(p.text))
    .slice(-8)
    .reverse()
    .map(toPlay);
  const scoring = (j.scoringPlays ?? []).slice(-4).reverse().map((p: Any) => ({ ...toPlay(p), scoring: true }));

  const shots: GameShot[] =
    sport === 'basketball'
      ? (j.plays ?? [])
          .filter(
            (p: Any) =>
              p.shootingPlay && p.coordinate && p.coordinate.x >= 0 && p.coordinate.x <= 50 && p.coordinate.y >= -5 && p.coordinate.y <= 47 && !/free throw/i.test(p.type?.text ?? p.text ?? ''),
          )
          .map((p: Any) => ({
            x: p.coordinate.x,
            y: p.coordinate.y,
            made: Boolean(p.scoringPlay),
            team: abbrById.get(String(p.team?.id)) ?? '?',
            three: p.scoreValue === 3 || /three point/i.test(p.text ?? ''),
          }))
      : [];

  return { id, league, sport, winProb, leaders, plays, scoring, shots, fetchedAt: Date.now() };
}
