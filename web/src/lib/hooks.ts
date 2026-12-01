import { useEffect, useRef, useState } from 'react';
import type { Patch, Snapshot, SourceStatus } from '../../../shared/model';
import { serverNow, useStore } from './store';

/** Opens the SSE stream for the current slug and keeps the store in sync. */
export function useTournamentStream() {
  const slug = useStore((s) => s.slug);
  const { applySnapshot, applyPatch, setConn, setStatus, tick } = useStore.getState();

  useEffect(() => {
    if (!slug) {
      setConn('idle');
      return;
    }
    let es: EventSource | null = null;
    let cancelled = false;
    const qs = `t=${encodeURIComponent(slug)}`;
    setConn('connecting');
    // Prefetch once with fetch() so we can show real error messages (EventSource hides them).
    fetch(`/api/tournament?${qs}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
        if (cancelled) return;
        applySnapshot(body as Snapshot);
        es = new EventSource(`/api/stream?${qs}`);
        es.addEventListener('snapshot', (e) => applySnapshot(JSON.parse((e as MessageEvent).data)));
        es.addEventListener('patch', (e) => applyPatch(JSON.parse((e as MessageEvent).data) as Patch));
        es.addEventListener('tick', (e) => tick(JSON.parse((e as MessageEvent).data).now));
        es.addEventListener('status', (e) => setStatus(JSON.parse((e as MessageEvent).data) as SourceStatus));
        es.onopen = () => setConn('live');
        es.onerror = () => setConn(es?.readyState === EventSource.CLOSED ? 'error' : 'reconnecting', 'Connection lost, retrying…');
      })
      .catch((e: Error) => {
        if (!cancelled) setConn('error', e.message);
      });
    return () => {
      cancelled = true;
      es?.close();
    };
  }, [slug, applySnapshot, applyPatch, setConn, setStatus, tick]);
}

/** Re-renders every `ms` and returns the server-clock now. */
export function useNow(ms = 1000): number {
  const clock = useStore((s) => s.clock);
  const [, force] = useState(0);
  useEffect(() => {
    const id = setInterval(() => force((x) => x + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
  return serverNow(clock);
}

export function useMediaQuery(q: string): boolean {
  const [m, setM] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(q).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    on();
    return () => mq.removeEventListener('change', on);
  }, [q]);
  return m;
}

/** Polls a JSON endpoint while mounted. */
export function usePoll<T>(url: string | null, ms: number): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef(url);
  urlRef.current = url;
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const run = () =>
      fetch(url)
        .then(async (r) => {
          const j = await r.json();
          if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
          if (alive && urlRef.current === url) {
            setData(j as T);
            setError(null);
          }
        })
        .catch((e: Error) => alive && setError(e.message));
    run();
    const id = setInterval(run, ms);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [url, ms]);
  return { data, error };
}

export const fmtDuration = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

export const fmtClock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
