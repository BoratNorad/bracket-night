// One panel slot that cycles bracket → stream match → tonight's scores → weather / traffic / transit,
// so a small screen fits more. Pauses while the pointer is over it; tabs jump straight to a view.
import { useEffect, useState } from 'react';
import { load, save } from '../lib/storage';
import { useStore } from '../lib/store';
import { BracketPanel } from './Bracket';
import { StreamMatchPanel } from './StreamMatch';
import { TonightScoresPanel } from './Tonight';
import { TrafficPanel, TransitPanel, WeatherPanel } from './Local';

type View = 'bracket' | 'match' | 'scores' | 'weather' | 'traffic' | 'transit';
const VIEWS: { id: View; label: string }[] = [
  { id: 'bracket', label: 'Bracket' },
  { id: 'match', label: 'Match' },
  { id: 'scores', label: 'Scores' },
  { id: 'weather', label: 'Weather' },
  { id: 'traffic', label: 'Traffic' },
  { id: 'transit', label: 'Transit' },
];
const LOCAL: View[] = ['weather', 'traffic', 'transit'];
const SPEEDS = [10, 20, 30, 60];

interface RotatorPrefs {
  views: View[];
  seconds: number;
  zip: string; // shared by weather, traffic, transit
}
const KEY = 'bn:rotator';
const DEFAULTS: RotatorPrefs = { views: VIEWS.map((v) => v.id), seconds: 20, zip: '' };

export function RotatorPanel() {
  const [prefs, setPrefs] = useState<RotatorPrefs>(() => {
    const saved = load<Partial<RotatorPrefs>>(KEY, {});
    const views = (saved.views ?? DEFAULTS.views).filter((v) => VIEWS.some((x) => x.id === v));
    // Saves from before the local views existed: switch the new ones on.
    if (saved.views && !saved.views.some((v) => LOCAL.includes(v))) views.push(...LOCAL);
    return { ...DEFAULTS, ...saved, views };
  });
  const local = useStore((s) => s.config?.local);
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

  const chosen = prefs.views.length ? prefs.views : DEFAULTS.views;
  // Auto-rotation skips views that can't show anything yet (no ZIP, or no API key on the server).
  const ready = (v: View) =>
    !LOCAL.includes(v) || (Boolean(prefs.zip) && (v === 'weather' || (v === 'traffic' && local?.traffic) || (v === 'transit' && local?.transit)));
  const rotating = chosen.filter(ready);
  const views = rotating.length ? rotating : chosen;
  const [pinned, setPinned] = useState<View | null>(null); // a tab clicked that isn't in the rotation
  const current = pinned ?? views[idx % views.length];
  const stopped = paused || hover || views.length < 2;

  useEffect(() => {
    if (stopped) return;
    const t = setTimeout(() => {
      setPinned(null);
      setIdx((i) => (i + 1) % views.length);
      setTick((n) => n + 1);
    }, prefs.seconds * 1000);
    return () => clearTimeout(t);
  }, [stopped, idx, tick, prefs.seconds, views.length]);

  const jump = (v: View) => {
    const k = views.indexOf(v);
    setPinned(k >= 0 ? null : v);
    if (k >= 0) setIdx(k);
    setTick((n) => n + 1);
  };
  const setZip = (zip: string) => update({ zip });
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
        {current === 'scores' && <TonightScoresPanel />}
        {current === 'weather' && <WeatherPanel zip={prefs.zip} onZip={setZip} />}
        {current === 'traffic' && <TrafficPanel zip={prefs.zip} onZip={setZip} />}
        {current === 'transit' && <TransitPanel zip={prefs.zip} onZip={setZip} />}
      </div>
      <div className="no-drag relative mt-1 flex shrink-0 flex-wrap items-center gap-0.5 overflow-hidden rounded-lg border border-line bg-ink-900/70 px-1 py-0.5 text-[0.65rem]">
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
