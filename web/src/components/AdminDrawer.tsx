import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { usePoll } from '../lib/hooks';
import { load, save } from '../lib/storage';
import { useStore } from '../lib/store';

interface AdminStatus {
  startgg: { enabled: boolean; requests: number; errors: number; rateLimited: number; lastError: string | null; lastOkAt: number | null; queue: number; tokens: number };
  luckystats: {
    enabled: boolean;
    state: string;
    tier: string;
    remainingHour: number | null;
    limitHour: number | null;
    remainingDay: number | null;
    limitDay: number | null;
    pausedUntil: number | null;
    batchSupported: boolean | null;
    lastError: string | null;
    warm: { done: number; total: number; running: boolean };
    calls: number;
    regionSlug: string | null;
  };
  redis: string;
  twitch: { enabled: boolean; lastError: string | null };
  nfl: { enabled: boolean; lastError: string | null };
  hubs: { key: string; kind: string; subscribers: number; status: { state: string; detail?: string }; sets: number; ratings: { done: number; total: number } | null }[];
}

export function useAdminStatus(on: boolean) {
  return usePoll<AdminStatus>(on ? '/api/admin/status' : null, 10_000);
}

/** Small LuckyStats quota gauge for the header in TO Mode. */
export function QuotaGauge() {
  const { data } = useAdminStatus(true);
  const ls = data?.luckystats;
  if (!ls?.enabled) return null;
  const hour = ls.remainingHour;
  const pct = hour != null && ls.limitHour ? hour / ls.limitHour : 1;
  const tone = ls.state === 'ok' ? (pct < 0.25 ? 'text-amber' : 'text-lime') : 'text-red';
  return (
    <span className={`num hidden items-center gap-1 text-[0.68rem] lg:flex ${tone}`} title={`LuckyStats ${ls.state} · ${ls.tier} tier · ${hour ?? '?'} / ${ls.limitHour ?? '?'} this hour · ${ls.remainingDay ?? '?'} today`}>
      LS {ls.state === 'ok' ? `${hour ?? '–'}/h` : ls.state}
    </span>
  );
}

export function AdminDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, error } = useAdminStatus(open);
  const slug = useStore((s) => s.slug);
  const needKey = useStore((s) => s.config?.adminKeyRequired);
  const [key, setKey] = useState(() => load<string>('bn:adminKey', ''));
  const [msg, setMsg] = useState<string | null>(null);

  const post = async (path: string) => {
    setMsg(null);
    const r = await fetch(`${path}?t=${encodeURIComponent(slug)}`, { method: 'POST', headers: key ? { 'x-admin-key': key } : {} });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? (j.started === false ? j.reason : 'Started.') : j.error ?? `HTTP ${r.status}`);
  };

  const ls = data?.luckystats;
  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          className="glass fixed bottom-0 right-0 top-0 z-40 w-full max-w-sm overflow-auto rounded-l-2xl p-4"
          initial={{ x: 400 }}
          animate={{ x: 0 }}
          exit={{ x: 400 }}
          transition={{ type: 'spring', stiffness: 300, damping: 32 }}
        >
          <div className="mb-3 flex items-center">
            <h2 className="panel-title text-sm text-snow">Sources &amp; quotas</h2>
            <button onClick={onClose} className="ml-auto rounded-md border border-line px-2 text-mist" aria-label="Close">
              ✕
            </button>
          </div>
          {error && <p className="text-sm text-red">{error}</p>}
          {data && (
            <div className="space-y-3 text-sm">
              <Row label="start.gg" state={!data.startgg.enabled ? 'disabled' : data.startgg.lastError && !data.startgg.lastOkAt ? 'down' : 'ok'}>
                {data.startgg.requests} req · {data.startgg.errors} err · {data.startgg.rateLimited} rate-limited · {data.startgg.tokens} tokens · queue {data.startgg.queue}
                {data.startgg.lastError && <div className="text-amber">Last error: {data.startgg.lastError}</div>}
              </Row>
              <Row label="LuckyStats" state={ls?.enabled ? ls.state : 'disabled'}>
                {ls?.enabled ? (
                  <>
                    <div>
                      Tier <b>{ls.tier}</b> · hour {ls.remainingHour ?? '?'} / {ls.limitHour ?? '?'} · day {ls.remainingDay ?? '?'} / {ls.limitDay ?? '?'} · {ls.calls} calls
                    </div>
                    <div>Batch lookups: {ls.batchSupported == null ? 'untested' : ls.batchSupported ? 'yes' : 'no (single ids)'}</div>
                    <div>Region PR: {ls.regionSlug ?? 'not set (LUCKYSTATS_REGION_SLUG)'}</div>
                    {ls.state === 'quota' && <div className="text-amber">LuckyStats quota reached, showing cached data.</div>}
                    {ls.pausedUntil && ls.pausedUntil > Date.now() && <div className="text-amber">Paused until {new Date(ls.pausedUntil).toLocaleTimeString()}</div>}
                    {ls.lastError && <div className="text-amber">{ls.lastError}</div>}
                    {ls.warm.total > 0 && (
                      <div>
                        Warm: {ls.warm.done}/{ls.warm.total} {ls.warm.running ? '(running)' : ''}
                      </div>
                    )}
                    <button className="mt-1 rounded-md border border-cyan/50 px-2 py-0.5 text-xs text-cyan hover:bg-cyan/10" onClick={() => post('/api/admin/luckystats/warm')}>
                      Warm LuckyStats cache for entrants
                    </button>
                  </>
                ) : (
                  'No LUCKYSTATS_API_KEY. Using our local Glicko-2 and start.gg H2H.'
                )}
              </Row>
              <Row label="Cache (Redis)" state={data.redis}>
                {data.redis === 'disabled' ? 'In-memory only (set REDIS_URL to persist across restarts).' : data.redis}
              </Row>
              <Row label="Twitch Helix" state={data.twitch.enabled ? (data.twitch.lastError ? 'degraded' : 'ok') : 'disabled'}>
                {data.twitch.enabled ? data.twitch.lastError ?? 'Live status + viewer counts on.' : 'Set TWITCH_CLIENT_ID/SECRET for live status and viewer counts.'}
              </Row>
              <Row label="NFL ticker" state={data.nfl.enabled ? (data.nfl.lastError ? 'degraded' : 'ok') : 'disabled'}>
                {data.nfl.lastError ?? 'ESPN public scoreboard (unofficial, best effort).'}
              </Row>
              <div>
                <div className="panel-title mb-1 text-[0.62rem] text-fog">Active trackers</div>
                {data.hubs.map((h) => (
                  <div key={h.key} className="text-xs text-mist">
                    {h.key} · {h.kind} · {h.subscribers} viewers · {h.sets} sets · {h.status.state}
                    {h.ratings ? ` · ratings ${h.ratings.done}/${h.ratings.total}` : ''}
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <button className="rounded-md border border-line px-2 py-0.5 text-xs text-mist hover:border-cyan" onClick={() => post('/api/admin/refresh')}>
                  Refresh bracket now
                </button>
              </div>
              {needKey && (
                <label className="block text-xs text-fog">
                  Admin key
                  <input
                    type="password"
                    value={key}
                    onChange={(e) => {
                      setKey(e.target.value);
                      save('bn:adminKey', e.target.value);
                    }}
                    className="mt-1 w-full rounded border border-line bg-ink-800 px-2 py-1 text-mist"
                  />
                </label>
              )}
              {msg && <p className="text-xs text-cyan">{msg}</p>}
            </div>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function Row({ label, state, children }: { label: string; state: string; children: React.ReactNode }) {
  const color = state === 'ok' ? 'bg-lime' : state === 'disabled' ? 'bg-ink-600' : state === 'degraded' || state === 'paused' || state === 'quota' ? 'bg-amber' : 'bg-red';
  return (
    <div className="rounded-xl border border-line bg-ink-850/60 p-2.5">
      <div className="mb-1 flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${color}`} />
        <span className="font-semibold text-snow">{label}</span>
        <span className="ml-auto text-[0.68rem] text-fog">{state}</span>
      </div>
      <div className="text-xs text-mist">{children}</div>
    </div>
  );
}
