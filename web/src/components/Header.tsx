import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { parseTournamentSlug } from '../../../shared/model';
import { encodeShare, PANEL_CATALOG, presetLayout, PRESETS, reconcile, SCORE_LEAGUES, type PresetId } from '../lib/layout';
import { normalizeChannel, useStore } from '../lib/store';
import { PRIME_VIDEO_CHANNEL } from '../lib/twitch';
import { QuotaGauge } from './AdminDrawer';

export function Logo({ big = false }: { big?: boolean }) {
  return (
    <div className="flex select-none items-center gap-2">
      <svg viewBox="0 0 32 32" className={big ? 'h-12 w-12' : 'h-7 w-7'} aria-hidden>
        <rect width="32" height="32" rx="7" fill="#0b1228" stroke="rgba(34,228,255,0.4)" />
        <path d="M6 8h7v6h6v4h-6v6H6v-3h4v-4H6zm20 0v16h-3V8z" fill="#22e4ff" />
        <circle cx="24.5" cy="16" r="2.5" fill="#ff2fb4" />
      </svg>
      <div className={`font-display font-bold leading-none tracking-[0.18em] ${big ? 'text-4xl sm:text-5xl' : 'text-sm'}`}>
        <span className="text-snow">BRACKET</span> <span className="bg-gradient-to-r from-cyan to-magenta bg-clip-text text-transparent">NIGHT</span>
      </div>
    </div>
  );
}

export function TournamentInput({ autoFocus = false, onDone }: { autoFocus?: boolean; onDone?: () => void }) {
  const setSlug = useStore((s) => s.setSlug);
  const [v, setV] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const submit = () => {
    const slug = parseTournamentSlug(v);
    if (!slug) return setErr('Paste a start.gg tournament URL or slug');
    setErr(null);
    setSlug(slug);
    setV('');
    onDone?.();
  };
  return (
    <form
      className="flex w-full items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <input
        autoFocus={autoFocus}
        value={v}
        onChange={(e) => setV(e.target.value)}
        placeholder="start.gg/tournament/…"
        aria-label="Tournament URL or slug"
        className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-ink-850 px-3 text-sm text-snow placeholder:text-fog/70"
      />
      <button className="h-9 rounded-lg bg-cyan px-3 text-sm font-semibold text-ink-950 hover:brightness-110">Load</button>
      {err && <span className="text-xs text-red">{err}</span>}
    </form>
  );
}

export function Header({ onAdmin, layoutForShare }: { onAdmin: () => void; layoutForShare: () => { i: string; x: number; y: number; w: number; h: number }[] }) {
  const snap = useStore((s) => s.snap);
  const conn = useStore((s) => s.conn);
  const error = useStore((s) => s.error);
  const slug = useStore((s) => s.slug);
  const preset = useStore((s) => s.preset);
  const setPreset = useStore((s) => s.setPreset);
  const streams = useStore((s) => s.streams);
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const setSlug = useStore((s) => s.setSlug);
  const [menu, setMenu] = useState<null | 'stream' | 'event' | 'more' | 'panel'>(null);
  const [copied, setCopied] = useState(false);

  const share = async () => {
    const qs = encodeShare({ t: slug, p: preset, streams, layout: layoutForShare() });
    const url = `${location.origin}${location.pathname}?${qs}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt('Copy this link', url);
    }
  };

  const dot = conn === 'live' ? 'bg-lime' : conn === 'error' ? 'bg-red' : 'bg-amber live-dot';
  return (
    <header className="relative z-30 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-ink-900/80 px-3 py-2 backdrop-blur">
      <button onClick={() => setSlug('')} title="Home" className="shrink-0">
        <Logo />
      </button>
      <div className="relative min-w-0 flex-1 basis-48">
        <button onClick={() => setMenu(menu === 'event' ? null : 'event')} className="flex max-w-full items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-ink-700/60">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} title={error ?? conn} />
          <span className="min-w-0">
            <span className="block truncate font-display text-sm font-semibold text-snow">{snap?.tournament.name ?? (slug === 'demo' ? 'Demo' : slug || 'No tournament')}</span>
            <span className="block truncate text-[0.68rem] text-fog">
              {snap ? `${snap.event.name} · ${snap.event.numEntrants ?? '?'} entrants` : conn === 'error' ? error : 'Connecting…'}
            </span>
          </span>
          {snap?.source === 'demo' && <span className="chip shrink-0 bg-violet/25 text-violet">Demo ×{snap.clockRate}</span>}
        </button>
        <Popover open={menu === 'event'} onClose={() => setMenu(null)}>
          <div className="w-[min(92vw,26rem)] space-y-2 p-3">
            <TournamentInput autoFocus onDone={() => setMenu(null)} />
            <div className="flex flex-wrap gap-2 text-xs">
              <button className="rounded-md border border-violet/50 px-2 py-1 text-violet hover:bg-violet/10" onClick={() => (setSlug('demo'), setMenu(null))}>
                Run demo replay
              </button>
              {snap && snap.tournament.events.length > 1 && <span className="text-fog">Other Melee events: {snap.tournament.events.map((e) => e.name).join(', ')}</span>}
            </div>
            {error && <p className="text-xs text-red">{error}</p>}
          </div>
        </Popover>
      </div>

      <nav className="flex items-center rounded-lg border border-line bg-ink-850 p-0.5" aria-label="Layout preset">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            title={p.hint}
            onClick={() => setPreset(p.id as PresetId)}
            className={`relative rounded-md px-2 py-1 text-[0.7rem] font-semibold tracking-wide transition sm:px-2.5 ${preset === p.id ? 'text-ink-950' : 'text-mist hover:text-snow'}`}
          >
            {preset === p.id && <motion.span layoutId="preset-pill" className="absolute inset-0 rounded-md bg-cyan" transition={{ type: 'spring', stiffness: 400, damping: 32 }} />}
            <span className="relative">{p.label}</span>
          </button>
        ))}
      </nav>

      <div className="flex items-center gap-1.5">
        {preset === 'to' && <QuotaGauge />}
        <div className="relative">
          <HdrBtn onClick={() => setMenu(menu === 'panel' ? null : 'panel')} active={menu === 'panel'} title="Add a panel to this dashboard">
            + Panel
          </HdrBtn>
          <Popover open={menu === 'panel'} onClose={() => setMenu(null)} align="right">
            <AddPanel onDone={() => setMenu(null)} onStream={() => setMenu('stream')} />
          </Popover>
        </div>
        <div className="relative">
          <HdrBtn onClick={() => setMenu(menu === 'stream' ? null : 'stream')} active={menu === 'stream'}>
            + Stream
          </HdrBtn>
          <Popover open={menu === 'stream'} onClose={() => setMenu(null)} align="right">
            <AddStream onDone={() => setMenu(null)} />
          </Popover>
        </div>
        <HdrBtn onClick={share}>{copied ? 'Copied!' : 'Share'}</HdrBtn>
        <div className="relative">
          <HdrBtn onClick={() => setMenu(menu === 'more' ? null : 'more')} active={menu === 'more'} title="More">
            ⋯
          </HdrBtn>
          <Popover open={menu === 'more'} onClose={() => setMenu(null)} align="right">
            <div className="w-60 space-y-1 p-2 text-sm">
              <label className="flex items-center justify-between rounded-md px-2 py-1.5 hover:bg-ink-700/50">
                CRT scanlines
                <input type="checkbox" checked={settings.crt} onChange={(e) => updateSettings({ crt: e.target.checked })} className="accent-cyan" />
              </label>
              <button className="w-full rounded-md px-2 py-1.5 text-left hover:bg-ink-700/50" onClick={() => (useStore.getState().setLayout(reconcile(presetLayout(preset, streams), streams)), setMenu(null))}>
                Reset this layout
              </button>
              <button className="w-full rounded-md px-2 py-1.5 text-left hover:bg-ink-700/50" onClick={() => (onAdmin(), setMenu(null))}>
                Sources &amp; quotas…
              </button>
              <a className="block rounded-md px-2 py-1.5 hover:bg-ink-700/50" href={snap ? `https://www.start.gg/${snap.tournament.slug}` : 'https://www.start.gg'} target="_blank" rel="noreferrer">
                Open on start.gg ↗
              </a>
            </div>
          </Popover>
        </div>
      </div>
    </header>
  );
}

function HdrBtn({ children, onClick, active = false, title }: { children: React.ReactNode; onClick: () => void; active?: boolean; title?: string }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`h-8 rounded-lg border px-2.5 text-xs font-semibold transition ${active ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-line text-mist hover:border-cyan/50 hover:text-snow'}`}
    >
      {children}
    </button>
  );
}

function Popover({ open, onClose, children, align = 'left' }: { open: boolean; onClose: () => void; children: React.ReactNode; align?: 'left' | 'right' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest('button')?.parentElement?.contains(ref.current)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('mousedown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={ref}
          initial={{ opacity: 0, y: -6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.14 }}
          className={`absolute top-full z-50 mt-2 rounded-xl border border-line bg-ink-850 shadow-2xl shadow-black/60 ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function AddPanel({ onDone, onStream }: { onDone: () => void; onStream: () => void }) {
  const layout = useStore((s) => s.layout);
  const streams = useStore((s) => s.streams);
  const addPanel = useStore((s) => s.addPanel);
  const have = new Set(layout.map((it) => it.i));
  const add = (id: string) => {
    addPanel(id);
    onDone();
  };
  const chatless = streams.filter((s) => !s.chat);
  return (
    <div className="max-h-[70vh] w-[min(92vw,20rem)] overflow-auto p-2 text-sm">
      <MenuHead>Tournament</MenuHead>
      {PANEL_CATALOG.map((p) => (
        <MenuItem key={p.id} label={p.label} hint={p.hint} done={have.has(p.id)} onClick={() => add(p.id)} />
      ))}
      <MenuHead>Streams</MenuHead>
      <MenuItem label="Twitch stream…" hint="Any channel, with optional chat" onClick={onStream} />
      {chatless.map((s) => (
        <MenuItem key={s.channel} label={`${s.channel} chat`} hint="Show chat for this stream" onClick={() => add(`chat:${s.channel}`)} />
      ))}
      <MenuHead>Sports scores</MenuHead>
      <div className="grid grid-cols-2 gap-1">
        {SCORE_LEAGUES.map((l) => {
          const done = have.has(`scores:${l.id}`);
          return (
            <button
              key={l.id}
              disabled={done}
              onClick={() => add(`scores:${l.id}`)}
              className="truncate rounded-md border border-line px-2 py-1 text-left text-xs text-mist hover:border-amber/60 hover:text-amber disabled:opacity-40"
            >
              {done ? '✓ ' : ''}
              {l.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MenuHead({ children }: { children: React.ReactNode }) {
  return <div className="panel-title mb-1 mt-2 px-2 text-[0.6rem] text-fog first:mt-0">{children}</div>;
}

function MenuItem({ label, hint, done = false, onClick }: { label: string; hint: string; done?: boolean; onClick: () => void }) {
  return (
    <button disabled={done} onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-ink-700/50 disabled:opacity-40 disabled:hover:bg-transparent">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-snow">{label}</span>
        <span className="block truncate text-[0.68rem] text-fog">{hint}</span>
      </span>
      {done && <span className="text-[0.65rem] text-lime">on board</span>}
    </button>
  );
}

function AddStream({ onDone }: { onDone: () => void }) {
  const add = useStore((s) => s.addStream);
  const snap = useStore((s) => s.snap);
  const streams = useStore((s) => s.streams);
  const [v, setV] = useState('');
  const [chat, setChat] = useState(true);
  const have = new Set(streams.map((s) => s.channel));
  // Suggestions: tournament streams, sets currently on stream, and entrants' linked Twitch accounts.
  const suggestions = [
    ...new Set(
      [
        ...(snap?.tournament.streams.filter((s) => !s.source || s.source === 'TWITCH').map((s) => s.name) ?? []),
        ...Object.values(snap?.sets ?? {})
          .map((s) => s.streamName)
          .filter((x): x is string => Boolean(x)),
      ].map((x) => x.toLowerCase()),
    ),
  ].filter((c) => !have.has(c));
  const players = Object.values(snap?.entrants ?? {})
    .map((e) => e.player.twitch?.toLowerCase())
    .filter((x): x is string => Boolean(x) && !have.has(x!))
    .slice(0, 8);
  const submit = (ch: string, withChat = chat) => {
    const n = normalizeChannel(ch);
    if (!n) return;
    add(n, withChat);
    setV('');
    onDone();
  };
  return (
    <div className="w-[min(92vw,22rem)] space-y-3 p-3">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          submit(v);
        }}
      >
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="Twitch channel or URL" className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-ink-850 px-3 text-sm" />
        <button className="h-9 rounded-lg bg-magenta px-3 text-sm font-semibold text-ink-950">Add</button>
      </form>
      <label className="flex items-center gap-2 text-xs text-mist">
        <input type="checkbox" checked={chat} onChange={(e) => setChat(e.target.checked)} className="accent-magenta" /> Open chat too
      </label>
      {suggestions.length > 0 && (
        <div>
          <div className="panel-title mb-1 text-[0.6rem] text-fog">From start.gg</div>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s} onClick={() => submit(s)} className="rounded-md border border-magenta/40 px-2 py-0.5 text-xs text-magenta hover:bg-magenta/10">
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      {players.length > 0 && (
        <div>
          <div className="panel-title mb-1 text-[0.6rem] text-fog">Players' channels</div>
          <div className="flex flex-wrap gap-1.5">
            {players.map((s) => (
              <button key={s} onClick={() => submit(s, false)} className="rounded-md border border-line px-2 py-0.5 text-xs text-mist hover:border-cyan">
                {s}
              </button>
            ))}
          </div>
        </div>
      )}
      <div>
        <div className="panel-title mb-1 text-[0.6rem] text-fog">Quick add</div>
        <button
          onClick={() => submit(PRIME_VIDEO_CHANNEL, false)}
          disabled={have.has(PRIME_VIDEO_CHANNEL)}
          className="flex w-full items-center gap-2 rounded-lg border border-amber/40 px-2 py-1.5 text-left text-xs text-amber hover:bg-amber/10 disabled:opacity-40"
        >
          🏈 Prime Video (TNF)
          <span className="ml-auto text-[0.62rem] text-fog">may not allow embedding</span>
        </button>
      </div>
    </div>
  );
}
