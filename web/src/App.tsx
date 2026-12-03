import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactGridLayout, { useContainerWidth, type Layout } from 'react-grid-layout';
import { motion } from 'framer-motion';
import { useMediaQuery, useTournamentStream } from './lib/hooks';
import { COLS, decodeShare, reconcile, ROW_H } from './lib/layout';
import { useStore, type AppConfig } from './lib/store';
import { Header, Logo, TournamentInput } from './components/Header';
import { MatchupCard } from './components/MatchupCard';
import { Ticker } from './components/Ticker';
import { AdminDrawer } from './components/AdminDrawer';
import { ErrorBoundary, PanelClose } from './components/ui';
import { ScoresPanel } from './panels/Scores';
import { StreamMatchPanel } from './panels/StreamMatch';
import { RotatorPanel } from './panels/Rotator';
import { BracketPanel } from './panels/Bracket';
import { AlertsPanel, LiveSetsPanel, QueuePanel, StreamQueuePanel, WaitingPanel } from './panels/ToPanels';
import { ChatPanel, NflPanel, StreamPanel, TwitchStatusPoller } from './panels/Streams';

type Item = { i: string; x: number; y: number; w: number; h: number; minW?: number; minH?: number };

export default function App() {
  const slug = useStore((s) => s.slug);
  const snap = useStore((s) => s.snap);
  const conn = useStore((s) => s.conn);
  const error = useStore((s) => s.error);
  const preset = useStore((s) => s.preset);
  const crt = useStore((s) => s.settings.crt);
  const config = useStore((s) => s.config);
  const [admin, setAdmin] = useState(false);
  const [shared, setShared] = useState<Item[] | null>(null);

  // Boot: config, characters, optional icon pack, share-link state.
  useEffect(() => {
    const st = useStore.getState();
    const share = decodeShare(location.search);
    if (share.t) st.setSlug(share.t);
    if (share.p) st.setPreset(share.p);
    if (share.streams?.length) st.setStreams(share.streams);
    if (share.layout?.length) setShared(share.layout);
    if (location.search) history.replaceState(null, '', location.pathname);
    fetch('/api/config')
      .then((r) => r.json())
      .then((c: AppConfig) => {
        st.setConfig(c);
        if (!useStore.getState().slug && c.demoDefault) st.setSlug('demo');
      })
      .catch(() => undefined);
    Promise.all([
      fetch('/api/characters').then((r) => r.json()).catch(() => []),
      fetch('/icons/manifest.json')
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({})),
    ]).then(([chars, overrides]) => st.setCharacters(chars, overrides));
  }, []);

  useTournamentStream();

  // Regional PR badges (LuckyStats, if configured). One call per load, cached server-side.
  useEffect(() => {
    if (!snap || !config?.luckystats.enabled || snap.source !== 'live') return;
    fetch(`/api/pr?t=${encodeURIComponent(slug)}`)
      .then((r) => r.json())
      .then((j) => useStore.getState().setPR(j.byEntrant ?? {}))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.key, config?.luckystats.enabled]);

  useEffect(() => {
    document.documentElement.classList.toggle('crt', crt);
    document.documentElement.classList.toggle('projector', preset === 'projector');
  }, [crt, preset]);

  useEffect(() => {
    document.title = snap ? `${snap.tournament.name} · Bracket Night` : 'Bracket Night';
  }, [snap?.tournament.name]);

  const layoutRef = useRef<Item[]>([]);
  const getLayout = useCallback(() => layoutRef.current, []);

  return (
    <div className="arena relative flex h-full flex-col">
      <TwitchStatusPoller />
      {!slug ? (
        <Landing />
      ) : (
        <>
          <Header onAdmin={() => setAdmin(true)} layoutForShare={getLayout} />
          <main className="relative z-10 min-h-0 flex-1 overflow-auto">
            {!snap ? (
              <Status conn={conn} error={error} />
            ) : (
              <Dashboard sharedLayout={shared} onConsumeShared={() => setShared(null)} layoutRef={layoutRef} />
            )}
          </main>
          <ErrorBoundary name="Ticker">
            <Ticker big={preset === 'projector'} />
          </ErrorBoundary>
        </>
      )}
      <MatchupCard />
      <AdminDrawer open={admin} onClose={() => setAdmin(false)} />
    </div>
  );
}

function Dashboard({ sharedLayout, onConsumeShared, layoutRef }: { sharedLayout: Item[] | null; onConsumeShared: () => void; layoutRef: React.MutableRefObject<Item[]> }) {
  const preset = useStore((s) => s.preset);
  const items = useStore((s) => s.layout);
  const setLayout = useStore((s) => s.setLayout);
  const mobile = useMediaQuery('(max-width: 767px)');
  const { width, containerRef, mounted } = useContainerWidth();
  const [busy, setBusy] = useState(false); // dragging/resizing: iframes stop eating the mouse

  // Shared link → adopt its layout once.
  useEffect(() => {
    if (sharedLayout) {
      setLayout(reconcile(sharedLayout, useStore.getState().streams));
      onConsumeShared();
    }
  }, [sharedLayout, onConsumeShared, setLayout]);

  layoutRef.current = items;
  const editable = preset !== 'projector';

  if (mobile) return <MobileStack />;

  return (
    <div ref={containerRef as React.RefObject<HTMLDivElement>} className={`min-h-full p-1 ${busy ? 'grid-busy' : ''}`}>
      {items.length === 0 && <EmptyGrid />}
      {mounted && (
        <ReactGridLayout
          width={width}
          layout={items as Layout}
          gridConfig={{ cols: COLS, rowHeight: ROW_H, margin: [6, 6], containerPadding: [4, 4] }}
          dragConfig={{ enabled: editable, handle: '.drag-handle', cancel: '.no-drag' }}
          resizeConfig={{ enabled: editable, handles: ['se', 'e', 's', 'sw', 'w'] }}
          onDragStart={() => setBusy(true)}
          onDragStop={() => setBusy(false)}
          onResizeStart={() => setBusy(true)}
          onResizeStop={() => setBusy(false)}
          onLayoutChange={(l) => setLayout(l.map(({ i, x, y, w, h, minW, minH }) => ({ i, x, y, w, h, minW, minH })))}
        >
          {items.map((it) => (
            <div key={it.i}>
              <PanelFor id={it.i} />
            </div>
          ))}
        </ReactGridLayout>
      )}
    </div>
  );
}

function EmptyGrid() {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-24 text-center text-sm text-fog">
      <span className="chip bg-cyan/15 text-cyan">Empty dashboard</span>
      Use <b className="text-mist">+ Panel</b> in the header to add the bracket, queue, streams, or scores.
    </div>
  );
}

export function PanelFor({ id }: { id: string }) {
  const preset = useStore((s) => s.preset);
  const removePanel = useStore((s) => s.removePanel);
  const big = preset === 'projector';
  const content = (() => {
    if (id === 'bracket') return <BracketPanel compact={preset === 'watch'} />;
    if (id === 'queue') return <QueuePanel big={big} />;
    if (id === 'alerts') return <AlertsPanel />;
    if (id === 'streamq') return <StreamQueuePanel />;
    if (id === 'waiting') return <WaitingPanel />;
    if (id === 'live') return <LiveSetsPanel />;
    if (id === 'nfl') return <NflPanel />;
    if (id === 'streammatch') return <StreamMatchPanel />;
    if (id === 'rotator') return <RotatorPanel />;
    if (id.startsWith('scores:')) return <ScoresPanel panelId={id} league={id.slice(7)} />;
    if (id.startsWith('stream:')) return <StreamPanel channel={id.slice(7)} overlay={preset === 'theater'} />;
    if (id.startsWith('chat:')) return <ChatPanel channel={id.slice(5)} />;
    return null;
  })();
  // Stream and chat panels have their own ✕ (remove stream / hide chat); everything else gets a generic one.
  const own = id.startsWith('stream:') || id.startsWith('chat:');
  return (
    <PanelClose.Provider value={own ? null : () => removePanel(id)}>
      <ErrorBoundary name={id}>{content}</ErrorBoundary>
    </PanelClose.Provider>
  );
}

/** Phone layout: no grid, no auto-embeds (Twitch needs ≥400px). */
function MobileStack() {
  const streams = useStore((s) => s.streams);
  const [embed, setEmbed] = useState<string | null>(null);
  return (
    <div className="space-y-3 p-3">
      {streams.length > 0 && (
        <div className="glass rounded-2xl p-2">
          <div className="panel-title mb-2 px-1 text-[0.65rem] text-mist">Streams</div>
          <div className="flex flex-wrap gap-2">
            {streams.map((s) => (
              <div key={s.channel} className="flex overflow-hidden rounded-lg border border-magenta/40 text-sm">
                <a className="px-3 py-1.5 text-magenta" href={`https://www.twitch.tv/${s.channel}`} target="_blank" rel="noreferrer">
                  {s.channel} ↗
                </a>
                <button className="border-l border-magenta/40 px-2 text-xs text-mist" onClick={() => setEmbed(embed === s.channel ? null : s.channel)}>
                  {embed === s.channel ? 'Hide' : 'Embed'}
                </button>
              </div>
            ))}
          </div>
          {embed && (
            <div className="mt-2 aspect-video">
              <StreamPanel channel={embed} />
            </div>
          )}
        </div>
      )}
      <div className="h-[28rem]">
        <QueuePanel />
      </div>
      <div className="h-[30rem]">
        <BracketPanel />
      </div>
      <div className="h-64">
        <AlertsPanel />
      </div>
      <div className="h-40">
        <NflPanel />
      </div>
    </div>
  );
}

function Status({ conn, error }: { conn: string; error: string | null }) {
  const setSlug = useStore((s) => s.setSlug);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      {conn === 'error' ? (
        <>
          <div className="chip bg-red/20 text-red">Couldn't load</div>
          <p className="max-w-md text-sm text-mist">{error}</p>
          <div className="w-full max-w-md">
            <TournamentInput />
          </div>
          <button className="text-xs text-violet hover:underline" onClick={() => setSlug('demo')}>
            or run the demo replay
          </button>
        </>
      ) : (
        <>
          <motion.div className="h-10 w-10 rounded-full border-2 border-cyan/30 border-t-cyan" animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }} />
          <p className="text-sm text-fog">Pulling the bracket from start.gg… (first load can take a few seconds; a sleeping server takes ~30 s to wake)</p>
        </>
      )}
    </div>
  );
}

function Landing() {
  const setSlug = useStore((s) => s.setSlug);
  const config = useStore((s) => s.config);
  const recent = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem('bn:recent') ?? '[]') as string[];
    } catch {
      return [];
    }
  }, []);
  return (
    <div className="relative z-10 flex h-full flex-col items-center justify-center p-6">
      <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="w-full max-w-xl text-center">
        <div className="mb-6 flex justify-center">
          <Logo big />
        </div>
        <p className="mb-6 text-mist">Live bracket, set queue, and every stream you care about, in one place. Paste tonight's start.gg link to go live.</p>
        <div className="glass rounded-2xl p-4">
          <TournamentInput autoFocus />
          {config && !config.hasStartgg && <p className="mt-2 text-xs text-amber">This server has no STARTGG_TOKEN yet. Only the demo replay will work.</p>}
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
            <button onClick={() => setSlug('demo')} className="rounded-lg border border-violet/50 px-3 py-1.5 text-violet hover:bg-violet/10">
              ▶ Try the demo replay
            </button>
            {recent.map((r) => (
              <button key={r} onClick={() => setSlug(r)} className="rounded-lg border border-line px-3 py-1.5 text-mist hover:border-cyan">
                {r.replace('tournament/', '')}
              </button>
            ))}
          </div>
        </div>
        <p className="mt-6 text-xs text-fog">
          Bracket data from start.gg. Ratings from LuckyStats.gg when available, otherwise computed locally. Not affiliated with Nintendo, start.gg, or Twitch.
        </p>
      </motion.div>
    </div>
  );
}
