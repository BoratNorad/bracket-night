import { describe, expect, it } from 'vitest';
import { rateHistory, updateRating, winProbability } from '../shared/glicko2.js';

describe('glicko-2', () => {
  it('matches the worked example from the Glicko-2 paper', () => {
    const r = updateRating({ rating: 1500, rd: 200, vol: 0.06 }, [
      { opponent: { rating: 1400, rd: 30, vol: 0.06 }, score: 1 },
      { opponent: { rating: 1550, rd: 100, vol: 0.06 }, score: 0 },
      { opponent: { rating: 1700, rd: 300, vol: 0.06 }, score: 0 },
    ]);
    expect(r.rating).toBeCloseTo(1464.06, 1);
    expect(r.rd).toBeCloseTo(151.52, 1);
    expect(r.vol).toBeCloseTo(0.05999, 4);
  });

  it('win probability is symmetric and favors the higher rating', () => {
    const a = { rating: 1700, rd: 60 };
    const b = { rating: 1500, rd: 60 };
    const p = winProbability(a, b);
    expect(p).toBeGreaterThan(0.7);
    expect(p + winProbability(b, a)).toBeCloseTo(1, 10);
    expect(winProbability(a, a)).toBeCloseTo(0.5, 10);
  });

  it('rates a history: a consistent winner ends up on top', () => {
    const hist = [1, 2, 3, 4].flatMap((w) => [
      { periodKey: `e${w}`, periodTime: w, a: 'x', b: 'y', winner: 'x' },
      { periodKey: `e${w}`, periodTime: w, a: 'y', b: 'z', winner: 'y' },
    ]);
    const r = rateHistory(hist);
    expect(r.get('x')!.rating).toBeGreaterThan(r.get('y')!.rating);
    expect(r.get('y')!.rating).toBeGreaterThan(r.get('z')!.rating);
  });
});
