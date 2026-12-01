// Pure bracket layout from start.gg's prereq graph. No DOM; the SVG consumes the output.
//
// Rules:
//  - Winners sets have round > 0, losers sets round < 0.
//  - Grand Final = the winners-side set that has a prereq coming from a losers set.
//  - GF reset = a set whose set-prereqs all point at the GF.
//  - Columns come from round order. Rows come from a DFS over prereqs where every
//    slot that is not fed by an in-section set (seed, bye, hidden set, or a
//    loser dropping in from winners) takes one "leaf" row. A set sits at the
//    average of its slots' positions, which gives classic bracket spacing.

export interface LayoutSetInput {
  id: string;
  round: number;
  fullRoundText?: string;
  slots: { prereqType: string | null; prereqId: string | null; prereqPlacement: number | null }[];
}

export interface LayoutNode {
  id: string;
  x: number;
  y: number; // top
  w: number;
  h: number;
  col: number;
  section: 'winners' | 'losers' | 'finals';
}

export interface LayoutEdge {
  from: string;
  to: string;
  toSlot: number;
  path: string;
}

export interface RoundHeader {
  x: number;
  y: number;
  label: string;
  section: LayoutNode['section'];
}

export interface BracketLayout {
  nodes: Record<string, LayoutNode>;
  edges: LayoutEdge[];
  headers: RoundHeader[];
  width: number;
  height: number;
  sections: { winners: { y: number; h: number }; losers: { y: number; h: number } | null };
  gfId: string | null;
  resetId: string | null;
}

export interface LayoutOptions {
  nodeW?: number;
  nodeH?: number;
  colGap?: number;
  leaf?: number; // vertical px per leaf
  headerH?: number;
  sectionGap?: number;
  pad?: number;
}

const DEFAULTS: Required<LayoutOptions> = {
  nodeW: 220,
  nodeH: 58,
  colGap: 56,
  leaf: 36,
  headerH: 28,
  sectionGap: 56,
  pad: 16,
};

export function layoutBracket(sets: LayoutSetInput[], opts: LayoutOptions = {}): BracketLayout {
  const o = { ...DEFAULTS, ...opts };
  const byId = new Map(sets.map((s) => [s.id, s]));
  const setPrereqs = (s: LayoutSetInput) =>
    s.slots
      .map((sl, i) => ({ ...sl, i }))
      .filter((sl) => sl.prereqType === 'set' && sl.prereqId != null && byId.has(sl.prereqId));

  // Identify grand finals and reset.
  let gf: LayoutSetInput | null = null;
  for (const s of sets) {
    if (s.round <= 0) continue;
    if (setPrereqs(s).some((p) => (byId.get(p.prereqId!)?.round ?? 0) < 0)) {
      gf = s;
      break;
    }
  }
  let reset: LayoutSetInput | null = null;
  if (gf) {
    for (const s of sets) {
      if (s === gf) continue;
      const ps = setPrereqs(s);
      if (ps.length > 0 && ps.every((p) => p.prereqId === gf!.id)) {
        reset = s;
        break;
      }
    }
  }

  const isFinal = (s: LayoutSetInput) => s === gf || s === reset;
  const winners = sets.filter((s) => s.round > 0 && !isFinal(s));
  const losers = sets.filter((s) => s.round < 0 && !isFinal(s));

  const nodes: Record<string, LayoutNode> = {};
  const headers: RoundHeader[] = [];
  const colW = o.nodeW + o.colGap;

  // Lay out one section; returns its height.
  const layoutSection = (
    list: LayoutSetInput[],
    section: 'winners' | 'losers',
    top: number,
  ): number => {
    if (list.length === 0) return 0;
    const inSec = new Set(list.map((s) => s.id));
    const rounds = [...new Set(list.map((s) => Math.abs(s.round)))].sort((a, b) => a - b);
    const colOf = new Map(rounds.map((r, i) => [r, i]));
    // A child is an in-section prereq that ADVANCES into this set (winner of prereq).
    // Losers dropping in from winners are not in this section and become leaves.
    const children = (s: LayoutSetInput) =>
      s.slots.map((sl) =>
        sl.prereqType === 'set' && sl.prereqId && inSec.has(sl.prereqId) ? byId.get(sl.prereqId)! : null,
      );
    const referenced = new Set<string>();
    for (const s of list) for (const c of children(s)) if (c) referenced.add(c.id);
    const roots = list
      .filter((s) => !referenced.has(s.id))
      .sort((a, b) => Math.abs(b.round) - Math.abs(a.round) || a.id.localeCompare(b.id));

    let leaf = 0;
    const center = new Map<string, number>(); // center y in leaf units
    const visiting = new Set<string>();
    const place = (s: LayoutSetInput): number => {
      const done = center.get(s.id);
      if (done != null) return done;
      if (visiting.has(s.id)) return leaf; // cycle guard (malformed data)
      visiting.add(s.id);
      const pos: number[] = [];
      const kids = children(s);
      for (const k of kids) {
        if (k) pos.push(place(k));
        else pos.push(leaf++ + 0.5);
      }
      if (pos.length === 0) pos.push(leaf++ + 0.5);
      const c = pos.reduce((a, b) => a + b, 0) / pos.length;
      center.set(s.id, c);
      visiting.delete(s.id);
      return c;
    };
    for (const r of roots) place(r);
    for (const s of list) place(s); // orphans

    const bodyTop = top + o.headerH;
    for (const s of list) {
      const col = colOf.get(Math.abs(s.round))!;
      const cy = bodyTop + center.get(s.id)! * o.leaf;
      nodes[s.id] = {
        id: s.id,
        x: o.pad + col * colW,
        y: cy - o.nodeH / 2,
        w: o.nodeW,
        h: o.nodeH,
        col,
        section,
      };
    }
    // Resolve vertical overlaps inside a column (possible with irregular data).
    const byCol = new Map<number, LayoutNode[]>();
    for (const s of list) {
      const n = nodes[s.id];
      byCol.set(n.col, [...(byCol.get(n.col) ?? []), n]);
    }
    for (const col of byCol.values()) {
      col.sort((a, b) => a.y - b.y);
      for (let i = 1; i < col.length; i++) {
        const minY = col[i - 1].y + o.nodeH + 6;
        if (col[i].y < minY) col[i].y = minY;
      }
    }
    for (const r of rounds) {
      const sample = list.find((s) => Math.abs(s.round) === r)!;
      headers.push({
        x: o.pad + colOf.get(r)! * colW,
        y: top,
        label: sample.fullRoundText || `${section === 'winners' ? 'W' : 'L'}R${r}`,
        section,
      });
    }
    let bottom = bodyTop;
    for (const s of list) bottom = Math.max(bottom, nodes[s.id].y + o.nodeH);
    return bottom - top;
  };

  const wTop = o.pad;
  const wH = layoutSection(winners, 'winners', wTop);
  const lTop = wTop + wH + (wH ? o.sectionGap : 0);
  const lH = layoutSection(losers, 'losers', lTop);

  const maxCol = Math.max(
    -1,
    ...Object.values(nodes).map((n) => n.col),
  );
  const finalsCol = maxCol + 1;
  const wf = gf ? setPrereqs(gf).map((p) => nodes[p.prereqId!]).find((n) => n?.section === 'winners') : undefined;
  if (gf) {
    const y = wf ? wf.y : wTop + o.headerH;
    nodes[gf.id] = { id: gf.id, x: o.pad + finalsCol * colW, y, w: o.nodeW, h: o.nodeH, col: finalsCol, section: 'finals' };
    headers.push({ x: nodes[gf.id].x, y: wTop, label: gf.fullRoundText || 'Grand Final', section: 'finals' });
  }
  if (reset && gf) {
    const y = nodes[gf.id].y;
    nodes[reset.id] = { id: reset.id, x: o.pad + (finalsCol + 1) * colW, y, w: o.nodeW, h: o.nodeH, col: finalsCol + 1, section: 'finals' };
    headers.push({ x: nodes[reset.id].x, y: wTop, label: reset.fullRoundText || 'Grand Final Reset', section: 'finals' });
  }

  // Edges: winner-advancement only (prereqPlacement 1, or GF from losers final).
  const edges: LayoutEdge[] = [];
  for (const s of sets) {
    const to = nodes[s.id];
    if (!to) continue;
    s.slots.forEach((sl, i) => {
      if (sl.prereqType !== 'set' || !sl.prereqId) return;
      const from = nodes[sl.prereqId];
      if (!from) return;
      const advancing = sl.prereqPlacement == null || sl.prereqPlacement === 1;
      const sameSection = from.section === to.section;
      const intoFinals = to.section === 'finals';
      if (!advancing && !(intoFinals && s === reset)) return;
      if (!sameSection && !intoFinals) return;
      if (s === reset && i > 0) return; // one connector GF → reset is enough
      const x1 = from.x + from.w;
      const y1 = from.y + from.h / 2;
      const x2 = to.x;
      const slotOffset = s.slots.length > 1 ? (i === 0 ? -o.nodeH / 4 : o.nodeH / 4) : 0;
      const y2 = to.y + to.h / 2 + (s === reset ? 0 : slotOffset);
      const mx = x2 - o.colGap / 2;
      edges.push({ from: from.id, to: to.id, toSlot: i, path: `M${x1},${y1} H${mx} V${y2} H${x2}` });
    });
  }

  let width = 0;
  let height = 0;
  for (const n of Object.values(nodes)) {
    width = Math.max(width, n.x + n.w + o.pad);
    height = Math.max(height, n.y + n.h + o.pad);
  }
  return {
    nodes,
    edges,
    headers,
    width,
    height,
    sections: { winners: { y: wTop, h: wH }, losers: losers.length ? { y: lTop, h: lH } : null },
    gfId: gf?.id ?? null,
    resetId: reset?.id ?? null,
  };
}

/** Synthetic double-elimination bracket of size 2^k (k ≥ 2), shaped like start.gg data. Used by tests and demo stress. */
export function syntheticDoubleElim(k: number): LayoutSetInput[] {
  const sets: LayoutSetInput[] = [];
  const W: string[][] = [];
  const seed = () => ({ prereqType: 'seed', prereqId: 's', prereqPlacement: null });
  const from = (id: string, p: number) => ({ prereqType: 'set', prereqId: id, prereqPlacement: p });
  for (let r = 1; r <= k; r++) {
    W[r] = [];
    const n = 1 << (k - r);
    for (let i = 0; i < n; i++) {
      const id = `W${r}-${i}`;
      W[r].push(id);
      sets.push({
        id,
        round: r,
        fullRoundText: `Winners Round ${r}`,
        slots: r === 1 ? [seed(), seed()] : [from(W[r - 1][2 * i], 1), from(W[r - 1][2 * i + 1], 1)],
      });
    }
  }
  // Losers: LR1 takes WR1 losers in pairs; then alternate drop-in rounds and halving rounds.
  let prev: string[] = [];
  let lr = 1;
  const first = W[1];
  for (let i = 0; i < first.length / 2; i++) {
    const id = `L${lr}-${i}`;
    prev.push(id);
    sets.push({ id, round: -lr, fullRoundText: `Losers Round ${lr}`, slots: [from(first[2 * i], 2), from(first[2 * i + 1], 2)] });
  }
  for (let wr = 2; wr <= k; wr++) {
    // drop-in round
    lr++;
    const drop: string[] = [];
    prev.forEach((p, i) => {
      const id = `L${lr}-${i}`;
      drop.push(id);
      sets.push({ id, round: -lr, fullRoundText: `Losers Round ${lr}`, slots: [from(p, 1), from(W[wr][W[wr].length - 1 - i] ?? W[wr][0], 2)] });
    });
    prev = drop;
    if (prev.length > 1) {
      lr++;
      const half: string[] = [];
      for (let i = 0; i < prev.length / 2; i++) {
        const id = `L${lr}-${i}`;
        half.push(id);
        sets.push({ id, round: -lr, fullRoundText: `Losers Round ${lr}`, slots: [from(prev[2 * i], 1), from(prev[2 * i + 1], 1)] });
      }
      prev = half;
    }
  }
  const lf = prev[0];
  const wf = W[k][0];
  sets.push({ id: 'GF', round: k + 1, fullRoundText: 'Grand Final', slots: [from(wf, 1), from(lf, 1)] });
  sets.push({ id: 'GFR', round: k + 2, fullRoundText: 'Grand Final Reset', slots: [from('GF', 1), from('GF', 2)] });
  return sets;
}
