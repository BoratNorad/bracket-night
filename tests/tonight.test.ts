import { describe, expect, it } from 'vitest';
import { isTonight } from '../shared/tonight';

const at = (h: number, m = 0, day = 3) => new Date(2026, 11, day, h, m).toISOString();
const now = new Date(2026, 11, 3, 18, 0);

describe('isTonight', () => {
  it('keeps live games regardless of start time', () => {
    expect(isTonight({ state: 'in', startTime: at(10) }, now)).toBe(true);
    expect(isTonight({ state: 'in', startTime: null }, now)).toBe(true);
  });
  it('keeps evening games today, upcoming or final', () => {
    expect(isTonight({ state: 'pre', startTime: at(20, 15) }, now)).toBe(true);
    expect(isTonight({ state: 'post', startTime: at(16) }, now)).toBe(true);
  });
  it('drops daytime games and other days', () => {
    expect(isTonight({ state: 'post', startTime: at(12, 30) }, now)).toBe(false);
    expect(isTonight({ state: 'pre', startTime: at(20, 0, 4) }, now)).toBe(false);
    expect(isTonight({ state: 'pre', startTime: null }, now)).toBe(false);
  });
});
