// "Stream Match": H2H, ratings, and LuckyStats numbers for whatever set start.gg has on stream.
// Follows the stream automatically: on stream now → up next in the stream queue → last on stream.
import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { SetView } from '../../../shared/model';
import { pickStreamSet } from '../../../shared/streamPick';
import { useStore } from '../lib/store';
import { MatchupDetails } from '../components/MatchupCard';
import { Empty, IconBtn, Panel, Tag } from '../components/ui';

export function StreamMatchPanel() {
  const snap = useStore((s) => s.snap);
  const streams = useStore((s) => s.streams);
  const addStream = useStore((s) => s.addStream);
  const odds = useStore((s) => s.settings.oddsMatch);
  const updateSettings = useStore((s) => s.updateSettings);
  const [prefer, setPrefer] = useState<string | null>(null);
  const channels = streams.map((s) => s.channel);
  const live = (s: SetView) => s.state !== 'COMPLETED';
  const pick = useMemo(() => (snap ? pickStreamSet(snap, channels, prefer) : null), [snap, channels.join(','), prefer]); // eslint-disable-line react-hooks/exhaustive-deps
  const known = useMemo(() => {
    if (!snap) return [];
    const names = new Set<string>();
    for (const s of Object.values(snap.sets)) if (s.streamName) names.add(s.streamName.toLowerCase());
    for (const q of snap.streamQueue) names.add(q.stream.toLowerCase());
    for (const s of snap.tournament.streams) names.add(s.name.toLowerCase());
    return [...names];
  }, [snap]);

  const label = pick?.kind === 'now' ? 'On stream now' : pick?.kind === 'next' ? 'Up next on stream' : pick?.kind === 'last' ? 'Last on stream' : 'Stream match';
  const upcoming = useMemo(() => {
    if (!snap || !pick?.stream) return [];
    const q = snap.streamQueue.find((x) => x.stream.toLowerCase() === pick.stream!.toLowerCase());
    return (q?.setIds ?? []).map((id) => snap.sets[id]).filter((s): s is SetView => Boolean(s) && live(s) && s.id !== pick.set.id).slice(0, 3);
  }, [snap, pick]);

  return (
    <Panel
      name="Stream match"
      accent="magenta"
      title={
        <span className="flex items-center gap-2">
          {pick?.kind === 'now' && <span className="live-dot h-2 w-2 rounded-full bg-magenta" />}
          {label}
          {pick?.stream && <span className="normal-case tracking-normal text-fog">· {pick.stream}</span>}
        </span>
      }
      right={
        <>
          <IconBtn title={odds ? 'Hide betting odds' : 'Show betting odds (from win probability)'} active={odds} onClick={() => updateSettings({ oddsMatch: !odds })}>
            Odds
          </IconBtn>
          {known.length > 1 && (
          <select
            aria-label="Which stream"
            value={prefer ?? ''}
            onChange={(e) => setPrefer(e.target.value || null)}
            className="h-6 max-w-32 rounded-md border border-line bg-ink-800 px-1 text-[0.7rem] text-mist"
          >
            <option value="">Auto</option>
            {known.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          )}
        </>
      }
    >
      {!snap ? (
        <Empty>Load a tournament first.</Empty>
      ) : !pick ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-sm text-fog">
          <p>No set is marked for stream yet. Assign one in start.gg (set → Stream) and it appears here automatically.</p>
          {known.filter((k) => !channels.includes(k)).length > 0 && (
            <div className="flex flex-wrap justify-center gap-1.5">
              {known
                .filter((k) => !channels.includes(k))
                .map((k) => (
                  <button key={k} onClick={() => addStream(k, true)} className="rounded-md border border-magenta/40 px-2 py-0.5 text-xs text-magenta hover:bg-magenta/10">
                    + Watch {k}
                  </button>
                ))}
            </div>
          )}
        </div>
      ) : (
        <AnimatePresence mode="wait">
          <motion.div key={pick.set.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
            <MatchupDetails setId={pick.set.id} auto narrow showOdds={odds} />
            {upcoming.length > 0 && (
              <div className="border-t border-line px-4 py-2">
                <div className="panel-title mb-1 text-[0.6rem] text-fog">Later on stream</div>
                {upcoming.map((s) => (
                  <div key={s.id} className="flex items-center gap-2 py-0.5 text-xs">
                    <Tag e={s.slots[0]?.entrantId ? snap.entrants[s.slots[0].entrantId] : null} showPrefix={false} />
                    <span className="text-fog">vs</span>
                    <Tag e={s.slots[1]?.entrantId ? snap.entrants[s.slots[1].entrantId] : null} showPrefix={false} />
                    <span className="ml-auto truncate text-fog">{s.fullRoundText}</span>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      )}
    </Panel>
  );
}
