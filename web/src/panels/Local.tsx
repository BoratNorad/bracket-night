// Around-the-venue views for the rotator: weather radar, traffic flow, and a transit status map near a ZIP code.
import { useEffect, useState } from 'react';
import { usePoll } from '../lib/hooks';
import { useStore } from '../lib/store';
import { Empty, Panel } from '../components/ui';
import { L, MapFrame, useBucket, useMiniMap } from '../components/MiniMap';

// ---- shapes returned by /api/local/* (mirrors server/services/local.ts) ----
interface Place {
  zip: string;
  name: string;
  lat: number;
  lon: number;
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
  at: [number, number] | null;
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
interface TransitLine {
  id: string;
  name: string;
  color: string;
  type: number;
  alert: boolean;
  coords: [number, number][][];
}
interface Transit {
  place: Place;
  lines?: TransitLine[];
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
const Overlay = ({ className = '', children }: { className?: string; children: React.ReactNode }) => (
  <div className={`pointer-events-auto absolute z-[500] rounded-xl border border-line bg-ink-950/80 shadow-lg backdrop-blur-sm ${className}`}>{children}</div>
);

/** Pin for the ZIP's center. */
function useZipPin(map: L.Map | null, place: Place | undefined) {
  useEffect(() => {
    if (!map || !place) return;
    const m = L.circleMarker([place.lat, place.lon], { radius: 5, color: '#22e4ff', weight: 2, fillColor: '#04060d', fillOpacity: 1 })
      .bindTooltip(`${place.name} ${place.zip}`)
      .addTo(map);
    return () => void m.remove();
  }, [map, place?.lat, place?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
}

// ---- Weather: animated NEXRAD radar (last 50 min) + conditions ----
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
  // Local wall time is in the string ("2026-12-03T19:00" or "...T19:00:00-05:00"); read the hour directly.
  const h = Number(iso.slice(11, 13));
  return `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`;
};
const r = (n: number | null | undefined) => (n == null ? '–' : Math.round(n));

// Iowa Environmental Mesonet NEXRAD composite: one layer per 10 minutes back, oldest first.
const RADAR_FRAMES = ['m50m', 'm40m', 'm30m', 'm20m', 'm10m', ''] as const;
const radarUrl = (f: string, bust: number) =>
  `https://mesonet.agron.iastate.edu/cache/tile.py/1.0.0/nexrad-n0q-900913${f ? `-${f}` : ''}/{z}/{x}/{y}.png?_=${bust}`;

function RadarLayer({ map }: { map: L.Map | null }) {
  const bust = useBucket(5 * 60_000);
  const [frame, setFrame] = useState(RADAR_FRAMES.length - 1);
  const [layers, setLayers] = useState<L.TileLayer[]>([]);
  useEffect(() => {
    if (!map) return;
    const ls = RADAR_FRAMES.map((f) =>
      L.tileLayer(radarUrl(f, bust), { opacity: 0, zIndex: 10, attribution: 'Radar: <a href="https://mesonet.agron.iastate.edu/">IEM</a> NEXRAD' }).addTo(map),
    );
    setLayers(ls);
    return () => ls.forEach((l) => l.remove());
  }, [map, bust]);
  useEffect(() => {
    layers.forEach((l, i) => l.setOpacity(i === frame ? 0.75 : 0));
  }, [layers, frame]);
  useEffect(() => {
    // Loop the frames, holding on "now" a little longer.
    const t = setTimeout(() => setFrame((f) => (f + 1) % RADAR_FRAMES.length), frame === RADAR_FRAMES.length - 1 ? 1800 : 550);
    return () => clearTimeout(t);
  }, [frame]);
  const label = RADAR_FRAMES[frame] ? `−${RADAR_FRAMES[frame].slice(1, -1)} min` : 'Now';
  return (
    <Overlay className="right-2 top-14 px-2 py-1">
      <div className="panel-title text-[0.55rem] text-fog">Radar</div>
      <div className="flex gap-0.5 pt-0.5">
        {RADAR_FRAMES.map((f, i) => (
          <span key={f || 'now'} className={`h-1 w-2.5 rounded-full ${i === frame ? 'bg-cyan' : 'bg-ink-600'}`} />
        ))}
      </div>
      <div className="num pt-0.5 text-[0.62rem] text-mist">{label}</div>
    </Overlay>
  );
}

export function WeatherPanel({ zip, onZip }: ZipProps) {
  const { data, error } = usePoll<Weather>(zip ? `/api/local/weather?zip=${zip}` : null, 10 * 60_000);
  const w = data?.place.zip === zip ? data : null;
  const now = w ? wmo(w.now.code, w.now.isDay) : null;
  return (
    <Panel name="Weather" accent="cyan" title={`Weather · ${placeLabel(w?.place, zip)}`} right={<ZipInput zip={zip} onZip={onZip} />} bare>
      {!zip ? (
        <NeedZip what="the weather" zip={zip} onZip={onZip} />
      ) : !w || !now ? (
        <Empty>{error ?? 'Loading…'}</Empty>
      ) : (
        <WeatherMap w={w} now={now} />
      )}
    </Panel>
  );
}

function WeatherMap({ w, now }: { w: Weather; now: { icon: string; text: string } }) {
  const { ref, map } = useMiniMap([w.place.lat, w.place.lon], 8);
  useZipPin(map, w.place);
  return (
    <MapFrame mapRef={ref}>
      <RadarLayer map={map} />
      <Overlay className="left-2 top-2 flex items-center gap-2 px-2.5 py-1.5">
        <span className="text-3xl leading-none">{now.icon}</span>
        <div>
          <div className="num text-2xl font-bold leading-none text-snow">{r(w.now.temp)}°</div>
          <div className="text-[0.7rem] text-mist">{now.text}</div>
        </div>
        <div className="ml-1 border-l border-line pl-2 text-[0.65rem] leading-snug text-fog">
          <div>Feels {r(w.now.feels)}°</div>
          <div>Wind {r(w.now.wind)} mph</div>
          {w.today && (
            <div>
              H {r(w.today.hi)}° · L {r(w.today.lo)}°
            </div>
          )}
        </div>
      </Overlay>
      <Overlay className="inset-x-2 bottom-5 flex justify-between gap-1 px-1.5 py-1">
        {w.hours.slice(1, 8).map((h) => {
          const c = wmo(h.code);
          return (
            <div key={h.time} className="min-w-0 flex-1 text-center">
              <div className="text-[0.58rem] text-fog">{hourLabel(h.time)}</div>
              <div className="text-sm leading-tight" title={c.text}>
                {c.icon}
              </div>
              <div className="num text-[0.68rem] text-snow">{r(h.temp)}°</div>
              <div className={`num text-[0.55rem] ${h.pop && h.pop >= 40 ? 'text-cyan' : 'text-fog'}`}>{h.pop ?? 0}%</div>
            </div>
          );
        })}
      </Overlay>
    </MapFrame>
  );
}

// ---- Traffic: TomTom flow tiles (proxied) + incident markers ----
const SEV_COLOR: Record<TrafficIncident['severity'], string> = {
  closure: '#ff4d5e',
  major: '#ff4d5e',
  moderate: '#ffb547',
  minor: '#b6ff3b',
  unknown: '#8a98b8',
};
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
      bare
      right={
        <>
          {zip && (
            <a href={mapLink} target="_blank" rel="noreferrer" className="hidden h-6 items-center rounded-md border border-line px-1.5 text-[0.7rem] text-mist hover:border-cyan/50 @xs:flex" title="Open in Google Maps">
              ↗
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
      ) : (
        <TrafficMap t={t} />
      )}
    </Panel>
  );
}

function TrafficMap({ t }: { t: Traffic }) {
  const { ref, map } = useMiniMap([t.place.lat, t.place.lon], 11.5);
  const bust = useBucket(2 * 60_000);
  useZipPin(map, t.place);
  useEffect(() => {
    if (!map) return;
    const flow = L.tileLayer(`/api/tiles/traffic/{z}/{x}/{y}.png?_=${bust}`, { zIndex: 10, opacity: 0.95, minZoom: 3, maxZoom: 18, attribution: 'Traffic © TomTom' }).addTo(map);
    return () => void flow.remove();
  }, [map, bust]);
  useEffect(() => {
    if (!map) return;
    const group = L.layerGroup(
      t.incidents
        .filter((i) => i.at)
        .map((i) =>
          L.circleMarker(i.at!, { radius: i.severity === 'closure' || i.severity === 'major' ? 7 : 5, color: '#04060d', weight: 1.5, fillColor: SEV_COLOR[i.severity], fillOpacity: 0.95 }).bindTooltip(
            `<b>${i.kind}</b>${i.road ? ` · ${i.road}` : ''}${i.delayMin ? ` · +${i.delayMin} min` : ''}<br/>${i.description}`,
          ),
        ),
    ).addTo(map);
    return () => void group.remove();
  }, [map, t]);
  const worst = t.incidents.slice(0, 3);
  return (
    <MapFrame mapRef={ref}>
      <Overlay className="left-2 top-2 px-2 py-1 text-[0.62rem] text-fog">
        <div className="flex items-center gap-1.5">
          <span className="h-1.5 w-4 rounded-full bg-[#30d158]" /> free
          <span className="h-1.5 w-4 rounded-full bg-[#ffb547]" /> slow
          <span className="h-1.5 w-4 rounded-full bg-[#ff4d5e]" /> jammed
        </div>
        <div className="mt-0.5 text-mist">{t.total ? `${t.total} incident${t.total === 1 ? '' : 's'} nearby` : 'No incidents nearby'}</div>
      </Overlay>
      {worst.length > 0 && (
        <Overlay className="inset-x-2 bottom-5 divide-y divide-line/60">
          {worst.map((i) => (
            <div key={i.id} className="flex items-center gap-2 px-2 py-1 text-[0.72rem]">
              <span className={`chip shrink-0 ${SEV_STYLE[i.severity]}`}>{i.kind}</span>
              <span className="min-w-0 flex-1 truncate text-snow">
                {i.road && <b className="mr-1">{i.road}</b>}
                {i.from && i.to ? `${i.from} → ${i.to}` : i.from ?? i.to ?? i.description}
              </span>
              {i.delayMin != null && <span className="num shrink-0 text-amber">+{i.delayMin}m</span>}
            </div>
          ))}
        </Overlay>
      )}
    </MapFrame>
  );
}

// ---- Transit: nearby routes drawn in their colors, routes with alerts highlighted ----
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
    <Panel name="Transit" accent="lime" title={`Transit · ${placeLabel(t?.place, zip)}`} right={<ZipInput zip={zip} onZip={onZip} />} bare>
      {!enabled ? (
        <Empty>Transit isn't set up on this server (it needs a free Transitland API key, TRANSITLAND_API_KEY).</Empty>
      ) : !zip ? (
        <NeedZip what="transit alerts" zip={zip} onZip={onZip} />
      ) : !t ? (
        <Empty>{error ?? 'Loading…'}</Empty>
      ) : t.routesChecked === 0 ? (
        <Empty>No transit routes found within ~2 miles of {zip}.</Empty>
      ) : (
        <TransitMap t={t} />
      )}
    </Panel>
  );
}

function TransitMap({ t }: { t: Transit }) {
  const { ref, map } = useMiniMap([t.place.lat, t.place.lon], 13);
  useZipPin(map, t.place);
  useEffect(() => {
    if (!map) return;
    const lines = t.lines ?? [];
    // Rail first (underneath), buses on top; routes with alerts get a glow and full opacity.
    const order = [...lines].sort((a, b) => Number(a.alert) - Number(b.alert) || (a.type === 3 ? 1 : 0) - (b.type === 3 ? 1 : 0));
    const layers: L.Layer[] = [];
    for (const l of order) {
      const rail = l.type !== 3;
      if (l.alert) layers.push(L.polyline(l.coords, { color: '#ffb547', weight: rail ? 11 : 8, opacity: 0.35, interactive: false }));
      layers.push(
        L.polyline(l.coords, { color: l.color, weight: rail ? 4.5 : 2.5, opacity: l.alert ? 1 : rail ? 0.85 : 0.45, dashArray: l.alert ? '6 5' : undefined }).bindTooltip(
          `${l.name}${l.alert ? ' · alert' : ''}`,
          { sticky: true },
        ),
      );
    }
    const group = L.layerGroup(layers).addTo(map);
    return () => void group.remove();
  }, [map, t]);
  return (
    <MapFrame mapRef={ref}>
      <Overlay className="left-2 top-2 px-2 py-1">
        {t.alerts.length === 0 ? (
          <div className="flex items-center gap-1.5 text-[0.72rem] text-lime">
            <span className="h-2 w-2 rounded-full bg-lime" /> Good service on {t.routesChecked} routes
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[0.72rem] text-amber">
            <span className="live-dot h-2 w-2 rounded-full bg-amber" /> {t.alerts.length} active alert{t.alerts.length === 1 ? '' : 's'}
          </div>
        )}
        <div className="mt-0.5 max-w-[14rem] truncate text-[0.6rem] text-fog">{t.agencies.slice(0, 3).map((a) => a.name).join(' · ')}</div>
      </Overlay>
      {t.alerts.length > 0 && (
        <Overlay className="inset-x-2 bottom-5 max-h-[40%] divide-y divide-line/60 overflow-auto">
          {t.alerts.map((a) => (
            <div key={a.id} className="px-2 py-1 text-[0.72rem]">
              <div className="flex flex-wrap items-center gap-1">
                {a.routes.slice(0, 5).map((name, k) => (
                  <span key={name} className="chip text-snow" style={{ background: k === 0 && a.color ? a.color : 'var(--color-ink-600)' }}>
                    {name}
                  </span>
                ))}
                {a.routes.length > 5 && <span className="text-[0.6rem] text-fog">+{a.routes.length - 5}</span>}
                {a.effect && EFFECT[a.effect] && <span className={`chip ${a.severity === 'SEVERE' ? 'bg-red/20 text-red' : 'bg-amber/15 text-amber'}`}>{EFFECT[a.effect]}</span>}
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
        </Overlay>
      )}
    </MapFrame>
  );
}
