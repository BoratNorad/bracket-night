import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { layoutBracket, type LayoutNode } from '../../../shared/bracketLayout';
import type { EntrantView, SetView } from '../../../shared/model';
import { useStore } from '../lib/store';
import { usePoll } from '../lib/hooks';
import { formatAmerican, oddsTitle } from '../../../shared/odds';

interface SetOdds {
  p: number; // win probability for slot 0
  src: 'luckystats' | 'luckystats-rating' | 'local';
}
const ODDS_SRC: Record<SetOdds['src'], string> = {
  luckystats: 'LuckyStats matchup',
  'luckystats-rating': 'LuckyStats ratings',
  local: 'local Glicko-2',
};
import { CharIcon, Empty, IconBtn, Panel } from '../components/ui';

const NODE_W = 220;
const NODE_H = 58;

export function BracketPanel({ compact = false }: { compact?: boolean }) {
  const snap = useStore((s) => s.snap);
  const groupId = useStore((s) => s.groupId);
  const setGroup = useStore((s) => s.setGroup);
  const odds = useStore((s) => s.settings.oddsBracket);
  const updateSettings = useStore((s) => s.updateSettings);
  const groups = snap?.event.groups ?? [];
  const right = (
    <>
      {snap && (
        <IconBtn title={odds ? 'Hide betting odds' : 'Show betting odds on every set (from win probability)'} active={odds} onClick={() => updateSettings({ oddsBracket: !odds })}>
          Odds
        </IconBtn>
      )}
      {groups.length > 1 && (
        <select
          aria-label="Pool or phase"
          className="h-6 max-w-40 rounded-md border border-line bg-ink-800 px-1 text-[0.7rem] text-mist"
          value={groupId ?? ''}
          onChange={(e) => setGroup(e.target.value)}
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.phaseName}
              {groups.filter((x) => x.phaseId === g.phaseId).length > 1 ? ` · Pool ${g.ident}` : ''}
            </option>
          ))}
        </select>
      )}
    </>
  );
  return (
    <Panel name="Bracket" title={snap ? snap.event.name : 'Bracket'} right={right} bare>
      {!snap ? <Empty>Load a tournament to see the bracket.</Empty> : <BracketCanvas compact={compact} />}
    </Panel>
  );
}

function BracketCanvas({ compact }: { compact: boolean }) {
  const snap = useStore((s) => s.snap)!;
  const groupId = useStore((s) => s.groupId);
  const hoverEntrant = useStore((s) => s.hoverEntrant);
  const hover = useStore((s) => s.hover);
  const open = useStore((s) => s.openMatchup);
  const prByEntrant = useStore((s) => s.prByEntrant);
  const slug = useStore((s) => s.slug);
  const oddsOn = useStore((s) => s.settings.oddsBracket);
  const { data: oddsData } = usePoll<{ bySet: Record<string, SetOdds> }>(oddsOn ? `/api/odds?t=${encodeURIComponent(slug)}` : null, 30_000);
  const odds = oddsOn ? oddsData?.bySet : undefined;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [wrapSize, setWrapSize] = useState({ w: 800, h: 600 });

  const sets = useMemo(
    () => Object.values(snap.sets).filter((s) => !groupId || s.groupId === groupId || (s.groupId == null && snap.event.groups.length <= 1)),
    [snap.sets, groupId, snap.event.groups.length],
  );
  // Layout depends only on structure (ids, rounds, prereqs), not on live state.
  const structureKey = useMemo(() => sets.map((s) => `${s.id}:${s.round}:${s.slots.map((x) => x.prereqId).join(',')}`).sort().join('|'), [sets]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const layout = useMemo(() => layoutBracket(sets, { nodeW: NODE_W, nodeH: NODE_H }), [structureKey]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWrapSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (!sets.length) return <Empty>No sets in this pool yet.</Empty>;

  const fit = Math.min(1.6, Math.max(0.25, Math.min((wrapSize.w - 8) / layout.width, compact ? 10 : (wrapSize.h - 8) / layout.height)));
  // On narrow screens "fit" would make text unreadable; keep a floor and let it scroll.
  const scale = zoom === 'fit' ? (wrapSize.w < 640 ? Math.max(fit, 0.7) : fit) : zoom;
  const z = (f: number) => setZoom(Math.min(2.5, Math.max(0.25, (zoom === 'fit' ? fit : zoom) * f)));

  // Hover path: every set the hovered entrant appears in tonight.
  const pathSets = hoverEntrant ? new Set(sets.filter((s) => s.slots.some((x) => x.entrantId === hoverEntrant)).map((s) => s.id)) : null;

  return (
    <div className="relative h-full">
      <div className="absolute right-2 top-2 z-10 flex gap-1">
        <IconBtn title="Zoom out" onClick={() => z(0.85)}>
          −
        </IconBtn>
        <IconBtn title="Fit" active={zoom === 'fit'} onClick={() => setZoom('fit')}>
          Fit
        </IconBtn>
        <IconBtn title="Zoom in" onClick={() => z(1.18)}>
          +
        </IconBtn>
      </div>
      <div ref={wrapRef} className="h-full overflow-auto" onMouseLeave={() => hover(null)}>
        <svg width={layout.width * scale} height={layout.height * scale} viewBox={`0 0 ${layout.width} ${layout.height}`} role="img" aria-label="Bracket">
          <defs>
            <filter id="glow-magenta" x="-30%" y="-60%" width="160%" height="220%">
              <feGaussianBlur stdDeviation="5" result="b" />
              <feFlood floodColor="#ff2fb4" floodOpacity="0.75" />
              <feComposite in2="b" operator="in" />
              <feMerge>
                <feMergeNode />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="glow-cyan" x="-30%" y="-60%" width="160%" height="220%">
              <feGaussianBlur stdDeviation="4" result="b" />
              <feFlood floodColor="#22e4ff" floodOpacity="0.6" />
              <feComposite in2="b" operator="in" />
              <feMerge>
                <feMergeNode />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <linearGradient id="node-bg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#132042" />
              <stop offset="1" stopColor="#0b1228" />
            </linearGradient>
          </defs>

          {layout.sections.losers && (
            <line x1={8} x2={layout.width - 8} y1={layout.sections.losers.y - 28} y2={layout.sections.losers.y - 28} stroke="rgba(130,170,255,0.12)" strokeDasharray="4 6" />
          )}
          {layout.headers.map((h) => (
            <text key={`${h.section}:${h.x}`} x={h.x + 4} y={h.y + 14} className="panel-title" fontSize={11} fill={h.section === 'losers' ? '#ff9ad6' : h.section === 'finals' ? '#b6ff3b' : '#7fefff'} opacity={0.85}>
              {h.label}
            </text>
          ))}

          {layout.edges.map((e) => {
            const from = snap.sets[e.from];
            const done = from?.state === 'COMPLETED';
            const onPath = pathSets ? pathSets.has(e.from) && pathSets.has(e.to) : false;
            const dim = pathSets && !onPath;
            return (
              <g key={`${e.from}-${e.to}-${e.toSlot}`} opacity={dim ? 0.15 : 1}>
                <path d={e.path} fill="none" stroke="rgba(130,170,255,0.18)" strokeWidth={1.5} />
                <motion.path
                  d={e.path}
                  fill="none"
                  stroke={onPath ? '#ff2fb4' : '#22e4ff'}
                  strokeWidth={onPath ? 2.5 : 1.75}
                  initial={false}
                  animate={{ pathLength: done ? 1 : 0, opacity: done ? 0.85 : 0 }}
                  transition={{ duration: 0.9, ease: 'easeInOut' }}
                />
              </g>
            );
          })}

          {Object.values(layout.nodes).map((n) => {
            const s = snap.sets[n.id];
            if (!s) return null;
            return (
              <SetNode
                key={n.id}
                n={n}
                s={s}
                entrants={snap.entrants}
                dim={pathSets ? !pathSets.has(n.id) : false}
                hoverEntrant={hoverEntrant}
                onHover={hover}
                onOpen={open}
                isReset={n.id === layout.resetId}
                pr={prByEntrant}
                allSets={snap.sets}
                odds={odds?.[n.id]}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}

const SetNode = memo(function SetNode({
  n,
  s,
  entrants,
  dim,
  hoverEntrant,
  onHover,
  onOpen,
  isReset,
  pr,
  allSets,
  odds,
}: {
  n: LayoutNode;
  s: SetView;
  entrants: Record<string, EntrantView>;
  dim: boolean;
  hoverEntrant: string | null;
  onHover: (id: string | null) => void;
  onOpen: (id: string) => void;
  isReset: boolean;
  pr: Record<string, number>;
  allSets: Record<string, SetView>;
  odds?: SetOdds;
}) {
  const live = s.state === 'IN_PROGRESS';
  const called = s.state === 'CALLED';
  const done = s.state === 'COMPLETED';
  const onStream = Boolean(s.streamName) && !done;
  const upset = s.upset;
  const stroke = upset ? '#ff2fb4' : live ? '#22e4ff' : called ? '#ffb547' : onStream ? '#ff2fb4' : 'rgba(130,170,255,0.22)';
  const rowH = n.h / 2;
  // An unplayed reset (GF winner came from winners) shows as a ghost.
  const ghost = isReset && s.state === 'NOT_STARTED' && s.slots.every((x) => !x.entrantId);

  return (
    <motion.g
      initial={false}
      animate={{ opacity: dim ? 0.22 : ghost ? 0.4 : done ? 0.8 : 1 }}
      transition={{ duration: 0.25 }}
      transform={`translate(${n.x},${n.y})`}
      style={{ cursor: 'pointer' }}
      onClick={() => onOpen(s.id)}
      role="button"
      aria-label={`Set ${s.identifier} ${s.fullRoundText}`}
    >
      <rect
        width={n.w}
        height={n.h}
        rx={9}
        fill="url(#node-bg)"
        stroke={stroke}
        strokeWidth={live || upset || onStream ? 2 : 1}
        className={live ? 'pulse-stroke' : ''}
        strokeDasharray={called ? '5 4' : undefined}
        filter={upset ? 'url(#glow-magenta)' : live ? 'url(#glow-cyan)' : undefined}
      />
      <line x1={8} x2={n.w - 8} y1={rowH} y2={rowH} stroke="rgba(130,170,255,0.1)" />
      <text x={-6} y={rowH + 4} textAnchor="end" fontSize={9} fill="#5d6b8c" className="num">
        {s.identifier}
      </text>
      {s.slots.slice(0, 2).map((sl, i) => {
        const e = sl.entrantId ? entrants[sl.entrantId] : null;
        const winner = done && s.winnerId && sl.entrantId === s.winnerId;
        const loser = done && s.winnerId && sl.entrantId && sl.entrantId !== s.winnerId;
        const hl = hoverEntrant && sl.entrantId === hoverEntrant;
        const y = i * rowH;
        const char = e?.mains[0];
        const prRank = e ? pr[e.id] : undefined;
        const p = odds && !done ? (i === 0 ? odds.p : 1 - odds.p) : null;
        const fav = p != null && p >= 0.5;
        return (
          <g key={i} onMouseEnter={() => onHover(sl.entrantId ?? null)}>
            {hl && <rect x={2} y={y + 2} width={n.w - 4} height={rowH - 4} rx={6} fill="rgba(255,47,180,0.16)" />}
            {winner && <rect x={0} y={y + 6} width={3} height={rowH - 12} rx={1.5} fill="#b6ff3b" />}
            <text x={12} y={y + rowH / 2 + 4} fontSize={10} fill="#6f7ea3" className="num">
              {e?.seed ?? ''}
            </text>
            {char != null && <CharImage id={char} x={32} y={y + rowH / 2 - 8} />}
            <text
              x={char != null ? 54 : 34}
              y={y + rowH / 2 + 4.5}
              fontSize={13}
              fontWeight={winner ? 700 : 500}
              fill={e ? (loser ? '#7d8aa8' : '#eef3ff') : '#56627f'}
              style={{ fontFamily: 'Barlow, sans-serif' }}
            >
              {e ? truncate(e.player.gamerTag, (prRank ? 13 : 17) - (p != null ? 4 : 0)) : placeholder(sl, allSets)}
            </text>
            {prRank && (
              <text x={n.w - (p != null ? 82 : 44)} y={y + rowH / 2 + 4} fontSize={9} fill="#b6ff3b" textAnchor="end" className="num">
                PR{prRank}
              </text>
            )}
            {p != null && (
              <text x={n.w - 40} y={y + rowH / 2 + 4} fontSize={10} fontWeight={600} fill={fav ? '#22e4ff' : '#ffb547'} textAnchor="end" className="num">
                <title>{`${oddsTitle(p)} · ${ODDS_SRC[odds!.src]}`}</title>
                {formatAmerican(p)}
              </text>
            )}
            <rect x={n.w - 34} y={y + 4} width={28} height={rowH - 8} rx={5} fill={winner ? 'rgba(182,255,59,0.16)' : 'rgba(255,255,255,0.03)'} />
            <text x={n.w - 20} y={y + rowH / 2 + 4.5} fontSize={13} fontWeight={700} textAnchor="middle" fill={winner ? '#b6ff3b' : loser ? '#7d8aa8' : '#c6d1ea'} className="num">
              {sl.score === -1 ? 'DQ' : sl.score ?? (live ? '·' : '')}
            </text>
          </g>
        );
      })}
      {onStream && (
        <g transform={`translate(${n.w - 92},-9)`}>
          <rect width={84} height={16} rx={3} fill="#ff2fb4" />
          <text x={42} y={11.5} fontSize={9} fontWeight={700} textAnchor="middle" fill="#04060d" className="panel-title">
            ● {truncate(s.streamName!, 10)}
          </text>
        </g>
      )}
      {upset && (
        <g transform={`translate(${n.w - 64},${n.h - 7})`}>
          <rect width={58} height={15} rx={3} fill="#04060d" stroke="#ff2fb4" />
          <text x={29} y={11} fontSize={9} fontWeight={700} textAnchor="middle" fill="#ff2fb4" className="panel-title">
            UPSET ×{upset.factor}
          </text>
        </g>
      )}
      {live && !onStream && (
        <g transform={`translate(${n.w - 46},-8)`}>
          <rect width={40} height={15} rx={3} fill="#22e4ff" />
          <text x={20} y={11} fontSize={9} fontWeight={700} textAnchor="middle" fill="#04060d" className="panel-title">
            LIVE
          </text>
        </g>
      )}
    </motion.g>
  );
});

function CharImage({ id, x, y }: { id: number; x: number; y: number }) {
  const c = useStore((s) => s.characters[id]);
  const override = useStore((s) => s.iconOverrides[String(id)]);
  const src = override ?? c?.image;
  if (!src) return null;
  return <image href={src} x={x} y={y} width={16} height={16} preserveAspectRatio="xMidYMid meet" />;
}

function placeholder(sl: SetView['slots'][number], sets: Record<string, SetView>): string {
  if (sl.prereqType === 'set') {
    const from = sl.prereqId ? sets[sl.prereqId]?.identifier : null;
    const kind = sl.prereqPlacement === 2 ? 'Loser' : 'Winner';
    return from ? `${kind} of ${from}` : 'TBD';
  }
  if (sl.prereqType === 'bye') return 'Bye';
  return 'TBD';
}

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
