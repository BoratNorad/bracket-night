import { Component, createContext, useContext, type ReactNode } from 'react';
import type { EntrantView, Provenance } from '../../../shared/model';
import { useStore } from '../lib/store';

export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(`[panel:${this.props.name}] ${error.message}\n${error.stack ?? ''}`);
  }
  render() {
    if (this.state.error)
      return (
        <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
          <div className="chip bg-red/20 text-red">Panel error</div>
          <p className="text-sm text-fog">{this.props.name} hit a snag. The rest of the page is fine.</p>
          <button className="rounded border border-line px-3 py-1 text-xs text-mist hover:border-cyan" onClick={() => this.setState({ error: null })}>
            Retry panel
          </button>
        </div>
      );
    return this.props.children;
  }
}

/** Provided by the dashboard grid: removes this panel from the layout. */
export const PanelClose = createContext<(() => void) | null>(null);

export function Panel({
  title,
  accent = 'cyan',
  right,
  children,
  name,
  bodyClass = '',
  bare = false,
}: {
  title: ReactNode;
  accent?: 'cyan' | 'magenta' | 'lime' | 'amber' | 'violet';
  right?: ReactNode;
  children: ReactNode;
  name: string;
  bodyClass?: string;
  bare?: boolean;
}) {
  const close = useContext(PanelClose);
  const bar = { cyan: 'bg-cyan', magenta: 'bg-magenta', lime: 'bg-lime', amber: 'bg-amber', violet: 'bg-violet' }[accent];
  return (
    <section className="glass @container relative flex h-full min-h-0 flex-col overflow-hidden rounded-xl">
      <header className="drag-handle flex shrink-0 cursor-grab items-center gap-2 border-b border-line px-2 py-1 active:cursor-grabbing">
        <span className={`h-3 w-1 rounded-full ${bar}`} />
        <h2 className="panel-title min-w-0 truncate text-[0.72rem] font-semibold text-mist">{title}</h2>
        <div className="no-drag ml-auto flex shrink-0 items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
          {right}
          {close && (
            <IconBtn title="Remove panel" onClick={close}>
              ✕
            </IconBtn>
          )}
        </div>
      </header>
      <div className={`relative min-h-0 flex-1 ${bare ? '' : 'overflow-auto'} ${bodyClass}`}>
        <ErrorBoundary name={name}>{children}</ErrorBoundary>
      </div>
    </section>
  );
}

const PROV_STYLE: Record<Provenance['kind'], string> = {
  live: 'bg-lime/15 text-lime',
  cached: 'bg-cyan/15 text-cyan',
  computed: 'bg-violet/20 text-violet',
};
const SRC: Record<Provenance['source'], string> = { startgg: 'start.gg', luckystats: 'LuckyStats', 'bracket-night': 'computed by us' };

/** Source label for a number: LIVE / CACHED / COMPUTED, with source + time on hover. */
export function Prov({ p }: { p: Provenance | null | undefined }) {
  if (!p) return null;
  const when = new Date(p.asOf).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return (
    <span className={`chip shrink-0 whitespace-nowrap !text-[0.56rem] ${PROV_STYLE[p.kind]}`} title={`${p.kind} · ${SRC[p.source]} · as of ${when}`}>
      {p.source === 'bracket-night' ? 'computed by us' : `${SRC[p.source]} · ${p.kind}`}
    </span>
  );
}

export function CharIcon({ id, size = 18, className = '' }: { id: number; size?: number; className?: string }) {
  const c = useStore((s) => s.characters[id]);
  const override = useStore((s) => s.iconOverrides[String(id)]);
  const src = override ?? c?.image ?? null;
  const name = c?.name ?? `#${id}`;
  if (!src)
    return (
      <span
        title={name}
        className={`inline-flex items-center justify-center rounded bg-ink-600 text-[0.55rem] font-bold text-mist ${className}`}
        style={{ width: size, height: size }}
      >
        {name.slice(0, 2)}
      </span>
    );
  return <img src={src} alt={name} title={name} width={size} height={size} loading="lazy" className={`inline-block object-contain ${className}`} style={{ width: size, height: size }} />;
}

export function Tag({ e, className = '', showPrefix = true }: { e: EntrantView | null | undefined; className?: string; showPrefix?: boolean }) {
  if (!e) return <span className={`text-fog ${className}`}>TBD</span>;
  return (
    <span className={`truncate ${className}`}>
      {showPrefix && e.player.prefix ? <span className="mr-1 text-fog">{e.player.prefix}</span> : null}
      <span className="font-semibold">{e.player.gamerTag}</span>
    </span>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center p-4 text-center text-sm text-fog">{children}</div>;
}

export function StateChip({ state, stream }: { state: string; stream?: string | null }) {
  if (stream && state !== 'COMPLETED')
    return (
      <span className="chip bg-magenta/20 text-magenta">
        <span className="live-dot h-1.5 w-1.5 rounded-full bg-magenta" /> On stream
      </span>
    );
  const map: Record<string, string> = {
    IN_PROGRESS: 'bg-cyan/15 text-cyan',
    CALLED: 'bg-amber/15 text-amber',
    COMPLETED: 'bg-ink-600 text-fog',
    NOT_STARTED: 'bg-ink-700 text-fog',
  };
  const label: Record<string, string> = { IN_PROGRESS: 'Live', CALLED: 'Called', COMPLETED: 'Final', NOT_STARTED: 'Pending' };
  return <span className={`chip ${map[state] ?? ''}`}>{label[state] ?? state}</span>;
}

export function IconBtn({ title, onClick, children, active = false, className = '' }: { title: string; onClick: () => void; children: ReactNode; active?: boolean; className?: string }) {
  return (
    <button
      title={title}
      aria-label={title}
      onClick={onClick}
      className={`flex h-6 min-w-6 items-center justify-center rounded-md border px-1.5 text-[0.7rem] transition ${
        active ? 'border-cyan/60 bg-cyan/15 text-cyan' : 'border-line text-mist hover:border-cyan/50 hover:text-snow'
      } ${className}`}
    >
      {children}
    </button>
  );
}
