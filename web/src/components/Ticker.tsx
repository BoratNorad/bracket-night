import type { FeedItem } from '../../../shared/model';
import { EMPTY_ENTRANTS, EMPTY_FEED, useStore } from '../lib/store';
import { useNfl } from '../panels/Streams';

const KIND: Record<FeedItem['kind'], { label: string; cls: string }> = {
  'set.completed': { label: 'Result', cls: 'bg-lime/15 text-lime' },
  upset: { label: 'Upset', cls: 'bg-magenta text-ink-950' },
  'set.started': { label: 'Live', cls: 'bg-cyan/15 text-cyan' },
  'set.called': { label: 'Called', cls: 'bg-amber/15 text-amber' },
  'stream.assigned': { label: 'On stream', cls: 'bg-magenta/20 text-magenta' },
  dq: { label: 'DQ', cls: 'bg-red/20 text-red' },
};

export function Ticker({ big = false }: { big?: boolean }) {
  const feed = useStore((s) => s.snap?.feed ?? EMPTY_FEED);
  const open = useStore((s) => s.openMatchup);
  const { data } = useNfl();
  const g = data?.game;
  const items = feed
    .filter((f) => f.kind !== 'set.called')
    .slice(-24)
    .reverse();
  const nfl = g && (g.state === 'in' || g.state === 'post' || g.state === 'pre') ? `${g.away.abbr} ${g.away.score ?? ''} · ${g.home.abbr} ${g.home.score ?? ''} · ${g.detail}` : null;
  const content = (
    <>
      {nfl && (
        <span className="flex items-center gap-2 px-4">
          <span className="chip bg-amber text-ink-950">TNF</span>
          <span className="num">{nfl}</span>
        </span>
      )}
      {items.map((f) => (
        <button key={f.id} onClick={() => open(f.setId)} className="flex items-center gap-2 px-4 hover:text-cyan">
          <span className={`chip ${KIND[f.kind].cls}`}>{KIND[f.kind].label}</span>
          <span className="whitespace-nowrap">{f.text}</span>
        </button>
      ))}
    </>
  );
  if (!items.length && !nfl) return null;
  const duration = Math.max(30, (items.length + (nfl ? 1 : 0)) * 7);
  return (
    <footer className={`relative z-10 shrink-0 overflow-hidden border-t border-line bg-ink-900/90 backdrop-blur ${big ? 'h-14 text-lg' : 'h-9 text-sm'}`}>
      <div className="absolute inset-y-0 left-0 z-10 flex items-center">
        <span className="panel-title flex h-full items-center bg-ink-900 pl-3 pr-2 text-[0.65rem] text-cyan">Bracket feed</span>
        <span className="h-full w-8 bg-gradient-to-r from-ink-900 to-transparent" />
      </div>
      <div className="marquee flex h-full w-max items-center pl-32 text-mist" style={{ ['--marquee-duration' as string]: `${duration}s` }}>
        {content}
        <span aria-hidden className="flex items-center">
          {content}
        </span>
      </div>
    </footer>
  );
}
