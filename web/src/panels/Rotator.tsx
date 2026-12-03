// One panel slot that cycles bracket → stream match → sports scores, so a small screen fits more.
// Pauses while the pointer is over it; tabs jump straight to a view.
import { useEffect, useState } from 'react';
import { load, save } from '../lib/storage';
import { BracketPanel } from './Bracket';
import { StreamMatchPanel } from './StreamMatch';
import { ScoresPanel } from './Scores';

type View = 'bracket' | 'match' | 'scores';
const VIEWS: { id: View; label: string }[] = [
  { id: 'bracket', label: 'Bracket' },
  { id: 'match', label: 'Match' },
  { id: 'scores', label: 'Scores' },
];
const SPEEDS = [10, 20, 30, 60];

interface RotatorPrefs {
  views: View[];
  seconds: number;
  league: string;
}
const KEY = 'bn:rotator';
const DEFAULTS: RotatorPrefs = { views: ['bracket', 'match', 'scores'], seconds: 20, league: 'nfl' };

export function RotatorPanel() {
  const [prefs, setPrefs] = useState<RotatorPrefs>(() => ({ ...DEFAULTS, ...load<Partial<RotatorPrefs>>(KEY, {}) }));
  const [idx, setIdx] = useState(0);
  const [hover, setHover] = useState(false);
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState(0); // restarts the progress bar when the view changes

  const update = (p: Partial<RotatorPrefs>) =>
    setPrefs((cur) => {
      const next = { ...cur, ...p };
      save(KEY, next);
      return next;
    });

  const views = prefs.views.length ? prefs.views : DEFAULTS.views;
  const current = views[idx % views.length];
  const stopped = paused || hover || views.length < 2;

  useEffect(() => {
    if (stopped) return;
    const t = setTimeout(() => {
      setIdx((i) => (i + 1) % views.length);
      setTick((n) => n + 1);
    }, prefs.seconds * 1000);
    return () => clearTimeout(t);
  }, [stopped, idx, tick, prefs.seconds, views.length]);

  const jump = (v: View) => {
    const k = views.indexOf(v);
    if (k >= 0) {
      setIdx(k);
      setTick((n) => n + 1);
    }
  };
  const toggleView = (v: View) => {
    const has = prefs.views.includes(v);
    if (has && prefs.views.length === 1) return;
    const next = VIEWS.map((x) => x.id).filter((id) => (id === v ? !has : prefs.views.includes(id)));
    update({ views: next });
    setIdx(0);
  };

  return (
    <div className="flex h-full min-h-0 flex-col" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="min-h-0 flex-1">
        {current === 'bracket' && <BracketPanel compact />}
        {current === 'match' && <StreamMatchPanel />}
        {current === 'scores' && <ScoresPanel panelId="rotator" league={prefs.league} onLeague={(league) => update({ league })} />}
      </div>
      <div className="no-drag relative mt-1 flex shrink-0 items-center gap-1 overflow-hidden rounded-lg border border-line bg-ink-900/70 px-1 py-0.5 text-[0.65rem]">
        {!stopped && (
          <span key={`${idx}-${tick}`} className="rotator-progress absolute bottom-0 left-0 h-[2px] bg-cyan/70" style={{ animationDuration: `${prefs.seconds}s` }} />
        )}
        {VIEWS.map((v) => {
          const on = prefs.views.includes(v.id);
          return (
            <button
              key={v.id}
              title={on ? `Show ${v.label} now (right-click to drop it from the rotation)` : `Add ${v.label} to the rotation`}
              onClick={() => (on ? jump(v.id) : toggleView(v.id))}
              onContextMenu={(e) => {
                e.preventDefault();
                toggleView(v.id);
              }}
              className={`rounded px-1.5 py-0.5 ${current === v.id ? 'bg-cyan/20 text-cyan' : on ? 'text-mist hover:text-snow' : 'text-fog/50 line-through'}`}
            >
              {v.label}
            </button>
          );
        })}
        <span className="ml-auto flex items-center gap-1">
          <select
            aria-label="Seconds per view"
            value={prefs.seconds}
            onChange={(e) => update({ seconds: Number(e.target.value) })}
            className="h-5 rounded border border-line bg-ink-800 px-0.5 text-[0.65rem] text-mist"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}s
              </option>
            ))}
          </select>
          <button
            title={paused ? 'Resume rotating' : 'Pause rotating'}
            onClick={() => setPaused((p) => !p)}
            className={`rounded px-1.5 py-0.5 ${paused ? 'bg-amber/20 text-amber' : 'text-mist hover:text-snow'}`}
          >
            {paused ? '▶' : '❚❚'}
          </button>
        </span>
      </div>
    </div>
  );
}
