import { useEffect } from 'react';
import { create } from 'zustand';
import { SCORE_LEAGUES } from '../lib/layout';
import { usePoll } from '../lib/hooks';
import { useStore } from '../lib/store';
import { Empty, Panel } from '../components/ui';

export interface ScoreTeam {
  abbr: string;
  name: string;
  score: string | null;
  logo: string | null;
  winner: boolean;
  record: string | null;
  color?: string | null;
}
export interface FootballSituation {
  possession: string | null;
  downDistance: string | null;
  ballOn: number | null;
  toGo: number | null;
  redZone: boolean;
  lastPlay: string | null;
}
export interface ScoreGame {
  id: string;
  state: 'pre' | 'in' | 'post';
  detail: string;
  startTime: string | null;
  home: ScoreTeam;
  away: ScoreTeam;
  broadcast: string | null;
  situation?: FootballSituation | null;
}
export interface Scoreboard {
  league: string;
  label: string;
  games: ScoreGame[];
  fetchedAt: number;
}

/** Latest scoreboard per league, shared with the ticker so it doesn't poll twice. */
export const useScoreboards = create<{ byLeague: Record<string, Scoreboard> }>(() => ({ byLeague: {} }));

export function ScoresPanel({ panelId, league }: { panelId: string; league: string }) {
  const replacePanel = useStore((s) => s.replacePanel);
  const { data, error } = usePoll<Scoreboard>(`/api/scores?league=${encodeURIComponent(league)}`, 30_000);
  useEffect(() => {
    if (data) useScoreboards.setState((s) => ({ byLeague: { ...s.byLeague, [league]: data } }));
  }, [data, league]);
  const label = SCORE_LEAGUES.find((l) => l.id === league)?.label ?? league.toUpperCase();
  const live = data?.games.filter((g) => g.state === 'in').length ?? 0;
  return (
    <Panel
      name={`Scores ${league}`}
      accent="amber"
      title={
        <span className="flex items-center gap-2">
          {label}
          {live > 0 && (
            <span className="flex items-center gap-1 normal-case tracking-normal text-red">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-red" />
              {live} live
            </span>
          )}
        </span>
      }
      right={
        <select
          aria-label="League"
          value={league}
          onChange={(e) => replacePanel(panelId, `scores:${e.target.value}`)}
          className="h-6 rounded-md border border-line bg-ink-800 px-1 text-[0.7rem] text-mist"
        >
          {SCORE_LEAGUES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      }
    >
      {!data ? (
        <Empty>{error ? 'Scores unavailable right now.' : 'Loading…'}</Empty>
      ) : data.games.length === 0 ? (
        <Empty>No {label} games today.</Empty>
      ) : (
        <div className="divide-y divide-line/60">
          {data.games.map((g) => (
            <GameRow key={g.id} g={g} />
          ))}
        </div>
      )}
    </Panel>
  );
}

export function GameRow({ g }: { g: ScoreGame }) {
  const live = g.state === 'in';
  const pre = g.state === 'pre';
  const when = pre && g.startTime ? new Date(g.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : g.detail;
  return (
    <div className={`flex items-center gap-3 px-3 py-1.5 ${live ? 'bg-red/5' : ''}`}>
      <div className="min-w-0 flex-1 space-y-0.5">
        {[g.away, g.home].map((t, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            {t.logo ? <img src={t.logo} alt="" className="h-4 w-4 shrink-0 object-contain" loading="lazy" /> : <span className="h-4 w-4" />}
            <span className={`truncate ${g.state === 'post' && !t.winner ? 'text-fog' : 'text-snow'} ${t.winner ? 'font-semibold' : ''}`}>{t.name}</span>
            {pre && t.record && <span className="num text-[0.62rem] text-fog">{t.record}</span>}
            <span className={`num ml-auto ${g.state === 'post' && !t.winner ? 'text-fog' : 'text-snow'} font-bold`}>{pre ? '' : t.score ?? ''}</span>
          </div>
        ))}
      </div>
      <div className="w-20 shrink-0 text-right text-[0.68rem] leading-tight">
        <div className={live ? 'font-semibold text-red' : 'text-fog'}>{when}</div>
        {g.broadcast && <div className="truncate text-fog/70">{g.broadcast}</div>}
      </div>
    </div>
  );
}
