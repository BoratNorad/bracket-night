// Tonight's games as a gamecast: one featured game (scorebug, win-probability chart, football field or
// basketball shot chart, recent plays, leaders) plus a strip of every other game tonight to switch to.
import { useMemo, useState } from 'react';
import { isTonight } from '../../../shared/tonight';
import { usePoll } from '../lib/hooks';
import { Empty, Panel } from '../components/ui';
import type { ScoreGame, ScoreTeam, Scoreboard } from './Scores';

interface GamePlay {
  period: number | null;
  clock: string | null;
  text: string;
  team: string | null;
  scoring: boolean;
}
interface GameShot {
  x: number;
  y: number;
  made: boolean;
  team: string;
  three: boolean;
}
interface GameCast {
  id: string;
  sport: 'football' | 'basketball' | 'hockey' | 'baseball' | 'soccer';
  winProb: number[];
  leaders: { team: string; items: { label: string; name: string; value: string }[] }[];
  plays: GamePlay[];
  scoring: GamePlay[];
  shots: GameShot[];
}
export type TonightGame = ScoreGame & { league: string; leagueLabel: string };

/** Readable team color on a dark background: very dark brand colors fall back to their alternate or a neutral. */
function teamColor(t: ScoreTeam, fallback: string): string {
  const c = t.color;
  if (!c || !/^#[0-9a-f]{6}$/i.test(c)) return fallback;
  const n = parseInt(c.slice(1), 16);
  const lum = 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  return lum < 40 ? fallback : c;
}

/** Most watchable first: live and close, then upcoming soonest, then finals. */
function featuredOrder(a: TonightGame, b: TonightGame): number {
  const rank = { in: 0, pre: 1, post: 2 } as const;
  if (rank[a.state] !== rank[b.state]) return rank[a.state] - rank[b.state];
  if (a.state === 'in') {
    const margin = (g: TonightGame) => Math.abs(Number(g.home.score ?? 0) - Number(g.away.score ?? 0));
    return margin(a) - margin(b);
  }
  return (a.startTime ?? '').localeCompare(b.startTime ?? '');
}

export function TonightScoresPanel() {
  const { data, error } = usePoll<{ boards: Scoreboard[] }>('/api/scores/tonight', 30_000);
  const [pick, setPick] = useState<string | null>(null);
  const games = useMemo<TonightGame[]>(() => {
    if (!data) return [];
    const now = new Date();
    return data.boards.flatMap((b) => b.games.filter((g) => isTonight(g, now)).map((g) => ({ ...g, league: b.league, leagueLabel: b.label }))).sort(featuredOrder);
  }, [data]);
  const featured = games.find((g) => `${g.league}:${g.id}` === pick) ?? games[0];
  const live = games.filter((g) => g.state === 'in').length;

  return (
    <Panel
      name="Tonight's scores"
      accent="amber"
      bare
      title={
        <span className="flex items-center gap-2">
          Tonight
          {live > 0 && (
            <span className="flex items-center gap-1 normal-case tracking-normal text-red">
              <span className="live-dot h-1.5 w-1.5 rounded-full bg-red" />
              {live} live
            </span>
          )}
        </span>
      }
    >
      {!data ? (
        <Empty>{error ? 'Scores unavailable right now.' : 'Loading…'}</Empty>
      ) : !featured ? (
        <Empty>No games tonight.</Empty>
      ) : (
        <div className="flex h-full min-h-0 flex-col">
          <div className="min-h-0 flex-1 overflow-auto">
            <Gamecast key={`${featured.league}:${featured.id}`} g={featured} />
          </div>
          <GameStrip games={games} current={featured} onPick={(g) => setPick(`${g.league}:${g.id}`)} />
        </div>
      )}
    </Panel>
  );
}

function GameStrip({ games, current, onPick }: { games: TonightGame[]; current: TonightGame; onPick: (g: TonightGame) => void }) {
  return (
    <div className="flex shrink-0 gap-1 overflow-x-auto border-t border-line bg-ink-950/60 p-1">
      {games.map((g) => {
        const on = g === current;
        const pre = g.state === 'pre';
        const time = pre && g.startTime ? new Date(g.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : g.detail;
        return (
          <button
            key={`${g.league}:${g.id}`}
            onClick={() => onPick(g)}
            title={`${g.leagueLabel}: ${g.away.name} at ${g.home.name}`}
            className={`shrink-0 rounded-lg border px-1.5 py-0.5 text-left text-[0.62rem] leading-tight ${on ? 'border-cyan/60 bg-cyan/10' : 'border-line hover:border-cyan/40'}`}
          >
            {[g.away, g.home].map((t) => (
              <div key={t.abbr} className="flex items-center gap-1">
                {t.logo ? <img src={t.logo} alt="" className="h-3 w-3 object-contain" loading="lazy" /> : <span className="h-3 w-3" />}
                <span className="w-8 truncate font-semibold text-snow">{t.abbr}</span>
                {!pre && <span className="num ml-auto text-mist">{t.score ?? ''}</span>}
              </div>
            ))}
            <div className={`truncate ${g.state === 'in' ? 'text-red' : 'text-fog'}`}>{time}</div>
          </button>
        );
      })}
    </div>
  );
}

export function Gamecast({ g }: { g: TonightGame }) {
  const live = g.state === 'in';
  const { data } = usePoll<GameCast>(`/api/scores/game?league=${g.league}&id=${g.id}`, live ? 15_000 : 120_000);
  const cast = data?.id === g.id ? data : null;
  const away = teamColor(g.away, '#22e4ff');
  const home = teamColor(g.home, '#ff2fb4');
  return (
    <div className="space-y-2 p-2">
      <Scorebug g={g} away={away} home={home} />
      {g.situation && <FootballField g={g} away={away} home={home} />}
      {cast && cast.shots.length > 0 && <ShotChart cast={cast} g={g} away={away} home={home} />}
      {cast && cast.winProb.length > 1 && <WinProbChart wp={cast.winProb} g={g} away={away} home={home} />}
      {cast && (cast.plays.length > 0 || cast.scoring.length > 0) && <Plays plays={cast.sport === 'football' && !live ? cast.scoring : cast.plays} title={cast.sport === 'football' ? 'Scoring' : 'Final plays'} g={g} away={away} home={home} />}
      {cast && cast.leaders.length > 0 && <Leaders cast={cast} g={g} away={away} home={home} />}
    </div>
  );
}

function Scorebug({ g, away, home }: { g: TonightGame; away: string; home: string }) {
  const pre = g.state === 'pre';
  const when = pre && g.startTime ? new Date(g.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : g.detail;
  const side = (t: ScoreTeam, color: string, right: boolean) => (
    <div className={`flex min-w-0 flex-1 items-center gap-2 ${right ? 'flex-row-reverse text-right' : ''}`}>
      {t.logo && <img src={t.logo} alt="" className="h-10 w-10 shrink-0 object-contain drop-shadow" />}
      <div className="min-w-0">
        <div className="truncate font-display text-sm font-semibold text-snow">{t.name}</div>
        <div className="num text-[0.62rem] text-fog">{t.record ?? ''}</div>
      </div>
      {!pre && (
        <div className={`num ${right ? 'mr-auto' : 'ml-auto'} text-3xl font-bold ${g.state === 'post' && !t.winner ? 'text-fog' : 'text-snow'}`} style={{ textShadow: `0 0 18px ${color}66` }}>
          {t.score ?? '0'}
        </div>
      )}
    </div>
  );
  return (
    <div
      className="flex items-center gap-2 rounded-xl border border-line px-2.5 py-2"
      style={{ background: `linear-gradient(90deg, ${away}33 0%, transparent 38%, transparent 62%, ${home}33 100%)` }}
    >
      {side(g.away, away, false)}
      <div className="shrink-0 px-1 text-center">
        <div className="panel-title text-[0.55rem] text-amber">{g.leagueLabel}</div>
        <div className={`num text-[0.72rem] font-semibold ${g.state === 'in' ? 'text-red' : 'text-mist'}`}>{when}</div>
        {g.broadcast && <div className="text-[0.58rem] text-fog">{g.broadcast}</div>}
      </div>
      {side(g.home, home, true)}
    </div>
  );
}

/** Field with the possessing team driving left → right: ball spot, line to gain, red zone. */
function FootballField({ g, away, home }: { g: TonightGame; away: string; home: string }) {
  const s = g.situation!;
  const possColor = s.possession === g.home.abbr ? home : away;
  const defColor = s.possession === g.home.abbr ? away : home;
  const X = (yd: number) => 10 + yd; // 0–100 yards → 10–110 (endzones 0–10 and 110–120)
  const ball = s.ballOn != null ? X(s.ballOn) : null;
  const gain = s.ballOn != null && s.toGo != null ? X(Math.min(100, s.ballOn + s.toGo)) : null;
  return (
    <div className="rounded-xl border border-line p-2">
      <div className="mb-1 flex items-center gap-2 text-[0.7rem]">
        <span className="chip text-ink-950" style={{ background: possColor }}>
          🏈 {s.possession ?? '—'}
        </span>
        <span className="font-semibold text-snow">{s.downDistance ?? ''}</span>
        {s.redZone && <span className="chip bg-red/20 text-red">Red zone</span>}
      </div>
      <svg viewBox="0 0 120 30" className="w-full" role="img" aria-label={`Ball on ${s.downDistance ?? ''}`}>
        <rect x="0" y="0" width="120" height="30" rx="2" fill="#0d3b1f" />
        <rect x="0" y="0" width="10" height="30" fill={possColor} opacity="0.55" />
        <rect x="110" y="0" width="10" height="30" fill={defColor} opacity="0.55" />
        {s.redZone && <rect x="90" y="0" width="20" height="30" fill="#ff4d5e" opacity="0.14" />}
        {Array.from({ length: 9 }, (_, i) => (
          <g key={i}>
            <line x1={20 + i * 10} x2={20 + i * 10} y1="0" y2="30" stroke="#ffffff" strokeOpacity="0.25" strokeWidth="0.3" />
            <text x={20 + i * 10} y="28" fontSize="3" fill="#ffffff" fillOpacity="0.4" textAnchor="middle">
              {i < 4 ? (i + 1) * 10 : i === 4 ? 50 : (9 - i) * 10}
            </text>
          </g>
        ))}
        {gain != null && <line x1={gain} x2={gain} y1="1" y2="29" stroke="#ffd60a" strokeWidth="0.8" />}
        {ball != null && (
          <>
            <line x1={ball} x2={ball} y1="1" y2="29" stroke="#22e4ff" strokeWidth="0.8" />
            <ellipse cx={ball} cy="15" rx="2.4" ry="1.5" fill="#8b4513" stroke="#fff" strokeWidth="0.4" />
          </>
        )}
      </svg>
      {s.lastPlay && <div className="mt-1 line-clamp-2 text-[0.7rem] text-mist">{s.lastPlay}</div>}
    </div>
  );
}

/** ESPN shot y is feet from the rim; the rim sits 5.25 ft off the baseline. */
const shotY = (y: number) => Math.max(0.5, Math.min(41.5, y + 5.25));

/** Half-court shot chart: both teams, made shots filled, misses hollow. */
function ShotChart({ cast, g, away, home }: { cast: GameCast; g: TonightGame; away: string; home: string }) {
  const color = (abbr: string) => (abbr === g.home.abbr ? home : away);
  const pct = (abbr: string) => {
    const s = cast.shots.filter((x) => x.team === abbr);
    return s.length ? `${s.filter((x) => x.made).length}/${s.length}` : '–';
  };
  return (
    <div className="rounded-xl border border-line p-2">
      <div className="mb-1 flex items-center justify-between text-[0.65rem] text-fog">
        <span className="panel-title text-[0.55rem]">Shot chart</span>
        <span className="num flex gap-2">
          <span style={{ color: away }}>
            {g.away.abbr} {pct(g.away.abbr)}
          </span>
          <span style={{ color: home }}>
            {g.home.abbr} {pct(g.home.abbr)}
          </span>
        </span>
      </div>
      <svg viewBox="0 0 50 42" className="mx-auto w-full max-w-sm" role="img" aria-label="Shot chart">
        <rect x="0" y="0" width="50" height="42" fill="#1a1410" rx="1" />
        <g fill="none" stroke="#ffffff" strokeOpacity="0.3" strokeWidth="0.25">
          <rect x="17" y="0" width="16" height="19" />
          <circle cx="25" cy="19" r="6" />
          <path d="M3 0 V14 A23.75 23.75 0 1 0 47 14 V0" />
          <circle cx="25" cy="5.25" r="0.75" stroke="#ff8a00" strokeOpacity="0.9" />
          <line x1="22" x2="28" y1="4" y2="4" />
        </g>
        {cast.shots.map((s, i) =>
          s.made ? (
            <circle key={i} cx={s.x} cy={shotY(s.y)} r="0.75" fill={color(s.team)} fillOpacity="0.9" />
          ) : (
            <circle key={i} cx={s.x} cy={shotY(s.y)} r="0.65" fill="none" stroke={color(s.team)} strokeOpacity="0.55" strokeWidth="0.25" />
          ),
        )}
      </svg>
    </div>
  );
}

function WinProbChart({ wp, g, away, home }: { wp: number[]; g: TonightGame; away: string; home: string }) {
  const W = 200;
  const H = 54;
  const pts = wp.map((p, i) => [(i / (wp.length - 1)) * W, (1 - p) * H] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${W},${H / 2} L0,${H / 2} Z`;
  const last = wp[wp.length - 1];
  return (
    <div className="rounded-xl border border-line p-2">
      <div className="mb-1 flex items-center justify-between text-[0.65rem]">
        <span className="panel-title text-[0.55rem] text-fog">Win probability</span>
        <span className="num flex gap-2">
          <span style={{ color: away }}>
            {g.away.abbr} {Math.round((1 - last) * 100)}%
          </span>
          <span style={{ color: home }}>
            {g.home.abbr} {Math.round(last * 100)}%
          </span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-14 w-full" role="img" aria-label="Win probability over the game">
        <defs>
          <clipPath id={`wp-top-${g.id}`}>
            <rect x="0" y="0" width={W} height={H / 2} />
          </clipPath>
          <clipPath id={`wp-bot-${g.id}`}>
            <rect x="0" y={H / 2} width={W} height={H / 2} />
          </clipPath>
        </defs>
        <path d={area} fill={home} fillOpacity="0.3" clipPath={`url(#wp-top-${g.id})`} />
        <path d={area} fill={away} fillOpacity="0.3" clipPath={`url(#wp-bot-${g.id})`} />
        <line x1="0" x2={W} y1={H / 2} y2={H / 2} stroke="#ffffff" strokeOpacity="0.2" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
        <path d={line} fill="none" stroke="#eef3ff" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[0.55rem] text-fog">
        <span style={{ color: home }}>▲ {g.home.abbr}</span>
        <span style={{ color: away }}>▼ {g.away.abbr}</span>
      </div>
    </div>
  );
}

function Plays({ plays, g, away, home, title }: { plays: GamePlay[]; g: TonightGame; away: string; home: string; title: string }) {
  if (!plays.length) return null;
  return (
    <div className="rounded-xl border border-line">
      <div className="panel-title border-b border-line px-2 py-1 text-[0.55rem] text-fog">{g.state === 'in' ? 'Latest plays' : title}</div>
      {plays.slice(0, 4).map((p, i) => (
        <div key={i} className="flex gap-2 border-b border-line/50 px-2 py-1 text-[0.7rem] last:border-0">
          <span className="num w-12 shrink-0 text-fog">
            {p.period ? `${g.league.startsWith('nhl') ? 'P' : 'Q'}${p.period}` : ''} {p.clock ?? ''}
          </span>
          <span
            className="mt-1 h-2 w-2 shrink-0 rounded-full"
            style={{ background: p.team === g.home.abbr ? home : p.team === g.away.abbr ? away : 'transparent' }}
          />
          <span className={`min-w-0 flex-1 ${p.scoring ? 'font-semibold text-snow' : 'text-mist'}`}>{p.text}</span>
        </div>
      ))}
    </div>
  );
}

function Leaders({ cast, g, away, home }: { cast: GameCast; g: TonightGame; away: string; home: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {cast.leaders.slice(0, 2).map((l) => (
        <div key={l.team} className="rounded-xl border border-line p-1.5">
          <div className="panel-title mb-0.5 text-[0.55rem]" style={{ color: l.team === g.home.abbr ? home : away }}>
            {l.team} leaders
          </div>
          {l.items.map((it) => (
            <div key={it.label} className="truncate text-[0.66rem] leading-snug" title={`${it.label}: ${it.name} ${it.value}`}>
              <span className="text-snow">{it.name}</span> <span className="text-fog">{it.value}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
