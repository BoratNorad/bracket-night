import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { EntrantView, LuckyMatchupView, LuckyPlayerView, MatchupView, RatingView, SetView } from '../../../shared/model';
import { useStore } from '../lib/store';
import { formatAmerican, oddsTitle } from '../../../shared/odds';
import { CharIcon, Prov, StateChip, Tag } from './ui';

export function MatchupCard() {
  const setId = useStore((s) => s.matchupSet);
  const close = useStore((s) => s.openMatchup);
  // The pop-up opens from the bracket (and elsewhere): show odds if either odds toggle is on.
  const oddsOn = useStore((s) => s.settings.oddsBracket || s.settings.oddsMatch);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);
  return (
    <AnimatePresence>
      {setId && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-ink-950/70 p-0 backdrop-blur-sm sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => close(null)}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Matchup"
            className="glass max-h-[92vh] w-full max-w-3xl overflow-auto rounded-t-2xl sm:rounded-2xl"
            initial={{ y: 30, scale: 0.98 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: 20, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            onClick={(e) => e.stopPropagation()}
          >
            <MatchupDetails setId={setId} onClose={() => close(null)} showOdds={oddsOn} />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Matchup details for one set. Used by the modal card and by the Stream Match panel. */
export function MatchupDetails({
  setId,
  onClose,
  auto = false,
  narrow = false,
  showOdds = false,
}: {
  setId: string;
  onClose?: () => void;
  auto?: boolean;
  narrow?: boolean;
  showOdds?: boolean;
}) {
  const snap = useStore((s) => s.snap);
  const slug = useStore((s) => s.slug);
  const pr = useStore((s) => s.prByEntrant);
  const set = snap?.sets[setId];
  const [data, setData] = useState<MatchupView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const done = set?.state === 'COMPLETED';

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(`/api/matchup?t=${encodeURIComponent(slug)}&set=${encodeURIComponent(setId)}${auto ? '&auto=1' : ''}`)
        .then(async (r) => {
          const j = await r.json();
          if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
          if (alive) {
            setData(j);
            setErr(null);
          }
        })
        .catch((e: Error) => alive && setErr(e.message))
        .finally(() => alive && setLoading(false));
    setLoading(true);
    load();
    const id = done ? null : setInterval(load, 30_000);
    return () => {
      alive = false;
      if (id) clearInterval(id);
    };
  }, [setId, slug, done, auto]);

  if (!snap || !set) return <div className="p-6 text-fog">Set not found.</div>;
  const [a, b] = set.slots.map((x) => (x.entrantId ? snap.entrants[x.entrantId] : null));
  const wp = data?.winProbA;
  const hasLucky = Boolean(data?.lucky?.a || data?.lucky?.b);

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line px-4 py-2">
        <StateChip state={set.state} stream={set.streamName} />
        <span className="panel-title text-xs text-mist">{set.fullRoundText}</span>
        <span className="num text-[0.7rem] text-fog">
          {set.identifier}
          {set.station != null ? ` · Setup ${set.station}` : ''}
        </span>
        {set.upset && <span className="chip bg-magenta/20 text-magenta">Upset factor {set.upset.factor}</span>}
        {onClose && (
          <button onClick={onClose} className="ml-auto rounded-md border border-line px-2 py-0.5 text-sm text-mist hover:border-cyan" aria-label="Close">
            ✕
          </button>
        )}
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-4">
        <PlayerSide e={a} set={set} side="a" pr={a ? pr[a.id] : undefined} rating={data?.ratingA ?? null} />
        <div className="text-center">
          {set.state === 'COMPLETED' || set.slots.some((x) => x.score != null) ? (
            <div className="num text-4xl font-bold">
              <span className={set.winnerId === a?.id ? 'text-lime' : 'text-mist'}>{fmtScore(set.slots[0]?.score)}</span>
              <span className="px-2 text-fog">–</span>
              <span className={set.winnerId === b?.id ? 'text-lime' : 'text-mist'}>{fmtScore(set.slots[1]?.score)}</span>
            </div>
          ) : (
            <div className="font-display text-2xl text-fog">VS</div>
          )}
        </div>
        <PlayerSide e={b} set={set} side="b" pr={b ? pr[b.id] : undefined} rating={data?.ratingB ?? null} />
      </div>

      {wp && a && b && (
        <div className="px-4 pb-3">
          <div className="mb-1 flex items-center justify-between text-[0.7rem] text-fog">
            <span className="num text-cyan">{Math.round(wp.value * 100)}%</span>
            <span className="flex items-center gap-1.5">
              Win probability <Prov p={wp.provenance} />
            </span>
            <span className="num text-magenta">{Math.round((1 - wp.value) * 100)}%</span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-ink-700">
            <motion.div className="bg-cyan" initial={{ width: '50%' }} animate={{ width: `${wp.value * 100}%` }} />
            <div className="flex-1 bg-magenta" />
          </div>
          {showOdds && set.state !== 'COMPLETED' && <OddsRow p={wp.value} a={a} b={b} label={wp.label} />}
        </div>
      )}

      <div className={`grid gap-3 px-4 pb-4 ${narrow ? 'grid-cols-1' : 'sm:grid-cols-2'}`}>
        <Box title="Head-to-head" right={<Prov p={data?.h2h?.provenance} />}>
          {data?.h2h ? (
            <div>
              <div className="num text-3xl font-bold">
                <span className="text-cyan">{data.h2h.aWins}</span>
                <span className="px-2 text-fog">–</span>
                <span className="text-magenta">{data.h2h.bWins}</span>
              </div>
              {data.h2h.tonightA + data.h2h.tonightB > 0 && (
                <div className="text-xs text-fog">
                  incl. {data.h2h.tonightA}–{data.h2h.tonightB} tonight
                </div>
              )}
              {data.h2h.lastMeeting ? (
                <div className="mt-1 text-xs text-mist">
                  Last: <span className="font-semibold">{data.h2h.lastMeeting.winner === 'a' ? a?.player.gamerTag : b?.player.gamerTag}</span> won{' '}
                  {data.h2h.lastMeeting.score ?? ''}
                  {data.h2h.lastMeeting.event ? ` · ${data.h2h.lastMeeting.event}` : ''}
                  {data.h2h.lastMeeting.date ? ` · ${new Date(data.h2h.lastMeeting.date).toLocaleDateString()}` : ''}
                </div>
              ) : (
                <div className="mt-1 text-xs text-fog">First meeting on record.</div>
              )}
              <div className="mt-1 text-[0.65rem] text-fog">Basis: {data.h2h.basis === 'luckystats' ? 'LuckyStats history + tonight' : 'start.gg set history (offline, no DQs)'}</div>
            </div>
          ) : (
            <p className="text-xs text-fog">{loading ? 'Loading…' : a && b ? 'No head-to-head data.' : 'Waiting for both players.'}</p>
          )}
        </Box>

        <Box title="Tonight's path">
          <div className="grid grid-cols-2 gap-2 text-xs">
            {[
              { e: a, ids: data?.pathA ?? [] },
              { e: b, ids: data?.pathB ?? [] },
            ].map(({ e, ids }, i) => (
              <div key={i}>
                <div className="mb-1 font-semibold text-mist">{e?.player.gamerTag ?? 'TBD'}</div>
                {ids.filter((id) => id !== set.id).map((id) => (
                  <PathRow key={id} s={snap.sets[id]} me={e?.id ?? ''} entrants={snap.entrants} />
                ))}
                {!ids.filter((id) => id !== set.id).length && <div className="text-fog">—</div>}
              </div>
            ))}
          </div>
        </Box>

        {set.games.length > 0 && (
          <Box title="Games" className="sm:col-span-2">
            <div className="flex flex-wrap gap-2">
              {set.games.map((g) => {
                const sa = g.selections.find((x) => x.entrantId === a?.id)?.characterId;
                const sb = g.selections.find((x) => x.entrantId === b?.id)?.characterId;
                return (
                  <div key={g.order} className="flex items-center gap-1.5 rounded-lg border border-line bg-ink-800/60 px-2 py-1 text-xs">
                    <span className="num text-fog">G{g.order}</span>
                    {sa != null && <CharIcon id={sa} size={18} className={g.winnerId === a?.id ? '' : 'opacity-40'} />}
                    {sb != null && <CharIcon id={sb} size={18} className={g.winnerId === b?.id ? '' : 'opacity-40'} />}
                    <span className="text-mist">{g.stage ?? ''}</span>
                    <span className={g.winnerId === a?.id ? 'text-cyan' : 'text-magenta'}>{g.winnerId ? (g.winnerId === a?.id ? a?.player.gamerTag : b?.player.gamerTag) : ''}</span>
                  </div>
                );
              })}
            </div>
            <div className="mt-1 text-[0.65rem] text-fog">Reported to start.gg</div>
          </Box>
        )}

        {hasLucky && (
          <Box
            title="LuckyStats"
            className="sm:col-span-2"
            right={
              <a href="https://luckystats.gg" target="_blank" rel="noreferrer" className="text-[0.65rem] text-cyan hover:underline">
                Data: LuckyStats.gg
              </a>
            }
          >
            {data!.lucky!.match && <LuckyMatchStrip m={data!.lucky!.match} a={a} b={b} />}
            <div className="grid grid-cols-2 gap-4">
              <LuckyBlock p={data!.lucky!.a} m={data!.lucky!.match} side="a" />
              <LuckyBlock p={data!.lucky!.b} m={data!.lucky!.match} side="b" />
            </div>
          </Box>
        )}

        {data?.lucky?.match && data.lucky.match.recent.length > 0 && (
          <Box
            title={`Head-to-head history${data.lucky.match.totalSets ? ` · ${data.lucky.match.totalSets} sets` : ''}`}
            className="sm:col-span-2"
            right={<span className="text-[0.62rem] text-fog">LuckyStats</span>}
          >
            <div className="space-y-0.5 text-xs">
              {data.lucky.match.recent.slice(0, narrow ? 4 : 6).map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className={`w-20 shrink-0 truncate font-semibold ${r.winner === 'a' ? 'text-cyan' : 'text-magenta'}`}>{r.winner === 'a' ? a?.player.gamerTag : b?.player.gamerTag}</span>
                  <span className="num w-8 shrink-0 text-mist">{r.score ?? ''}</span>
                  <span className="min-w-0 flex-1 truncate text-fog">
                    {r.event}
                    {r.round ? ` · ${r.round}` : ''}
                  </span>
                  <span className="num shrink-0 text-[0.65rem] text-fog">{r.date ? new Date(r.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: '2-digit' }) : ''}</span>
                </div>
              ))}
            </div>
          </Box>
        )}
      </div>

      {(err || data?.notes.length) && (
        <div className="border-t border-line px-4 py-2 text-[0.7rem] text-fog">
          {err && <div className="text-red">Matchup data unavailable: {err}</div>}
          {data?.notes.map((n) => <div key={n}>{n}</div>)}
        </div>
      )}
    </div>
  );
}

function PlayerSide({ e, side, pr, rating }: { e: EntrantView | null; set: SetView; side: 'a' | 'b'; pr?: number; rating: RatingView | null }) {
  const align = side === 'a' ? 'items-start text-left' : 'items-end text-right';
  const color = side === 'a' ? 'text-cyan' : 'text-magenta';
  return (
    <div className={`flex min-w-0 flex-col ${align}`}>
      <div className={`flex items-center gap-2 ${side === 'b' ? 'flex-row-reverse' : ''}`}>
        {e?.mains.slice(0, 2).map((c) => <CharIcon key={c} id={c} size={28} />)}
        <Tag e={e} className={`font-display text-2xl ${color}`} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-fog">
        {e?.seed != null && <span className="num">Seed {e.seed}</span>}
        {pr && <span className="chip bg-lime/15 text-lime">PR #{pr}</span>}
        {e?.player.location && <span>{e.player.location}</span>}
      </div>
      {rating && (
        <div className={`mt-1 flex items-center gap-1.5 ${side === 'b' ? 'flex-row-reverse' : ''}`}>
          <span className="num text-lg text-snow">{Math.round(rating.rating)}</span>
          {rating.rd != null && <span className="num text-xs text-fog">±{Math.round(rating.rd)}</span>}
          <Prov p={rating.provenance} />
        </div>
      )}
      {rating && <div className="text-[0.62rem] text-fog">{rating.label}</div>}
      <div className={`mt-1 flex gap-2 text-[0.68rem] ${side === 'b' ? 'flex-row-reverse' : ''}`}>
        {e?.player.userSlug && (
          <a className="text-mist hover:text-cyan" href={`https://www.start.gg/${e.player.userSlug}`} target="_blank" rel="noreferrer">
            start.gg ↗
          </a>
        )}
        {e?.player.twitch && <AddStreamLink channel={e.player.twitch} />}
      </div>
    </div>
  );
}

function AddStreamLink({ channel }: { channel: string }) {
  const add = useStore((s) => s.addStream);
  return (
    <button className="text-mist hover:text-cyan" onClick={() => add(channel)}>
      + Add {channel}'s stream
    </button>
  );
}

/** Moneyline odds for both players, from the win probability above (fair odds, no margin). */
function OddsRow({ p, a, b, label }: { p: number; a: EntrantView; b: EntrantView; label: string }) {
  const cell = (q: number, e: EntrantView, color: string, right: boolean) => (
    <div className={`flex min-w-0 items-baseline gap-1.5 ${right ? 'flex-row-reverse text-right' : ''}`} title={oddsTitle(q)}>
      <span className={`num text-lg font-bold ${color}`}>{formatAmerican(q)}</span>
      <span className="truncate text-[0.68rem] text-fog">{e.player.gamerTag}</span>
    </div>
  );
  return (
    <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg border border-line bg-ink-800/60 px-2.5 py-1.5">
      {cell(p, a, p >= 0.5 ? 'text-cyan' : 'text-amber', false)}
      <span className="panel-title text-center text-[0.55rem] leading-tight text-fog" title={`Fair odds from ${label}; no bookmaker margin`}>
        Moneyline
      </span>
      {cell(1 - p, b, p < 0.5 ? 'text-magenta' : 'text-amber', true)}
    </div>
  );
}

/** One-line summary of the LuckyStats matchup block: streak, recency, per-game odds. */
function LuckyMatchStrip({ m, a, b }: { m: LuckyMatchupView; a: EntrantView | null; b: EntrantView | null }) {
  const name = (s: 'a' | 'b') => (s === 'a' ? a?.player.gamerTag : b?.player.gamerTag) ?? '?';
  const bits: string[] = [];
  if (m.streak && m.streak.length >= 2) bits.push(`${name(m.streak.leader)} has won the last ${m.streak.length}`);
  if (m.daysSinceLast != null) bits.push(m.daysSinceLast === 0 ? 'last played today' : `last played ${m.daysSinceLast} day${m.daysSinceLast === 1 ? '' : 's'} ago`);
  if (m.gameWinProbA != null) bits.push(`per game ${Math.round(m.gameWinProbA * 100)}–${Math.round((1 - m.gameWinProbA) * 100)}`);
  if (!bits.length) return null;
  return <div className="mb-3 rounded-lg bg-ink-800/70 px-2.5 py-1.5 text-xs text-mist">{bits.join(' · ')}</div>;
}

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(1)}`;

function LuckyBlock({ p, m, side }: { p: LuckyPlayerView | null; m?: LuckyMatchupView | null; side?: 'a' | 'b' }) {
  if (!p) return <div className="text-xs text-fog">Not on LuckyStats.</div>;
  const adv = p.advanced;
  const low = adv ? adv.games < 20 : true;
  const win = side && m ? (side === 'a' ? m.ifAWins?.a : m.ifBWins?.b) : null;
  const lose = side && m ? (side === 'a' ? m.ifBWins?.a : m.ifAWins?.b) : null;
  const gRank = side && m ? m.glickoRank[side] : null;
  const career = side && m ? m.careerSets[side] : null;
  return (
    <div className="text-xs">
      {(win != null || lose != null) && (
        <div className="mb-1.5 flex items-center gap-2" title="Projected LuckyStats rating change from this set">
          <span className="text-fog">Rating if win</span>
          <span className="num font-semibold text-lime">{win != null ? signed(win) : '–'}</span>
          <span className="text-fog">· lose</span>
          <span className="num font-semibold text-red">{lose != null ? signed(lose) : '–'}</span>
        </div>
      )}
      {(gRank != null || career != null) && (
        <div className="mb-1.5 text-fog">
          {gRank != null && <span className="num">#{gRank.toLocaleString()} rated</span>}
          {gRank != null && career != null && ' · '}
          {career != null && <span className="num">{career.toLocaleString()} career sets</span>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {p.elo != null && (
          <span className="num text-base text-snow">
            {Math.round(p.elo)}
            {p.eloRd != null && <span className="text-fog"> ±{Math.round(p.eloRd)}</span>}
          </span>
        )}
        {p.luckyRank && <span className="chip bg-violet/20 text-violet">Lucky #{p.luckyRank.rank}</span>}
        {p.regionRank && <span className="chip bg-lime/15 text-lime">{p.primaryRegion ?? 'Region'} #{p.regionRank}</span>}
        {p.url && (
          <a href={p.url} target="_blank" rel="noreferrer" className="text-cyan hover:underline">
            Profile ↗
          </a>
        )}
      </div>
      {adv && (
        <div className={`mt-2 space-y-1 ${low ? 'opacity-50' : ''}`} title={low ? 'Small sample (< 20 games)' : undefined}>
          {(
            [
              ['OPK+', adv.opkPlus],
              ['DEF+', adv.defPlus],
              ['NEU+', adv.neutralPlus],
              ['OVR+', adv.overallPlus],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex items-center gap-2">
              <span className="num w-9 text-fog">{k}</span>
              <div className="relative h-1.5 flex-1 rounded-full bg-ink-700">
                <div className="absolute inset-y-0 left-1/2 w-px bg-fog/50" />
                <div className={`absolute inset-y-0 rounded-full ${v >= 100 ? 'left-1/2 bg-lime' : 'right-1/2 bg-red'}`} style={{ width: `${Math.min(50, Math.abs(v - 100))}%` }} />
              </div>
              <span className="num w-8 text-right text-mist">{Math.round(v)}</span>
            </div>
          ))}
          <div className="text-[0.62rem] text-fog">{adv.games} games · 100 = average</div>
        </div>
      )}
    </div>
  );
}

function PathRow({ s, me, entrants }: { s: SetView | undefined; me: string; entrants: Record<string, EntrantView> }) {
  if (!s) return null;
  const opp = s.slots.find((x) => x.entrantId && x.entrantId !== me);
  const won = s.winnerId === me;
  const mine = s.slots.find((x) => x.entrantId === me)?.score;
  const theirs = opp?.score;
  return (
    <div className="flex items-center gap-1">
      <span className={`num w-4 font-bold ${won ? 'text-lime' : 'text-red'}`}>{won ? 'W' : 'L'}</span>
      <span className="num text-fog">
        {fmtScore(mine)}–{fmtScore(theirs)}
      </span>
      <span className="truncate text-mist">{opp?.entrantId ? entrants[opp.entrantId]?.player.gamerTag : '?'}</span>
      {s.upset && s.winnerId === me && <span className="text-magenta">★</span>}
    </div>
  );
}

function Box({ title, right, children, className = '' }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border border-line bg-ink-850/60 p-3 ${className}`}>
      <div className="mb-2 flex items-center gap-2">
        <span className="panel-title text-[0.62rem] text-fog">{title}</span>
        <span className="ml-auto">{right}</span>
      </div>
      {children}
    </div>
  );
}

const fmtScore = (n: number | null | undefined) => (n === -1 ? 'DQ' : n ?? '–');
