import { describe, expect, it } from 'vitest';
import { nwsCode, windChill } from '../server/services/local';

describe('NWS weather mapping', () => {
  it('maps short forecasts to WMO codes', () => {
    expect(nwsCode('Sunny')).toBe(0);
    expect(nwsCode('Mostly Sunny')).toBe(1);
    expect(nwsCode('Partly Cloudy')).toBe(2);
    expect(nwsCode('Mostly Cloudy')).toBe(3);
    expect(nwsCode('Chance Rain Showers')).toBe(80);
    expect(nwsCode('Light Snow')).toBe(73);
    expect(nwsCode('Slight Chance Showers And Thunderstorms')).toBe(95);
    expect(nwsCode('Freezing Rain')).toBe(66);
  });
  it('computes wind chill only when cold and windy', () => {
    expect(windChill(30, 15)).toBe(19);
    expect(windChill(55, 20)).toBe(55);
    expect(windChill(30, 2)).toBe(30);
  });
});
