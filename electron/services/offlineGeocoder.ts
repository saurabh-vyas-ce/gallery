import type { GeoBounds, MapCityLabel } from '../../src/shared/types.ts';
import { getNodeRequire } from './cjsRequire.ts';

interface AllTheCitiesEntry {
  cityId: number;
  name: string;
  country: string;
  adminCode?: string;
  population: number;
  loc: {
    type: 'Point';
    coordinates: [number, number]; // [lon, lat]
  };
}

interface CompactCity {
  name: string;
  countryCode: string;
  adminCode: string;
  lat: number;
  lon: number;
  population: number;
}

export interface OfflineGeocodeResult {
  placeName: string;
  city: string;
  region?: string;
  country: string;
}

const EARTH_RADIUS_KM = 6371;
const DEFAULT_MAX_DISTANCE_KM = 150;
const DEG_TO_RAD = Math.PI / 180;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function wrapLonBucket(lonDeg: number): number {
  let wrapped = Math.floor(lonDeg);
  while (wrapped < -180) wrapped += 360;
  while (wrapped >= 180) wrapped -= 360;
  return wrapped;
}

/**
 * Instant offline reverse geocoder backed by the `all-the-cities` dataset
 * indexed into a 1° x 1° spatial grid.
 */
export class OfflineGeocoder {
  private grid: Map<string, CompactCity[]> | null = null;
  private majorCities: CompactCity[] = [];
  private countryNames: Intl.DisplayNames | null = null;

  constructor(private readonly maxDistanceKm = DEFAULT_MAX_DISTANCE_KM) {}

  private ensureIndex(): Map<string, CompactCity[]> {
    if (this.grid) return this.grid;

    try {
      this.countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      this.countryNames = null;
    }

    const req = getNodeRequire();
    const rawCities = req('all-the-cities') as AllTheCitiesEntry[];
    const grid = new Map<string, CompactCity[]>();

    for (const c of rawCities) {
      const coords = c.loc?.coordinates;
      if (!coords || coords.length < 2) continue;
      const lon = Number(coords[0]);
      const lat = Number(coords[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

      const entry: CompactCity = {
        name: c.name,
        countryCode: c.country,
        adminCode: c.adminCode ?? '',
        lat,
        lon,
        population: c.population || 0,
      };
      if (entry.population >= 150_000) {
        this.majorCities.push(entry);
      }
      const key = `${Math.floor(lat)},${wrapLonBucket(lon)}`;
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(entry);
    }

    this.majorCities.sort((a, b) => b.population - a.population);
    this.grid = grid;
    return this.grid;
  }

  private resolveCountryName(code: string): string {
    if (!code) return '';
    try {
      return this.countryNames?.of(code.toUpperCase()) || code;
    } catch {
      return code;
    }
  }

  /**
   * Resolves a WGS84 `(latitude, longitude)` pair to the nearest known city/country,
   * or `null` when coordinates are invalid or farther than `maxDistanceKm` from any city.
   */
  lookup(latitude: number, longitude: number): OfflineGeocodeResult | null {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return null;
    }

    const grid = this.ensureIndex();
    const latBucket = Math.floor(latitude);
    const lonBucket = wrapLonBucket(longitude);

    // Search a 3x3 ring first (covering ~111km), expanding to 5x5 (~222km) if sparse.
    let best: CompactCity | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    const searchRadius = (radiusDeg: number): void => {
      for (let dLat = -radiusDeg; dLat <= radiusDeg; dLat++) {
        const bLat = latBucket + dLat;
        if (bLat < -90 || bLat > 90) continue;
        for (let dLon = -radiusDeg; dLon <= radiusDeg; dLon++) {
          const bLon = wrapLonBucket(lonBucket + dLon);
          const bucket = grid.get(`${bLat},${bLon}`);
          if (!bucket) continue;
          for (const candidate of bucket) {
            const distKm = haversineKm(latitude, longitude, candidate.lat, candidate.lon);
            if (distKm > this.maxDistanceKm) continue;
            // Slight tie-breaker favoring major cities only when distances are very close
            const effectiveDist = distKm - Math.min(3, Math.log10(candidate.population + 1) * 0.4);
            if (effectiveDist < bestScore) {
              bestScore = effectiveDist;
              best = candidate;
            }
          }
        }
      }
    };

    searchRadius(1);
    if (!best) {
      searchRadius(2);
    }

    if (!best) return null;

    const chosen: CompactCity = best;
    const country = this.resolveCountryName(chosen.countryCode);
    const region =
      chosen.adminCode && /[a-zA-Z]/.test(chosen.adminCode)
        ? chosen.adminCode
        : undefined;
    const placeName = country ? `${chosen.name}, ${country}` : chosen.name;

    return {
      placeName,
      city: chosen.name,
      region,
      country,
    };
  }

  /**
   * Returns prominent city labels within `bounds` scaled by Leaflet `zoom` so
   * the offline vector map displays non-overlapping labels at any scale.
   */
  getCitiesInBounds(bounds: GeoBounds, zoom: number, maxLabels = 45): MapCityLabel[] {
    const grid = this.ensureIndex();

    const minPop =
      zoom <= 2
        ? 2_000_000
        : zoom <= 4
          ? 450_000
          : zoom <= 6
            ? 150_000
            : zoom <= 8
              ? 35_000
              : zoom <= 10
                ? 8_000
                : 0;

    const south = Math.max(-85, Math.min(85, bounds.south));
    const north = Math.max(-85, Math.min(85, bounds.north));
    const crossesAntimeridian = bounds.west > bounds.east;
    const lonMatches = (lon: number): boolean =>
      crossesAntimeridian
        ? lon >= bounds.west || lon <= bounds.east
        : lon >= bounds.west && lon <= bounds.east;

    let candidates: CompactCity[] = [];

    // Fast path for zoomed-out views: scan pre-sorted majorCities list instead of thousands of 1° cells
    if (minPop >= 150_000) {
      for (const c of this.majorCities) {
        if (c.population < minPop) break;
        if (c.lat >= south && c.lat <= north && lonMatches(c.lon)) {
          candidates.push(c);
        }
      }
    } else {
      const minLatB = Math.floor(south);
      const maxLatB = Math.floor(north);
      const lonRanges: Array<[number, number]> = crossesAntimeridian
        ? [
            [Math.floor(bounds.west), 179],
            [-180, Math.floor(bounds.east)],
          ]
        : [[Math.max(-180, Math.floor(bounds.west)), Math.min(179, Math.floor(bounds.east))]];

      for (let bLat = minLatB; bLat <= maxLatB; bLat++) {
        for (const [minLonB, maxLonB] of lonRanges) {
          for (let bLon = minLonB; bLon <= maxLonB; bLon++) {
            const bucket = grid.get(`${bLat},${bLon}`);
            if (!bucket) continue;
            for (const c of bucket) {
              if (
                c.population >= minPop &&
                c.lat >= south &&
                c.lat <= north &&
                lonMatches(c.lon)
              ) {
                candidates.push(c);
              }
            }
          }
        }
      }
      candidates.sort((a, b) => b.population - a.population);
    }

    // Greedily thin nearby cities so labels stay readable
    const minDegSep = 22 / Math.pow(2, Math.max(0, zoom - 1));
    const selected: MapCityLabel[] = [];
    for (const c of candidates) {
      let tooClose = false;
      for (const existing of selected) {
        if (
          Math.abs(c.lat - existing.latitude) < minDegSep * 0.65 &&
          Math.abs(c.lon - existing.longitude) < minDegSep * 1.4
        ) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      selected.push({
        name: c.name,
        country: this.resolveCountryName(c.countryCode),
        latitude: c.lat,
        longitude: c.lon,
        population: c.population,
      });
      if (selected.length >= maxLabels) break;
    }

    return selected;
  }
}

let sharedOfflineGeocoder: OfflineGeocoder | null = null;

export function getSharedOfflineGeocoder(): OfflineGeocoder {
  if (!sharedOfflineGeocoder) {
    sharedOfflineGeocoder = new OfflineGeocoder();
  }
  return sharedOfflineGeocoder;
}
