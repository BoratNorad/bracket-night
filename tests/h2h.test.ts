import { describe, expect, it } from 'vitest';
import { computeH2H, mergeH2H, type H2HSet } from '../shared/h2h.js';

const set = (id: string, w: string, players: [string, string], t: number, extra: Partial<H2HSet> = {}): H2HSet => ({
  id,
  completedAt: t,
  eventName: `Weekly ${t}`,
  isOnline: false,
  winnerPlayerId: w,
  playerIds: players,
  scores: [2, 1],
  ...extra,
});

describe('computeH2H', () => {
  const sets = [
    set('1', 'a', ['a', 'b'], 100),
    set('2', 'b', ['b', 'a'], 300),
    set('3', 'a', ['a', 'b'], 200),
    set('4', 'a', ['a', 'c'], 400), // other opponent
    set('5', 'b', ['a', 'b'], 500, { isOnline: true }),
    set('6', 'a', ['a', 'b'], 600, { scores: [0, -1] }), // DQ
    set('1', 'a', ['a', 'b'], 100), // duplicate id (e.g. tonight + history overlap)
  ];

  it('counts only sets between the two players, deduped, offline, non-DQ', () => {
    const r = computeH2H(sets, 'a', 'b');
    expect([r.aWins, r.bWins]).toEqual([2, 1]);
    expect(r.last?.id).toBe('2');
  });

  it('is symmetric', () => {
    const r = computeH2H(sets, 'b', 'a');
    expect([r.aWins, r.bWins]).toEqual([1, 2]);
  });

  it('can include online sets and DQs on request', () => {
    const r = computeH2H(sets, 'a', 'b', { includeOnline: true, includeDQ: true });
    expect([r.aWins, r.bWins]).toEqual([3, 2]);
    expect(r.last?.id).toBe('6');
  });

  it('returns zeros for strangers and self', () => {
    expect(computeH2H(sets, 'a', 'z')).toMatchObject({ aWins: 0, bWins: 0, last: null });
    expect(computeH2H(sets, 'a', 'a')).toMatchObject({ aWins: 0, bWins: 0 });
  });
});

describe('mergeH2H', () => {
  it('adds tonight when external history has not ingested tonight', () => {
    expect(mergeH2H({ aWins: 6, bWins: 4 }, { aWins: 1, bWins: 0 }, false)).toEqual({ aWins: 7, bWins: 4, tonightA: 1, tonightB: 0 });
  });

  it('never double-counts once tonight is ingested', () => {
    expect(mergeH2H({ aWins: 7, bWins: 4 }, { aWins: 1, bWins: 0 }, true)).toEqual({ aWins: 7, bWins: 4, tonightA: 1, tonightB: 0 });
  });
});
