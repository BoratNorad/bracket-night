// Small Leaflet map with a dark basemap, used by the weather / traffic / transit views.
// Leaflet is driven imperatively: callers get the map instance and add their own layers in effects.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

// Esri dark gray canvas (keyless). Labels are a separate layer, drawn above radar/traffic overlays.
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
const BASEMAP = `${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`;
const LABELS = `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`;
const BASEMAP_ATTR = 'Tiles © <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, © OpenStreetMap contributors';

export function useMiniMap(center: [number, number] | null, zoom: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const m = L.map(el, { zoomControl: false, attributionControl: true, scrollWheelZoom: 'center', zoomSnap: 0.5 });
    m.attributionControl.setPrefix('');
    L.tileLayer(BASEMAP, { attribution: BASEMAP_ATTR, maxZoom: 16 }).addTo(m);
    m.createPane('labels');
    const labels = m.getPane('labels')!;
    labels.style.zIndex = '450'; // above tile overlays (200) and vectors (400), below markers/tooltips
    labels.style.pointerEvents = 'none';
    L.tileLayer(LABELS, { pane: 'labels', maxZoom: 16 }).addTo(m);
    L.control.zoom({ position: 'topright' }).addTo(m);
    setMap(m);
    // Grid panels resize constantly; keep Leaflet's idea of its size in sync.
    const ro = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    ro.observe(el);
    return () => {
      ro.disconnect();
      m.remove();
      setMap(null);
    };
  }, []);

  useEffect(() => {
    if (map && center) map.setView(center, zoom, { animate: false });
  }, [map, center?.[0], center?.[1], zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ref, map };
}

/** Map container plus absolutely-positioned overlays (cards, legends) on top of it. */
export function MapFrame({ mapRef, children }: { mapRef: React.RefObject<HTMLDivElement>; children?: ReactNode }) {
  return (
    <div className="relative h-full min-h-[8rem] w-full overflow-hidden">
      <div ref={mapRef} className="minimap absolute inset-0" />
      {children}
    </div>
  );
}

/** A value that changes every `ms`, for cache-busting tile URLs on a schedule. */
export function useBucket(ms: number): number {
  const [b, setB] = useState(() => Math.floor(Date.now() / ms));
  useEffect(() => {
    const id = setInterval(() => setB(Math.floor(Date.now() / ms)), Math.min(ms, 30_000));
    return () => clearInterval(id);
  }, [ms]);
  return b;
}

export { L };
