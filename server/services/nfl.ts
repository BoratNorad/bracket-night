// NFL mini-ticker from ESPN's public (undocumented) scoreboard JSON. Optional and
// best-effort: cached 15 s while a game is live, 5 min otherwise; any failure → null.
import { log } from '../lib/log.js';

export interface NflTeam {
  abbr: string;
  name: string;
  score: number | null;
  logo: string | null;
}

export interface NflGame {
  id: string;
  state: 'pre' | 'in' | 'post';
  detail: string; // e.g. "Q3 4:12", "Final", "Thu 8:15 PM"
  period: number | null;
  clock: string | null;
  home: NflTeam;
  away: NflTeam;
  possession: string | null; // team abbr
  downDistance: string | null;
  homeWinPct: number | null; // 0..1
  network: string | null;
  fetchedAt: number;
}

const SB = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const SUM = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary';

type Any = Record<string, any>; // ESPN payloads are huge and unversioned; we read defensively.

export class NflService {
  private cached: { at: number; ttl: number; v: NflGame | null } | null = null;
  lastError: string | null = null;

  async current(): Promise<NflGame | null> {
    if (this.cached && Date.now() - this.cached.at < this.cached.ttl) return this.cached.v;
    try {
      const sb = (await (await fetch(SB, { signal: AbortSignal.timeout(8000) })).json()) as Any;
      const events: Any[] = sb.events ?? [];
      const pick =
        events.find((e) => e.status?.type?.state === 'in') ??
        events.find((e) => isThursdayET(e.date) && e.status?.type?.state !== 'post') ??
        events.find((e) => isThursdayET(e.date)) ??
        events.find((e) => e.status?.type?.state === 'pre') ??
        null;
      if (!pick) {
        this.cached = { at: Date.now(), ttl: 300_000, v: null };
        return null;
      }
      const comp = pick.competitions?.[0] ?? {};
      const team = (side: 'home' | 'away'): NflTeam => {
        const c = (comp.competitors ?? []).find((x: Any) => x.homeAway === side) ?? {};
        return {
          abbr: c.team?.abbreviation ?? '?',
          name: c.team?.shortDisplayName ?? c.team?.displayName ?? '?',
          score: c.score != null && c.score !== '' ? Number(c.score) : null,
          logo: c.team?.logo ?? null,
        };
      };
      const state = (pick.status?.type?.state ?? 'pre') as NflGame['state'];
      const sit = comp.situation ?? {};
      const home = team('home');
      const away = team('away');
      const possId = sit.possession;
      const possTeam = (comp.competitors ?? []).find((x: Any) => x.team?.id === possId)?.team?.abbreviation ?? null;
      let homeWinPct: number | null = typeof sit.lastPlay?.probability?.homeWinPercentage === 'number' ? sit.lastPlay.probability.homeWinPercentage : null;
      if (state === 'in' && homeWinPct == null) {
        try {
          const sum = (await (await fetch(`${SUM}?event=${pick.id}`, { signal: AbortSignal.timeout(8000) })).json()) as Any;
          const wp: Any[] = sum.winprobability ?? [];
          if (wp.length) homeWinPct = wp[wp.length - 1].homeWinPercentage ?? null;
        } catch {
          /* optional */
        }
      }
      const v: NflGame = {
        id: String(pick.id),
        state,
        detail: pick.status?.type?.shortDetail ?? '',
        period: pick.status?.period ?? null,
        clock: pick.status?.displayClock ?? null,
        home,
        away,
        possession: state === 'in' ? possTeam : null,
        downDistance: state === 'in' ? sit.shortDownDistanceText ?? null : null,
        homeWinPct: homeWinPct == null ? null : homeWinPct > 1 ? homeWinPct / 100 : homeWinPct,
        network: comp.broadcasts?.[0]?.names?.[0] ?? null,
        fetchedAt: Date.now(),
      };
      this.cached = { at: Date.now(), ttl: state === 'in' ? 15_000 : 300_000, v };
      this.lastError = null;
      return v;
    } catch (e) {
      this.lastError = (e as Error).message;
      log.warn('nfl fetch failed', { msg: this.lastError });
      this.cached = { at: Date.now(), ttl: 60_000, v: this.cached?.v ?? null };
      return this.cached.v;
    }
  }
}

function isThursdayET(iso: string | undefined): boolean {
  if (!iso) return false;
  const wd = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'America/New_York' }).format(new Date(iso));
  return wd === 'Thu';
}
