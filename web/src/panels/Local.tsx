// Around-the-venue views for the rotator: weather, traffic, and transit alerts near a ZIP code.
import { useEffect, useState } from 'react';
import { usePoll } from '../lib/hooks';
import { useStore } from '../lib/store';
import { Empty, Panel } from '../components/ui';

// ---- shapes returned by /api/local/* (mirrors server/services/local.ts) ----
interface Place {
  zip: string;
  name: string;
}
interface Weather {
  place: Place;
  now: { temp: number; feels: number; code: number; wind: number; precip: number; isDay: boolean };
  hours: { time: string; temp: number; pop: number | null; code: number }[];
  today: { hi: number; lo: number; sunset: string | null } | null;
}
interface TrafficIncident {
  id: string;
  kind: string;
  severity: 'minor' | 'moderate' | 'major' | 'closure' | 'unknown';
  description: string;
  road: string | null;
  from: string | null;
  to: string | null;
  delayMin: number | null;
  lengthKm: number | null;
}
interface Traffic {
  place: Place;
  incidents: TrafficIncident[];
  total: number;
}
interface TransitAlert {
  id: string;
  agency: string;
  routes: string[];
  color: string | null;
  header: string;
  description: string | null;
  effect: string | null;
  severity: string | null;
  url: string | null;
}
interface Transit {
  place: Place;
  agencies: { name: string; routes: number }[];
  alerts: TransitAlert[];
  routesChecked: number;
}

type ZipProps = { zip: string; onZip: (zip: string) => void };

/** Small inline ZIP editor for a panel header. */
export function ZipInput({ zip, onZip }: ZipProps) {
  const [draft, setDraft] = useState(zip);
  useEffect(() => setDraft(zip), [zip]);
  const commit = () => {
    const z = draft.trim();
    if (/^\d{5}$/.test(z)) onZip(z);
    else setDraft(zip);
  };
  return (
    <input
      aria-label="ZIP code"
      placeholder="ZIP"
      inputMode="numeric"
      maxLength={5}
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      className="num h-6 w-14 rounded-md border border-line bg-ink-800 px-1.5 text-[0.7rem] text-mist placeholder:text-fog/60 focus:border-cyan/60 focus:outline-none"
    />
  );
}

function NeedZip({ what, zip, onZip }: { what: string } & ZipProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-fog">
      Enter a ZIP code to see {what} near the venue.
      <ZipInput zip={zip} onZip={onZip} />
    </div>
  );
}

const placeLabel = (p: Place | undefined, zip: string) => (p ? `${p.name} ${p.zip}` : zip);

// ---- Weather ----
function wmo(code: number, day = true): { icon: string; text: string } {
  if (code === 0) return { icon: day ? '☀️' : '🌙', text: 'Clear' };
  if (code === 1) return { icon: day ? '🌤️' : '🌙', text: 'Mostly clear' };
  if (code === 2) return { icon: '⛅', text: 'Partly cloudy' };
  if (code === 3) return { icon: '☁️', text: 'Overcast' };
  if (code === 45 || code === 48) return { icon: '🌫️', text: 'Fog' };
  if (code >= 51 && code <= 55) return { icon: '🌦️', text: 'Drizzle' };
  if (code === 56 || code === 57) return { icon: '🧊', text: 'Freezing drizzle' };
  if (code >= 61 && code <= 65) return { icon: '🌧️', text: code === 65 ? 'Heavy rain' : 'Rain' };
  if (code === 66 || code === 67) return { icon: '🧊', text: 'Freezing rain' };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { icon: '🌨️', text: code === 75 || code === 86 ? 'Heavy snow' : 'Snow' };
  if (code >= 80 && code <= 82) return { icon: '🌦️', text: 'Showers' };
  if (code >= 95) return { icon: '⛈️', text: code > 95 ? 'Thunderstorm, hail' : 'Thunderstorm' };
  return { icon: '🌡️', text: '—' };
}
const hourLabel = (iso: string) => {
  // Open-Meteo returns local wall time without an offset ("2026-12-03T19:00"); read the hour directly.
  const h = Number(iso.slice(11, 13));
  return `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
};
const r = (n: number | null | undefined) => (n == null ? '–' : Math.round(n));

export function WeatherPanel({ zip, onZip }: ZipProps) {
  const { data, error } = usePoll<Weather>(zip ? `/api/local/weather?zip=${zip}` : null, 10 * 60_000);
  const w = data?.place.zip === zip ? data : null;
  const now = w ? wmo(w.now.code, w.now.isDay) : null;
  return (
    <Panel name="Weather" accent="cyan" title={`Weather · ${placeLabel(w?.place, zip)}`} right={<ZipInput zip={zip} onZip={onZip} />}>
      {!zip ? (
        <NeedZip what="the weather" zip={zip} onZip={onZip} />
      ) : !w || !now ? (
        <Empty>{error ?? 'Loading…'}</Empty>
      ) : (
        <div className="flex h-full flex-col justify-center gap-3 p-3">
          <div className="flex items-center gap-3">
            <span className="text-5xl leading-none">{now.icon}</span>
            <div>
              <div className="num text-4xl font-bold leading-none text-snow">{r(w.now.temp)}°</div>
              <div className="text-sm text-mist">{now.text}</div>
            </div>
            <div className="ml-auto text-right text-xs leading-relaxed text-fog">
              <div>Feels {r(w.now.feels)}°</div>
              <div>Wind {r(w.now.wind)} mph</div>
              {w.today && (
                <div>
                  H {r(w.today.hi)}° · L {r(w.today.lo)}°
                </div>
              )}
              {w.today?.sunset && <div>Sunset {hourMinute(w.today.sunset)}</div>}
            </div>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(3.2rem,1fr))] gap-1">
            {w.hours.slice(1, 8).map((h) => {
              const c = wmo(h.code);
              return (
                <div key={h.time} className="rounded-lg border border-line bg-ink-900/50 py-1 text-center">
                  <div className="text-[0.62rem] text-fog">{hourLabel(h.time)}</div>
                  <div className="text-lg leading-tight" title={c.text}>
                    {c.icon}
                  </div>
                  <div className="num text-xs text-snow">{r(h.temp)}°</div>
                  <div className={`num text-[0.6rem] ${h.pop && h.pop >= 40 ? 'text-cyan' : 'text-fog'}`}>{h.pop ?? 0}%</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Panel>
  );
}
const hourMinute = (iso: string) => {
  const [h, m] = iso.slice(11, 16).split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

// ---- Traffic ----
const SEV_STYLE: Record<TrafficIncident['severity'], string> = {
  closure: 'bg-red/20 text-red',
  major: 'bg-red/15 text-red',
  moderate: 'bg-amber/15 text-amber',
  minor: 'bg-lime/10 text-lime',
  unknown: 'bg-ink-600 text-fog',
};

export function TrafficPanel({ zip, onZip }: ZipProps) {
  const enabled = useStore((s) => s.config?.local?.traffic);
  const { data, error } = usePoll<Traffic>(zip && enabled ? `/api/local/traffic?zip=${zip}` : null, 3 * 60_000);
  const t = data?.place.zip === zip ? data : null;
  const mapLink = `https://www.google.com/maps/place/${zip}/data=!5m1!1e1`; // !5m1!1e1 = traffic layer on
  return (
    <Panel
      name="Traffic"
      accent="amber"
      title={`Traffic · ${placeLabel(t?.place, zip)}`}
      right={
        <>
          {zip && (
            <a href={mapLink} target="_blank" rel="noreferrer" className="hidden h-6 items-center rounded-md border border-line px-1.5 text-[0.7rem] text-mist hover:border-cyan/50 @xs:flex" title="Open a live traffic map">
              Map ↗
            </a>
          )}
          <ZipInput zip={zip} onZip={onZip} />
        </>
      }
    >
      {!enabled ? (
        <Empty>Traffic isn't set up on this server (it needs a free TomTom API key, TOMTOM_API_KEY).</Empty>
      ) : !zip ? (
        <NeedZip what="traffic" zip={zip} onZip={onZip} />
      ) : !t ? (
        <Empty>{error ?? 'Loading…'}</Empty>
      ) : t.incidents.length === 0 ? (
        <Empty>No traffic incidents reported within ~15 miles. 🚗💨</Empty>
      ) : (
        <div className="divide-y divide-line/60">
          {t.total > t.incidents.length && <div className="px-3 py-1 text-[0.65rem] text-fog">Worst {t.incidents.length} of {t.total} incidents</div>}
          {t.incidents.map((i) => (
            <div key={i.id} className="flex items-start gap-2 px-3 py-1.5 text-sm">
              <span className={`chip mt-0.5 shrink-0 ${SEV_STYLE[i.severity]}`}>{i.kind}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-snow">
                  {i.road && <b className="mr-1">{i.road}</b>}
                  {i.from && i.to ? `${i.from} → ${i.to}` : i.from ?? i.to ?? ''}
                </div>
                <div className="truncate text-[0.7rem] text-fog">{i.description}</div>
              </div>
              {i.delayMin != null && <span className="num shrink-0 text-xs text-amber">+{i.delayMin}m</span>}
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

// ---- Transit ----
const EFFECT: Record<string, string> = {
  NO_SERVICE: 'No service',
  REDUCED_SERVICE: 'Reduced service',
  SIGNIFICANT_DELAYS: 'Delays',
  DETOUR: 'Detour',
  ADDITIONAL_SERVICE: 'Extra service',
  MODIFIED_SERVICE: 'Modified service',
  STOP_MOVED: 'Stop moved',
  ACCESSIBILITY_ISSUE: 'Accessibility',
};

export function TransitPanel({ zip, onZip }: ZipProps) {
  const enabled = useStore((s) => s.config?.local?.transit);
  const { data, error } = usePoll<Transit>(zip && enabled ? `/api/local/transit?zip=${zip}` : null, 3 * 60_000);
  const t = data?.place.zip === zip ? data : null;
  return (
    <Panel name="Transit" accent="lime" title={`Transit · ${placeLabel(t?.place, zip)}`} right={<ZipInput zip={zip} onZip={onZip} />}>
      {!enabled ? (
        <Empty>Transit isn't set up on this server (it needs a free Transitland API key, TRANSITLAND_API_KEY).</Empty>
      ) : !zip ? (
        <NeedZip what="transit alerts" zip={zip} onZip={onZip} />
      ) : !t ? (
        <Empty>{error ?? 'Loading…'}</Empty>
      ) : t.routesChecked === 0 ? (
        <Empty>No transit routes found within ~2 miles of {zip}.</Empty>
      ) : (
        <div>
          <div className="flex flex-wrap gap-1 border-b border-line px-3 py-1.5">
            {t.agencies.slice(0, 6).map((a) => (
              <span key={a.name} className="chip bg-ink-700 text-mist" title={`${a.routes} routes near ${zip}`}>
                {a.name}
              </span>
            ))}
          </div>
          {t.alerts.length === 0 ? (
            <div className="flex items-center gap-2 px-3 py-4 text-sm text-lime">
              <span className="h-2 w-2 rounded-full bg-lime" /> Good service: no active alerts on {t.routesChecked} nearby routes.
            </div>
          ) : (
            <div className="divide-y divide-line/60">
              {t.alerts.map((a) => (
                <div key={a.id} className="px-3 py-1.5 text-sm">
                  <div className="flex flex-wrap items-center gap-1">
                    {a.routes.slice(0, 6).map((name, k) => (
                      <span
                        key={name}
                        className="chip text-ink-950"
                        style={{ background: k === 0 && a.color ? a.color : 'var(--color-mist)', color: k === 0 && a.color ? '#fff' : undefined }}
                      >
                        {name}
                      </span>
                    ))}
                    {a.routes.length > 6 && <span className="text-[0.65rem] text-fog">+{a.routes.length - 6}</span>}
                    {a.effect && EFFECT[a.effect] && <span className={`chip ${a.severity === 'SEVERE' ? 'bg-red/20 text-red' : 'bg-amber/15 text-amber'}`}>{EFFECT[a.effect]}</span>}
                    <span className="ml-auto text-[0.62rem] text-fog">{a.agency}</span>
                  </div>
                  <div className="mt-0.5 line-clamp-2 text-mist" title={a.description ?? undefined}>
                    {a.url ? (
                      <a href={a.url} target="_blank" rel="noreferrer" className="hover:underline">
                        {a.header}
                      </a>
                    ) : (
                      a.header
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
