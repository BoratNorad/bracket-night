import { describe, expect, it } from 'vitest';
import type { SetView } from '../shared/model.js';
import { applyByePassThrough, buildByePassThrough } from '../server/startgg/normalize.js';

const slot = (prereqType: string | null, prereqId: string | null, prereqPlacement: number | null) => ({ entrantId: null, prereqType, prereqId, prereqPlacement, score: null });
const set = (id: string, round: number, slots: SetView['slots']): SetView => ({
  id, groupId: 'g', round, fullRoundText: '', identifier: id, state: 'NOT_STARTED', queued: false, slots, winnerId: null, totalGames: null,
  startedAt: null, completedAt: null, updatedAt: null, streamName: null, station: null, games: [], isDQ: false, upset: null,
});

describe('bye pass-through (small brackets: Losers R1 is fed through hidden bye sets)', () => {
  // Visible: WR1 sets A, B and Losers R1 set J. Hidden: bye sets H1, H2 each fed by the loser of A / B.
  const visible = [
    set('A', 1, [slot('seed', 's1', null), slot('seed', 's8', null)]),
    set('B', 1, [slot('seed', 's4', null), slot('seed', 's5', null)]),
    set('J', -3, [slot('set', 'H1', 1), slot('set', 'H2', 1)]),
  ];
  const all = [
    ...visible,
    { id: 'H1', slots: [{ prereqType: 'set', prereqId: 'A', prereqPlacement: 2 }, { prereqType: 'bye', prereqId: null, prereqPlacement: null }] },
    { id: 'H2', slots: [{ prereqType: 'set', prereqId: 'B', prereqPlacement: 2 }, { prereqType: 'bye', prereqId: null, prereqPlacement: null }] },
  ];

  it('maps each hidden bye set to its single real feeder', () => {
    const map = buildByePassThrough(all, new Set(visible.map((s) => s.id)));
    expect([...map.keys()].sort()).toEqual(['H1', 'H2']);
    expect(map.get('H1')).toEqual({ prereqType: 'set', prereqId: 'A', prereqPlacement: 2 });
  });

  it('rewrites Losers R1 slots to "loser of A" / "loser of B"', () => {
    const sets = structuredClone(visible);
    applyByePassThrough(sets, buildByePassThrough(all, new Set(visible.map((s) => s.id))));
    expect(sets[2].slots.map((s) => [s.prereqId, s.prereqPlacement])).toEqual([
      ['A', 2],
      ['B', 2],
    ]);
    expect(sets[0].slots[0].prereqType).toBe('seed'); // untouched
  });

  it('follows chains of hidden sets and leaves unknown prereqs alone', () => {
    const chain = [
      { id: 'H3', slots: [{ prereqType: 'set', prereqId: 'H1', prereqPlacement: 1 }, { prereqType: 'bye', prereqId: null, prereqPlacement: null }] },
      { id: 'H1', slots: [{ prereqType: 'set', prereqId: 'A', prereqPlacement: 2 }, { prereqType: 'bye', prereqId: null, prereqPlacement: null }] },
    ];
    const s = [set('K', -4, [slot('set', 'H3', 1), slot('set', 'ghost', 1)])];
    applyByePassThrough(s, buildByePassThrough(chain, new Set(['K'])));
    expect(s[0].slots.map((x) => [x.prereqId, x.prereqPlacement])).toEqual([
      ['A', 2],
      ['ghost', 1],
    ]);
  });
});
