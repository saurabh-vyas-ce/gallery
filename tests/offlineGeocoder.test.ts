import { describe, expect, it } from 'vitest';
import { OfflineGeocoder } from '../electron/services/offlineGeocoder.ts';

describe('OfflineGeocoder', () => {
  const geocoder = new OfflineGeocoder();

  it('resolves known global cities to city and full English country names', () => {
    const paris = geocoder.lookup(48.8566, 2.3522);
    expect(paris).not.toBeNull();
    expect(paris!.city.toLowerCase()).toContain('paris');
    expect(paris!.country).toBe('France');
    expect(paris!.placeName).toContain('France');

    const tokyo = geocoder.lookup(35.6762, 139.6503);
    expect(tokyo).not.toBeNull();
    expect(tokyo!.country).toBe('Japan');

    const mumbai = geocoder.lookup(19.076, 72.8777);
    expect(mumbai).not.toBeNull();
    expect(mumbai!.country).toBe('India');
  });

  it('returns null for open-ocean coordinates far from any city', () => {
    expect(geocoder.lookup(0, -160)).toBeNull();
  });

  it('returns null for out-of-range or non-finite coordinates', () => {
    expect(geocoder.lookup(95, 10)).toBeNull();
    expect(geocoder.lookup(10, 200)).toBeNull();
    expect(geocoder.lookup(Number.NaN, 0)).toBeNull();
  });

  it('returns prominent cities in viewport bounds scaled by zoom for offline map labels', () => {
    const worldLabels = geocoder.getCitiesInBounds(
      { north: 70, south: -60, east: 170, west: -170 },
      2,
      25
    );
    expect(worldLabels.length).toBeGreaterThan(5);
    expect(worldLabels.every((c) => c.population >= 2_000_000)).toBe(true);

    const franceLabels = geocoder.getCitiesInBounds(
      { north: 49.5, south: 48.0, east: 3.5, west: 1.5 },
      10,
      20
    );
    expect(franceLabels.some((c) => c.name.toLowerCase().includes('paris'))).toBe(true);
  });
});
