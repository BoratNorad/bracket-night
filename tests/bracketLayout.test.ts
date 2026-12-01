import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { layoutBracket, syntheticDoubleElim, type BracketLayout, type LayoutSetInput } from '../shared/bracketLayout.js';

function assertNoOverlaps(l: BracketLayout) {
  const nodes = Object.values(l.nodes);
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false);
    }
}

function assertEdgesFlowRight(l: BracketLayout) {
  for (const e of l.edges) expect(l.nodes[e.to].col, `${e.from}→${e.to}`).toBeGreaterThan(l.nodes[e.from].col);
}

describe('bracket layout: synthetic 32-entrant double elimination', () => {
  const sets = syntheticDoubleElim(5);
  const l = layoutBracket(sets);

  it('places every set', () => expect(Object.keys(l.nodes).length).toBe(sets.length));
  it('has no overlapping nodes', () => assertNoOverlaps(l));
  it('edges always go to a later column', () => assertEdgesFlowRight(l));

  it('finds grand finals and the reset and puts them right of everything', () => {
    expect(l.gfId).toBe('GF');
    expect(l.resetId).toBe('GFR');
    const maxOther = Math.max(...Object.values(l.nodes).filter((n) => n.section !== 'finals').map((n) => n.x));
    expect(l.nodes.GF.x).toBeGreaterThan(maxOther);
    expect(l.nodes.GFR.x).toBeGreaterThan(l.nodes.GF.x);
    expect(l.nodes.GFR.y).toBe(l.nodes.GF.y);
  });

  it('winners round 1 has 16 sets in column 0 and losers sit below winners', () => {
    const w1 = Object.values(l.nodes).filter((n) => n.section === 'winners' && n.col === 0);
    expect(w1.length).toBe(16);
    const winnersBottom = Math.max(...Object.values(l.nodes).filter((n) => n.section === 'winners').map((n) => n.y + n.h));
    const losersTop = Math.min(...Object.values(l.nodes).filter((n) => n.section === 'losers').map((n) => n.y));
    expect(losersTop).toBeGreaterThan(winnersBottom);
  });

  it('a winners set is vertically centered between its two feeders', () => {
    const w2 = l.nodes['W2-0'];
    const a = l.nodes['W1-0'];
    const b = l.nodes['W1-1'];
    expect(w2.y + w2.h / 2).toBeCloseTo((a.y + a.h / 2 + b.y + b.h / 2) / 2, 5);
  });

  it('draws only advancement edges (no loser drop-in criss-cross)', () => {
    for (const e of l.edges) expect(l.nodes[e.from].section === l.nodes[e.to].section || l.nodes[e.to].section === 'finals').toBe(true);
    expect(l.edges.some((e) => e.from === 'GF' && e.to === 'GFR')).toBe(true);
  });
});

describe('bracket layout: other sizes and shapes', () => {
  it.each([2, 3, 4, 6])('2^%i double elim lays out cleanly', (k) => {
    const l = layoutBracket(syntheticDoubleElim(k));
    assertNoOverlaps(l);
    assertEdgesFlowRight(l);
  });

  it('handles single elimination (no losers, no GF)', () => {
    const se = syntheticDoubleElim(3).filter((s) => s.round > 0 && s.id !== 'GF' && s.id !== 'GFR');
    const l = layoutBracket(se);
    expect(l.sections.losers).toBeNull();
    expect(l.gfId).toBeNull();
    assertNoOverlaps(l);
  });

  it('survives prereqs pointing at missing sets and cycles', () => {
    const weird: LayoutSetInput[] = [
      { id: 'a', round: 1, slots: [{ prereqType: 'set', prereqId: 'ghost', prereqPlacement: 1 }, { prereqType: 'seed', prereqId: '1', prereqPlacement: null }] },
      { id: 'b', round: 2, slots: [{ prereqType: 'set', prereqId: 'c', prereqPlacement: 1 }, { prereqType: 'set', prereqId: 'a', prereqPlacement: 1 }] },
      { id: 'c', round: 2, slots: [{ prereqType: 'set', prereqId: 'b', prereqPlacement: 1 }] },
    ];
    const l = layoutBracket(weird);
    expect(Object.keys(l.nodes).sort()).toEqual(['a', 'b', 'c']);
    assertNoOverlaps(l);
  });
});

describe('bracket layout: recorded real tournament (8 entrants, no GF reset)', () => {
  const fx = JSON.parse(fs.readFileSync('server/fixtures/demo.json', 'utf8'));
  const sets = Object.values(fx.data.sets) as LayoutSetInput[];
  const l = layoutBracket(sets);

  it('places all sets with no overlaps', () => {
    expect(Object.keys(l.nodes).length).toBe(sets.length);
    assertNoOverlaps(l);
    assertEdgesFlowRight(l);
  });

  it('identifies the grand final and no reset', () => {
    const gf = sets.find((s) => s.fullRoundText === 'Grand Final')!;
    expect(l.gfId).toBe(gf.id);
    expect(l.resetId).toBeNull();
  });
});
