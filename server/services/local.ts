// "Around the venue" data by US ZIP code: weather, traffic incidents, transit alerts.
// ZIP → lat/lon: Zippopotam.us (no key). Weather: Open-Meteo (no key).
// Traffic: TomTom Incident Details v5 (TOMTOM_API_KEY). Transit: Transitland v2 REST (TRANSITLAND_API_KEY).
// Everything is cached in memory and fails soft: a dead upstream returns the last good answer.
import { log } from '../lib/log.js';

export const isZip = (s: string) => /^\d{5}$/.test(s);

export interface Place {
  zip: string;
  name: string; // "Boston, MA"
  lat: number;
  lon: number;
}

export interface Weather {
  place: Place;
  now: { temp: number; feels: number; code: number; wind: number; precip: number; isDay: boolean };
  hours: { time: string; temp: number; pop: number | null; code: number }[];
  today: { hi: number; lo: number; sunset: string | null } | null;
  fetchedAt: number;
}

export interface TrafficIncident {
  id: string;
  kind: string; // "Accident", "Jam", "Road closed"…
  severity: 'minor' | 'moderate' | 'major' | 'closure' | 'unknown';
  description: string;
  road: string | null; // "I-93"
  from: string | null;
  to: string | null;
  delayMin: number | null;
  lengthKm: number | null;
  at: [number, number] | null; // [lat, lon] of the incident's start, for the map
}
export interface Traffic {
  place: Place;
  incidents: TrafficIncident[];
  total: number;
  fetchedAt: number;
}

export interface TransitAlert {
  id: string;
  agency: string;
  routes: string[]; // short names, e.g. ["Red", "39"]
  color: string | null; // first route's color, "#da291c"
  header: string;
  description: string | null;
  effect: string | null; // "DETOUR", "REDUCED_SERVICE"…
  severity: string | null;
  url: string | null;
}
export interface TransitLine {
  id: string;
  name: string;
  color: string;
  type: number; // GTFS route_type: 0 tram, 1 subway, 2 rail, 3 bus, 4 ferry…
  alert: boolean;
  coords: [number, number][][]; // [lat, lon] polylines, simplified
}
export interface Transit {
  place: Place;
  lines: TransitLine[];
  agencies: { name: string; routes: number }[];
  alerts: TransitAlert[];
  routesChecked: number;
  fetchedAt: number;
}

type Any = Record<string, any>;

const TOMTOM_KIND: Record<number, string> = {
  0: 'Incident',
  1: 'Accident',
  2: 'Fog',
  3: 'Dangerous conditions',
  4: 'Rain',
  5: 'Ice',
  6: 'Jam',
  7: 'Lane closed',
  8: 'Road closed',
  9: 'Road works',
  10: 'Wind',
  11: 'Flooding',
  14: 'Broken-down vehicle',
};
const TOMTOM_SEVERITY: Record<number, TrafficIncident['severity']> = { 0: 'unknown', 1: 'minor', 2: 'moderate', 3: 'major', 4: 'closure' };
const SEVERITY_RANK: Record<TrafficIncident['severity'], number> = { closure: 4, major: 3, moderate: 2, minor: 1, unknown: 0 };

/** NWS gives text ("Mostly Sunny", "Chance Rain Showers"); map it onto the WMO codes the client draws. */
export function nwsCode(text: string | undefined): number {
  const t = (text ?? '').toLowerCase();
  if (t.includes('thunder')) return 95;
  if (t.includes('freezing') || t.includes('sleet') || t.includes('ice')) return 66;
  if (t.includes('snow') || t.includes('flurr') || t.includes('blizzard')) return 73;
  if (t.includes('shower')) return 80;
  if (t.includes('drizzle')) return 51;
  if (t.includes('rain')) return 63;
  if (t.includes('fog') || t.includes('haze') || t.includes('smoke')) return 45;
  if (t.includes('mostly cloudy') || t.includes('overcast') || t === 'cloudy') return 3;
  if (t.includes('partly')) return 2;
  if (t.includes('mostly sunny') || t.includes('mostly clear')) return 1;
  if (t.includes('sunny') || t.includes('clear') || t.includes('fair')) return 0;
  if (t.includes('cloud')) return 3;
  return 2;
}

/** NWS wind chill (°F, mph); only defined at ≤ 50 °F with wind over 3 mph. */
export function windChill(tempF: number, mph: number): number {
  if (tempF > 50 || mph <= 3) return tempF;
  const v = Math.pow(mph, 0.16);
  return Math.round(35.74 + 0.6215 * tempF - 35.75 * v + 0.4275 * tempF * v);
}

class TtlMap<V> {
  private m = new Map<string, { at: number; ttl: number; v: V }>();
  private inflight = new Map<string, Promise<V>>();
  constructor(private max = 300) {}
  async get(key: string, ttl: number, load: (stale: V | undefined) => Promise<V>): Promise<V> {
    const hit = this.m.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) return hit.v;
    const running = this.inflight.get(key);
    if (running) return running;
    const p = load(hit?.v)
      .then((v) => {
        if (this.m.size >= this.max) this.m.delete(this.m.keys().next().value!);
        this.m.set(key, { at: Date.now(), ttl, v });
        return v;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}

async function getJson(url: string, init: RequestInit = {}): Promise<Any> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(9000) });
  if (res.status === 404) throw Object.assign(new Error('Not found'), { statusCode: 404 });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Any;
}

const english = (t: Any[] | null | undefined): string | null => {
  if (!Array.isArray(t) || !t.length) return null;
  const hit = t.find((x) => !x.language || /^en/i.test(x.language)) ?? t[0];
  return typeof hit?.text === 'string' && hit.text.trim() ? hit.text.trim() : null;
};

export class LocalService {
  private places = new TtlMap<Place>(2000);
  private weathers = new TtlMap<Weather>();
  private traffics = new TtlMap<Traffic>();
  private transits = new TtlMap<Transit>();
  lastError: string | null = null;

  constructor(
    private tomtomKey: string,
    private transitlandKey: string,
  ) {}

  get trafficEnabled() {
    return Boolean(this.tomtomKey);
  }
  get transitEnabled() {
    return Boolean(this.transitlandKey);
  }

  place(zip: string): Promise<Place> {
    return this.places.get(zip, 30 * 86_400_000, async () => {
      const j = await getJson(`https://api.zippopotam.us/us/${zip}`).catch((e) => {
        if (e.statusCode === 404) throw Object.assign(new Error(`ZIP ${zip} not found`), { statusCode: 404 });
        throw e;
      });
      const p = j.places?.[0];
      if (!p) throw Object.assign(new Error(`ZIP ${zip} not found`), { statusCode: 404 });
      return { zip, name: `${p['place name']}, ${p['state abbreviation']}`, lat: Number(p.latitude), lon: Number(p.longitude) };
    });
  }

  async weather(zip: string): Promise<Weather> {
    const place = await this.place(zip);
    return this.weathers.get(zip, 10 * 60_000, (stale) =>
      this.soft(stale, 'weather', async () => {
        try {
          return await this.openMeteo(place);
        } catch (e) {
          // Open-Meteo's free tier is per IP, and cloud hosts share IPs, so it can 429 us. NWS is the US fallback.
          log.info('open-meteo failed, trying NWS', { msg: (e as Error).message });
          return await this.nws(place);
        }
      }),
    );
  }

  private async openMeteo(place: Place): Promise<Weather> {
    const q = new URLSearchParams({
      latitude: String(place.lat),
      longitude: String(place.lon),
      current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation,is_day',
      hourly: 'temperature_2m,precipitation_probability,weather_code',
      daily: 'temperature_2m_max,temperature_2m_min,sunset',
      forecast_hours: '8',
      forecast_days: '1',
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
      precipitation_unit: 'inch',
      timezone: 'auto',
    });
    const j = await getJson(`https://api.open-meteo.com/v1/forecast?${q}`);
    const c = j.current ?? {};
    const h = j.hourly ?? {};
    const d = j.daily ?? {};
    return {
      place,
      now: {
        temp: c.temperature_2m,
        feels: c.apparent_temperature,
        code: c.weather_code,
        wind: c.wind_speed_10m,
        precip: c.precipitation,
        isDay: c.is_day === 1,
      },
      hours: (h.time ?? []).map((t: string, i: number) => ({
        time: t,
        temp: h.temperature_2m?.[i],
        pop: h.precipitation_probability?.[i] ?? null,
        code: h.weather_code?.[i],
      })),
      today: d.time?.length ? { hi: d.temperature_2m_max?.[0], lo: d.temperature_2m_min?.[0], sunset: d.sunset?.[0] ?? null } : null,
      fetchedAt: Date.now(),
    };
  }

  /** National Weather Service (US only, no key; asks for a descriptive User-Agent). */
  private async nws(place: Place): Promise<Weather> {
    const headers = { 'User-Agent': 'bracket-night (tournament dashboard weather panel)', Accept: 'application/geo+json' };
    const pt = await getJson(`https://api.weather.gov/points/${place.lat.toFixed(4)},${place.lon.toFixed(4)}`, { headers });
    const [hourly, daily] = await Promise.all([
      getJson(pt.properties.forecastHourly, { headers }),
      getJson(pt.properties.forecast, { headers }).catch(() => null),
    ]);
    const periods: Any[] = (hourly.properties?.periods ?? []).slice(0, 8);
    if (!periods.length) throw new Error('NWS returned no forecast');
    const first = periods[0];
    const wind = Number(String(first.windSpeed ?? '').match(/\d+/)?.[0] ?? 0);
    const days: Any[] = daily?.properties?.periods ?? [];
    const hi = days.find((p) => p.isDaytime)?.temperature;
    const lo = days.find((p) => !p.isDaytime)?.temperature;
    return {
      place,
      now: {
        temp: first.temperature,
        feels: windChill(first.temperature, wind),
        code: nwsCode(first.shortForecast),
        wind,
        precip: 0,
        isDay: Boolean(first.isDaytime),
      },
      hours: periods.map((p) => ({
        time: p.startTime, // local wall time with offset: "2026-12-03T15:00:00-05:00"
        temp: p.temperature,
        pop: p.probabilityOfPrecipitation?.value ?? null,
        code: nwsCode(p.shortForecast),
      })),
      today: hi != null || lo != null ? { hi: hi ?? first.temperature, lo: lo ?? first.temperature, sunset: null } : null,
      fetchedAt: Date.now(),
    };
  }

  async traffic(zip: string): Promise<Traffic> {
    if (!this.tomtomKey) throw Object.assign(new Error('Traffic needs TOMTOM_API_KEY on the server'), { statusCode: 503 });
    const place = await this.place(zip);
    return this.traffics.get(zip, 3 * 60_000, (stale) =>
      this.soft(stale, 'traffic', async () => {
        // ~25 km box around the ZIP centroid (TomTom allows up to 10,000 km²).
        const dLat = 0.12;
        const dLon = dLat / Math.cos((place.lat * Math.PI) / 180);
        const bbox = [place.lon - dLon, place.lat - dLat, place.lon + dLon, place.lat + dLat].map((n) => n.toFixed(5)).join(',');
        const fields = '{incidents{geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},from,to,length,delay,roadNumbers}}}';
        const q = new URLSearchParams({ key: this.tomtomKey, bbox, fields, language: 'en-US', timeValidityFilter: 'present' });
        const j = await getJson(`https://api.tomtom.com/traffic/services/5/incidentDetails?${q}`, { headers: { 'Accept-Encoding': 'gzip' } });
        const incidents: TrafficIncident[] = (j.incidents ?? [])
          .filter(Boolean)
          .map((x: Any): TrafficIncident => {
            const p = x.properties ?? {};
            return {
              id: String(p.id ?? Math.random()),
              kind: TOMTOM_KIND[p.iconCategory] ?? 'Incident',
              severity: TOMTOM_SEVERITY[p.magnitudeOfDelay] ?? 'unknown',
              description: (p.events ?? []).map((e: Any) => e.description).filter(Boolean).join(' · ') || TOMTOM_KIND[p.iconCategory] || 'Incident',
              road: p.roadNumbers?.[0] ?? null,
              from: p.from ?? null,
              to: p.to ?? null,
              delayMin: typeof p.delay === 'number' && p.delay > 0 ? Math.round(p.delay / 60) : null,
              lengthKm: typeof p.length === 'number' ? Math.round(p.length / 100) / 10 : null,
              at: firstPoint(x.geometry),
            };
          });
        incidents.sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || (b.delayMin ?? 0) - (a.delayMin ?? 0));
        return { place, incidents: incidents.slice(0, 25), total: incidents.length, fetchedAt: Date.now() };
      }),
    );
  }

  async transit(zip: string): Promise<Transit> {
    if (!this.transitlandKey) throw Object.assign(new Error('Transit needs TRANSITLAND_API_KEY on the server'), { statusCode: 503 });
    const place = await this.place(zip);
    return this.transits.get(zip, 3 * 60_000, (stale) =>
      this.soft(stale, 'transit', async () => {
        const q = new URLSearchParams({
          lat: String(place.lat),
          lon: String(place.lon),
          radius: '3000', // meters
          include_alerts: 'true',
          include_geometry: 'true',
          limit: '100',
          apikey: this.transitlandKey,
        });
        const j = await getJson(`https://transit.land/api/v2/rest/routes?${q}`, { headers: { apikey: this.transitlandKey } });
        const routes: Any[] = j.routes ?? [];
        const now = Date.now() / 1000;
        const active = (a: Any) =>
          !Array.isArray(a.active_period) || !a.active_period.length || a.active_period.some((p: Any) => (!p.start || p.start <= now) && (!p.end || p.end >= now));
        const byKey = new Map<string, TransitAlert>();
        const lines: TransitLine[] = [];
        const agencies = new Map<string, number>();
        const add = (a: Any, agency: string, route: Any | null) => {
          const header = english(a.header_text) ?? english(a.description_text);
          if (!header || !active(a)) return;
          const key = `${agency}|${header}`;
          const name = route ? route.route_short_name || route.route_long_name : null;
          const cur = byKey.get(key);
          if (cur) {
            if (name && !cur.routes.includes(name)) cur.routes.push(name);
            return;
          }
          byKey.set(key, {
            id: key,
            agency,
            routes: name ? [name] : [],
            color: route?.route_color ? `#${String(route.route_color).replace('#', '')}` : null,
            header,
            description: english(a.description_text),
            effect: a.effect ?? null,
            severity: a.severity_level ?? null,
            url: english(a.url),
          });
        };
        for (const r of routes) {
          const agency = r.agency?.agency_name ?? 'Transit';
          agencies.set(agency, (agencies.get(agency) ?? 0) + 1);
          for (const a of r.alerts ?? []) add(a, agency, r);
          for (const a of r.agency?.alerts ?? []) add(a, agency, null);
          const coords = simplifyGeometry(r.geometry);
          if (coords.length)
            lines.push({
              id: String(r.onestop_id ?? r.id),
              name: r.route_short_name || r.route_long_name || '',
              color: r.route_color ? `#${String(r.route_color).replace('#', '')}` : '#8a98b8',
              type: Number(r.route_type ?? 3),
              alert: (r.alerts ?? []).some((a: Any) => active(a)),
              coords,
            });
        }
        const rank = (s: string | null) => (s === 'SEVERE' ? 2 : s === 'WARNING' ? 1 : 0);
        const alerts = [...byKey.values()].sort((a, b) => rank(b.severity) - rank(a.severity) || b.routes.length - a.routes.length);
        return {
          place,
          lines,
          agencies: [...agencies.entries()].map(([name, n]) => ({ name, routes: n })).sort((a, b) => b.routes - a.routes),
          alerts: alerts.slice(0, 30),
          routesChecked: routes.length,
          fetchedAt: Date.now(),
        };
      }),
    );
  }

  private tiles = new Map<string, { at: number; body: Buffer; type: string }>();

  /** TomTom traffic-flow raster tile, proxied and cached for 2 minutes. */
  async trafficTile(z: number, x: number, y: number): Promise<{ body: Buffer; type: string }> {
    if (!this.tomtomKey) throw Object.assign(new Error('Traffic needs TOMTOM_API_KEY on the server'), { statusCode: 503 });
    const key = `${z}/${x}/${y}`;
    const hit = this.tiles.get(key);
    if (hit && Date.now() - hit.at < 120_000) return hit;
    const res = await fetch(`https://api.tomtom.com/traffic/map/4/tile/flow/relative0-dark/${key}.png?key=${encodeURIComponent(this.tomtomKey)}&thickness=6`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      if (hit) return hit;
      // TomTom's error text says what's wrong (bad style, key lacks the product…); never echo the key.
      const why = (await res.text().catch(() => '')).replace(this.tomtomKey, '***').replace(/\s+/g, ' ').slice(0, 200);
      throw Object.assign(new Error(`TomTom tile ${res.status}: ${why}`), { statusCode: 502 });
    }
    const v = { at: Date.now(), body: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') ?? 'image/png' };
    if (this.tiles.size >= 800) this.tiles.delete(this.tiles.keys().next().value!);
    this.tiles.set(key, v);
    return v;
  }

  private async soft<V>(stale: V | undefined, what: string, run: () => Promise<V>): Promise<V> {
    try {
      const v = await run();
      this.lastError = null;
      return v;
    } catch (e) {
      this.lastError = `${what}: ${(e as Error).message}`;
      log.warn('local fetch failed', { what, msg: (e as Error).message });
      if (stale) return stale;
      throw e;
    }
  }
}

/** First [lat, lon] of a GeoJSON Point / LineString / MultiLineString (GeoJSON order is [lon, lat]). */
export function firstPoint(g: Any | null | undefined): [number, number] | null {
  let c: unknown = g?.coordinates;
  while (Array.isArray(c) && Array.isArray(c[0])) c = c[0];
  return Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number' ? [c[1], c[0]] : null;
}

/** GeoJSON LineString/MultiLineString → [lat, lon] polylines, ≤ 120 points each, 5 decimals. */
export function simplifyGeometry(g: Any | null | undefined): [number, number][][] {
  if (!g?.coordinates) return [];
  const parts: number[][][] = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  const round = (n: number) => Math.round(n * 1e5) / 1e5;
  return parts
    .filter((line) => Array.isArray(line) && line.length >= 2)
    .map((line) => {
      const step = Math.max(1, Math.ceil(line.length / 120));
      const kept = line.filter((_, i) => i % step === 0 || i === line.length - 1);
      return kept.map(([lon, lat]) => [round(lat), round(lon)] as [number, number]);
    });
}
