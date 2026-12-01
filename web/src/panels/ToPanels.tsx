import { useMemo, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { deriveQueue, type QueueView } from '../../../shared/queue';
import type { SetView } from '../../../shared/model';
import { fmtClock, fmtDuration, useNow } from '../lib/hooks';
import { EMPTY_ENTRANTS, EMPTY_FEED, useStore } from '../lib/store';
import { CharIcon, Empty, Panel, StateChip, Tag } from '../components/ui';

function useQueue(): QueueView | null {
  const snap = useStore((s) => s.snap);
  const staleMin = useStore((s) => s.settings.staleMin);
  const now = useNow(1000);
  return useMemo(
    () => (snap ? deriveQueue(snap.sets, snap.entrants, now, { staleInProgressMin: staleMin, staleCalledMin: 10, idleReadyMin: 15 }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [snap, staleMin, Math.floor(now / 1000)],
  );
}

function SetRow({ s, right, big = false }: { s: SetView; right?: ReactNode; big?: boolean }) {
  const entrants = useStore((st) => st.snap?.entrants ?? EMPTY_ENTRANTS);
  const open = useStore((st) => st.openMatchup);
  const [a, b] = s.slots.map((x) => (x.entrantId ? entrants[x.entrantId] : null));
  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -10 }}
      onClick={() => open(s.id)}
      className={`group flex w-full items-center gap-2 rounded-lg border border-transparent px-2 text-left hover:border-line hover:bg-ink-700/50 ${big ? 'py-2' : 'py-1.5'}`}
    >
      <span className="num w-6 shrink-0 text-center text-[0.65rem] text-fog">{s.identifier}</span>
      <span className="min-w-0 flex-1">
        <span className={`flex items-center gap-1.5 ${big ? 'text-lg' : 'text-sm'}`}>
          {a?.mains[0] != null && <CharIcon id={a.mains[0]} size={big ? 22 : 16} />}
          <Tag e={a} showPrefix={false} />
          <span className="px-0.5 text-[0.65rem] text-fog">vs</span>
          {b?.mains[0] != null && <CharIcon id={b.mains[0]} size={big ? 22 : 16} />}
          <Tag e={b} showPrefix={false} />
        </span>
        <span className="block truncate text-[0.68rem] text-fog">
          {s.fullRoundText}
          {s.station != null ? ` · Setup ${s.station}` : ''}
        </span>
      </span>
      {right}
    </motion.button>
  );
}

function Section({ title, count, children, tone = 'text-mist' }: { title: string; count?: number; children: ReactNode; tone?: string }) {
  return (
    <div className="mb-2">
      <div className={`panel-title mb-1 flex items-center gap-2 px-2 text-[0.62rem] ${tone}`}>
        {title}
        {count != null && <span className="num rounded bg-ink-700 px-1 text-fog">{count}</span>}
      </div>
      {children}
    </div>
  );
}

export function QueuePanel({ big = false }: { big?: boolean }) {
  const q = useQueue();
  const staleMin = useStore((s) => s.settings.staleMin);
  if (!q) return <Panel name="Set queue" title="Set queue"><Empty>No tournament loaded.</Empty></Panel>;
  const pct = q.total ? Math.round((q.completed / q.total) * 100) : 0;
  const proj = q.projection;
  return (
    <Panel
      name="Set queue"
      title="Set queue"
      accent="lime"
      right={
        <span className="num text-[0.68rem] text-fog">
          {q.completed}/{q.total} · {pct}%
        </span>
      }
    >
      <div className="p-1.5">
        <div className="mx-2 mb-2 h-1 overflow-hidden rounded-full bg-ink-700">
          <motion.div className="h-full bg-gradient-to-r from-cyan to-lime" initial={false} animate={{ width: `${pct}%` }} />
        </div>
        {proj && proj.remainingSets > 0 && (
          <div className="mx-2 mb-2 flex items-center justify-between rounded-lg border border-line bg-ink-800/60 px-2 py-1 text-[0.7rem]">
            <span className="text-fog">Projected end</span>
            <span className="num text-snow" title={`${proj.remainingSets} sets left · ~${Math.round(proj.avgSetMs / 60000)} min/set · ${proj.parallel} at once · critical path ${proj.criticalPath}`}>
              {fmtClock(proj.earliest)}–{fmtClock(proj.latest)}
            </span>
          </div>
        )}
        <Section title="In progress" count={q.inProgress.length} tone="text-cyan">
          <AnimatePresence initial={false}>
            {q.inProgress.map(({ set, elapsedMs }) => (
              <SetRow
                key={set.id}
                s={set}
                big={big}
                right={
                  <span className={`num shrink-0 text-sm ${elapsedMs > staleMin * 60000 ? 'text-red' : 'text-cyan'}`}>
                    {fmtDuration(elapsedMs)}
                  </span>
                }
              />
            ))}
          </AnimatePresence>
          {!q.inProgress.length && <p className="px-2 text-xs text-fog">Nothing marked in progress.</p>}
        </Section>
        {q.called.length > 0 && (
          <Section title="Called" count={q.called.length} tone="text-amber">
            <AnimatePresence initial={false}>
              {q.called.map(({ set, waitingMs }) => (
                <SetRow key={set.id} s={set} big={big} right={<span className="num text-xs text-amber">{fmtDuration(waitingMs)}</span>} />
              ))}
            </AnimatePresence>
          </Section>
        )}
        <Section title="Up next" count={q.upNext.length} tone="text-lime">
          <AnimatePresence initial={false}>
            {q.upNext.slice(0, big ? 6 : 8).map(({ set, readyMs }) => (
              <SetRow
                key={set.id}
                s={set}
                big={big}
                right={
                  <span className="flex shrink-0 items-center gap-1">
                    {set.queued && <span className="chip bg-magenta/15 text-magenta">Stream</span>}
                    {readyMs > 0 && <span className="num text-[0.68rem] text-fog">{fmtDuration(readyMs)}</span>}
                  </span>
                }
              />
            ))}
          </AnimatePresence>
          {!q.upNext.length && <p className="px-2 text-xs text-fog">No sets ready.</p>}
        </Section>
        {q.onDeck.length > 0 && (
          <Section title="On deck" count={q.onDeck.length}>
            {q.onDeck.slice(0, 6).map(({ set }) => (
              <SetRow key={set.id} s={set} big={big} />
            ))}
          </Section>
        )}
      </div>
    </Panel>
  );
}

export function AlertsPanel() {
  const q = useQueue();
  const open = useStore((s) => s.openMatchup);
  const staleMin = useStore((s) => s.settings.staleMin);
  const update = useStore((s) => s.updateSettings);
  const status = useStore((s) => s.status);
  const alerts = q?.alerts ?? [];
  return (
    <Panel
      name="Alerts"
      title={`Alerts${alerts.length ? ` (${alerts.length})` : ''}`}
      accent={alerts.some((a) => a.level === 'crit') ? 'magenta' : 'amber'}
      right={
        <label className="flex items-center gap-1 text-[0.65rem] text-fog" title="Flag sets in progress longer than this">
          stale
          <input
            type="number"
            min={5}
            max={90}
            value={staleMin}
            onChange={(e) => update({ staleMin: Math.max(5, Math.min(90, Number(e.target.value) || 20)) })}
            className="num h-5 w-10 rounded border border-line bg-ink-800 px-1 text-mist"
          />
          m
        </label>
      }
    >
      <div className="space-y-1 p-2">
        {status && status.state !== 'ok' && (
          <div className="rounded-lg border border-red/40 bg-red/10 px-2 py-1.5 text-xs text-red">
            start.gg {status.state}: {status.detail ?? 'retrying'} (showing last good data)
          </div>
        )}
        <AnimatePresence initial={false}>
          {alerts.map((a) => (
            <motion.button
              layout
              key={a.id}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0 }}
              onClick={() => open(a.setId)}
              className={`flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left text-xs ${
                a.level === 'crit' ? 'border-magenta/50 bg-magenta/10 text-snow' : 'border-amber/40 bg-amber/10 text-snow'
              }`}
            >
              <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${a.level === 'crit' ? 'live-dot bg-magenta' : 'bg-amber'}`} />
              {a.text}
            </motion.button>
          ))}
        </AnimatePresence>
        {!alerts.length && (!status || status.state === 'ok') && <p className="py-3 text-center text-xs text-fog">All clear.</p>}
      </div>
    </Panel>
  );
}

export function WaitingPanel() {
  const q = useQueue();
  const snap = useStore((s) => s.snap);
  const open = useStore((s) => s.openMatchup);
  const now = useNow(5000);
  if (!q || !snap) return <Panel name="Waiting" title="Who's waiting on whom"><Empty>—</Empty></Panel>;
  const name = (id: string) => snap.entrants[id]?.player.gamerTag ?? 'TBD';
  return (
    <Panel name="Waiting" title="Who's waiting on whom" accent="violet">
      <div className="space-y-1 p-2">
        {q.waiting.slice(0, 20).map((w) => {
          const on = w.onSetId ? snap.sets[w.onSetId] : null;
          return (
            <button key={`${w.setId}:${w.waitingEntrantId}`} onClick={() => open(w.onSetId ?? w.setId)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-ink-700/50">
              <span className="font-semibold text-snow">{name(w.waitingEntrantId)}</span>
              <span className="text-fog">{w.reason === 'busy' ? 'waits for' : 'waits on'}</span>
              <span className="min-w-0 flex-1 truncate text-mist">
                {w.onEntrantIds.length ? w.onEntrantIds.map(name).join(' vs ') : on ? on.fullRoundText : 'an earlier set'}
                {on && <span className="ml-1 text-fog">({on.state === 'IN_PROGRESS' ? 'playing' : on.state === 'CALLED' ? 'called' : 'not started'})</span>}
              </span>
              {w.sinceMs && <span className="num shrink-0 text-[0.65rem] text-fog">{fmtDuration(now - w.sinceMs)}</span>}
            </button>
          );
        })}
        {!q.waiting.length && <p className="py-3 text-center text-xs text-fog">Nobody is blocked.</p>}
      </div>
    </Panel>
  );
}

export function StreamQueuePanel() {
  const snap = useStore((s) => s.snap);
  const addStream = useStore((s) => s.addStream);
  const queue = snap?.streamQueue ?? [];
  const onStreamSets = snap ? Object.values(snap.sets).filter((s) => s.streamName && s.state !== 'COMPLETED') : [];
  const streams = new Set([...queue.map((q) => q.stream), ...onStreamSets.map((s) => s.streamName!)]);
  return (
    <Panel name="Stream queue" title="Stream queue" accent="magenta">
      <div className="space-y-2 p-2">
        {[...streams].map((st) => {
          const ids = queue.find((q) => q.stream === st)?.setIds ?? [];
          const current = onStreamSets.filter((s) => s.streamName === st);
          const list = [...new Set([...current.map((s) => s.id), ...ids])].map((id) => snap!.sets[id]).filter(Boolean);
          return (
            <div key={st}>
              <div className="mb-1 flex items-center gap-2 px-1">
                <span className="chip bg-magenta/20 text-magenta">{st}</span>
                <button className="text-[0.65rem] text-fog hover:text-cyan" onClick={() => addStream(st, true)}>
                  + watch
                </button>
              </div>
              {list.map((s, i) => (
                <SetRow key={s.id} s={s} right={i === 0 && s.state !== 'NOT_STARTED' ? <StateChip state={s.state} stream={s.streamName} /> : <span className="num text-xs text-fog">#{i + 1}</span>} />
              ))}
            </div>
          );
        })}
        {!streams.size && <p className="py-3 text-center text-xs text-fog">No stream queue on start.gg.</p>}
      </div>
    </Panel>
  );
}

/** Compact "what's happening" list for watch-party layouts. */
export function LiveSetsPanel() {
  const q = useQueue();
  const feed = useStore((s) => s.snap?.feed ?? EMPTY_FEED);
  if (!q) return <Panel name="Live" title="Live sets"><Empty>—</Empty></Panel>;
  const recent = feed.filter((f) => f.kind === 'set.completed' || f.kind === 'upset').slice(-6).reverse();
  return (
    <Panel name="Live" title="Live sets" accent="cyan">
      <div className="grid gap-2 p-1.5 sm:grid-cols-2">
        <div>
          {q.inProgress.map(({ set, elapsedMs }) => (
            <SetRow key={set.id} s={set} right={<span className="num text-xs text-cyan">{fmtDuration(elapsedMs)}</span>} />
          ))}
          {q.upNext.slice(0, 3).map(({ set }) => (
            <SetRow key={set.id} s={set} right={<span className="chip bg-lime/10 text-lime">Next</span>} />
          ))}
          {!q.inProgress.length && !q.upNext.length && <p className="p-2 text-xs text-fog">Quiet right now.</p>}
        </div>
        <div className="space-y-1 px-1">
          {recent.map((f) => (
            <div key={f.id} className={`truncate rounded px-2 py-1 text-xs ${f.kind === 'upset' ? 'bg-magenta/10 text-magenta' : 'text-mist'}`}>
              {f.text}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}
