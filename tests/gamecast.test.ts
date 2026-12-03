import { describe, expect, it } from 'vitest';
import { ballOn, downsample, parseGameCast } from '../server/services/scores';
import { firstPoint, simplifyGeometry } from '../server/services/local';

describe('football ball spot', () => {
  it('measures from the possessing team’s own goal line', () => {
    expect(ballOn('KC 35', 'KC')).toBe(35);
    expect(ballOn('LAR 20', 'KC')).toBe(80);
    expect(ballOn('50', 'KC')).toBe(50);
    expect(ballOn('', 'KC')).toBe(null);
  });
});

describe('downsample', () => {
  it('keeps the ends and caps the length', () => {
    const xs = Array.from({ length: 500 }, (_, i) => i);
    const d = downsample(xs, 120);
    expect(d).toHaveLength(120);
    expect(d[0]).toBe(0);
    expect(d[119]).toBe(499);
    expect(downsample([1, 2, 3], 120)).toEqual([1, 2, 3]);
  });
});

describe('parseGameCast', () => {
  const summary = {
    header: { competitions: [{ competitors: [{ team: { id: '8', abbreviation: 'DET' } }, { team: { id: '29', abbreviation: 'MEM' } }] }] },
    winprobability: [{ homeWinPercentage: 0.5 }, { homeWinPercentage: 0.62 }],
    leaders: [{ team: { abbreviation: 'DET' }, leaders: [{ displayName: 'Points', leaders: [{ displayValue: '24', athlete: { shortName: 'D. Jenkins' } }] }] }],
    plays: [
      { text: 'Zach Edey makes dunk', shootingPlay: true, scoringPlay: true, scoreValue: 2, coordinate: { x: 25, y: 0 }, team: { id: '29' }, period: { number: 1 }, clock: { displayValue: '11:40' } },
      { text: 'Isaiah Joe misses 26-foot three point jumper', shootingPlay: true, scoringPlay: false, coordinate: { x: 2, y: 10 }, team: { id: '8' }, period: { number: 1 }, clock: { displayValue: '11:20' } },
      { text: 'John Collins makes free throw 1 of 2', shootingPlay: true, scoringPlay: true, type: { text: 'Free Throw - 1 of 2' }, coordinate: { x: -214748340, y: -214748365 }, team: { id: '8' } },
      { text: 'End of Game' },
    ],
  };
  const g = parseGameCast('nba', '1', summary);
  it('reads win probability, leaders, and shots (no free throws)', () => {
    expect(g.sport).toBe('basketball');
    expect(g.winProb).toEqual([0.5, 0.62]);
    expect(g.leaders[0]).toEqual({ team: 'DET', items: [{ label: 'Points', name: 'D. Jenkins', value: '24' }] });
    expect(g.shots).toEqual([
      { x: 25, y: 0, made: true, team: 'MEM', three: false },
      { x: 2, y: 10, made: false, team: 'DET', three: true },
    ]);
  });
  it('lists recent plays newest first, skipping period markers', () => {
    expect(g.plays[0].text).toMatch(/free throw/);
    expect(g.plays.some((p) => /End of Game/.test(p.text))).toBe(false);
    expect(g.plays.at(-1)).toMatchObject({ team: 'MEM', period: 1, clock: '11:40', scoring: true });
  });
});

describe('map geometry helpers', () => {
  it('finds the first point as [lat, lon]', () => {
    expect(firstPoint({ type: 'LineString', coordinates: [[-71.1, 42.3], [-71.2, 42.4]] })).toEqual([42.3, -71.1]);
    expect(firstPoint({ type: 'Point', coordinates: [-71.1, 42.3] })).toEqual([42.3, -71.1]);
    expect(firstPoint(null)).toBe(null);
  });
  it('simplifies long lines and flips to [lat, lon]', () => {
    const line = Array.from({ length: 1000 }, (_, i) => [-71 + i * 1e-4, 42 + i * 1e-4]);
    const [out] = simplifyGeometry({ type: 'MultiLineString', coordinates: [line] });
    expect(out.length).toBeLessThanOrEqual(121);
    expect(out[0]).toEqual([42, -71]);
    expect(out.at(-1)).toEqual([42.0999, -70.9001]);
  });
});
