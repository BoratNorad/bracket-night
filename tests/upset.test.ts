import { describe, expect, it } from 'vitest';
import { PLACEMENT_TIERS, seedTier, seedingPerformance, upsetFactor } from '../shared/upset.js';

describe('upset factor', () => {
  it('uses standard double-elim placement tiers', () => {
    expect(PLACEMENT_TIERS.slice(0, 14)).toEqual([1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97]);
  });

  it.each([
    [1, 0],
    [2, 1],
    [3, 2],
    [4, 3],
    [5, 4],
    [6, 4],
    [7, 5],
    [8, 5],
    [9, 6],
    [12, 6],
    [13, 7],
    [16, 7],
    [17, 8],
    [32, 9],
    [33, 10],
  ])('seed %i is tier %i', (seed, tier) => expect(seedTier(seed)).toBe(tier));

  it('is positive only when the worse seed wins', () => {
    expect(upsetFactor(4, 1)).toBe(3);
    expect(upsetFactor(17, 9)).toBe(2);
    expect(upsetFactor(8, 7)).toBe(0); // same tier
    expect(upsetFactor(1, 8)).toBe(0); // expected result
    expect(upsetFactor(33, 1)).toBe(10);
  });

  it('handles junk seeds', () => {
    expect(seedTier(0)).toBe(0);
    expect(seedTier(Number.NaN)).toBe(0);
  });

  it('SPR is positive when outperforming seed', () => {
    expect(seedingPerformance(9, 3)).toBe(4);
    expect(seedingPerformance(1, 5)).toBe(-4);
  });
});
