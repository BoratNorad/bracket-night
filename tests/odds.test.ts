import { describe, expect, it } from 'vitest';
import { american, decimal, formatAmerican, oddsTitle } from '../shared/odds';

describe('betting odds from win probability', () => {
  it('prices favorites negative and underdogs positive', () => {
    expect(american(0.6)).toBe(-150);
    expect(american(0.4)).toBe(150);
    expect(american(0.75)).toBe(-300);
    expect(american(0.2)).toBe(400);
  });
  it('rounds to sportsbook steps of 5 and calls coin flips EVEN', () => {
    expect(american(0.66)).toBe(-195); // exact −194.1
    expect(formatAmerican(0.5)).toBe('EVEN');
    expect(formatAmerican(0.505)).toBe('EVEN');
    expect(formatAmerican(0.6)).toBe('−150');
    expect(formatAmerican(0.4)).toBe('+150');
  });
  it('clamps certainties so odds stay finite', () => {
    expect(american(1)).toBe(-9900);
    expect(american(0)).toBe(9900);
  });
  it('gives decimal odds and a combined tooltip', () => {
    expect(decimal(0.5)).toBe('2.00');
    expect(decimal(0.6)).toBe('1.67');
    expect(oddsTitle(0.6)).toBe('−150 · 1.67 decimal · 60% implied');
  });
});
