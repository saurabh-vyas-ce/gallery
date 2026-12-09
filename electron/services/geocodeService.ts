import { EventEmitter } from 'node:events';
import type {
  ExifMetadata,
  GeocodeProgress,
  GeocodeStatus,
} from '../../src/shared/types.ts';
import type { IDatabaseAdapter, MediaGeoUpdate } from './database.ts';
import { getSharedOfflineGeocoder, OfflineGeocoder } from './offlineGeocoder.ts';

export interface GeocodeServiceOptions {
  fetchFn?: typeof fetch;
  minRequestIntervalMs?: number;
  offlineGeocoder?: OfflineGeocoder;
  userAgent?: string;
}

interface NominatimResponse {
  display_name?: string;
  address?: {
    attraction?: string;
    tourism?: string;
    amenity?: string;
    historic?: string;
    leisure?: string;
    neighbourhood?: string;
    suburb?: string;
    road?: string;
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    county?: string;
    state_district?: string;
    state?: string;
    region?: string;
    province?: string;
    country?: string;
  };
}

/** Rounds coordinates to ~110 m grid cells for cache key deduplication. */
export function makeGeoCacheKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(3)},${longitude.toFixed(3)}`;
}

function buildReadableNominatimPlace(data: NominatimResponse): {
  placeName?: string;
  city?: string;
  region?: string;
  country?: string;
} {
  const addr = data.address ?? {};
  const city =
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.county ||
    addr.state_district ||
    undefined;
  const region = addr.state || addr.region || addr.province || undefined;
  const country = addr.country || undefined;

  const streetOrLandmark =
    addr.attraction ||
    addr.tourism ||
    addr.historic ||
    addr.amenity ||
    addr.leisure ||
    addr.neighbourhood ||
    addr.suburb ||
    addr.road ||
    undefined;

  const parts: string[] = [];
  for (const part of [streetOrLandmark, city, country]) {
    if (part && !parts.includes(part)) {
      parts.push(part);
    }
  }

  const placeName =
    parts.length > 0
      ? parts.join(', ')
      : data.display_name?.split(',').slice(0, 3).join(',').trim() || undefined;

  return { placeName, city, region, country };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Coordinates EXIF GPS backfilling, offline city/country matching, and
 * rate-limited background online reverse geocoding via OpenStreetMap Nominatim.
 */
export class GeocodeService extends EventEmitter {
  private readonly fetchFn: typeof fetch;
  private readonly minRequestIntervalMs: number;
  private offlineGeocoder: OfflineGeocoder | null;
  private readonly userAgent: string;

  private status: GeocodeStatus = 'idle';
  private paused = false;
  private stopRequested = false;
  private activePromise: Promise<void> | null = null;
  private lastApiCallAt = 0;

  private progress: GeocodeProgress = {
    status: 'idle',
    totalPending: 0,
    processed: 0,
    cachedHits: 0,
    apiRequests: 0,
    currentPlace: '',
  };

  constructor(
    private readonly db: IDatabaseAdapter,
    options: GeocodeServiceOptions = {}
  ) {
    super();
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.minRequestIntervalMs = options.minRequestIntervalMs ?? 1100;
    this.offlineGeocoder = options.offlineGeocoder ?? null;
    this.userAgent = options.userAgent ?? 'FastLocalGallery/1.0 (local desktop photo library)';
  }

  private getOfflineGeocoder(): OfflineGeocoder {
    if (!this.offlineGeocoder) {
      this.offlineGeocoder = getSharedOfflineGeocoder();
    }
    return this.offlineGeocoder;
  }

  getProgress(): GeocodeProgress {
    return { ...this.progress };
  }

  private emitProgress(patch: Partial<GeocodeProgress>): void {
    this.progress = { ...this.progress, ...patch };
    this.emit('progress', this.getProgress());
  }

  /**
   * Populates missing `latitude`/`longitude` columns from stored `exif_json`,
   * then resolves missing offline place metadata using `all-the-cities`.
   */
  async backfillFromExif(): Promise<{ coordsUpdated: number; offlineGeocoded: number }> {
    let coordsUpdated = 0;
    let offlineGeocoded = 0;

    const missingCoords = await this.db.getMediaMissingLatLonFromExif();
    if (missingCoords.length > 0) {
      const coordUpdates: MediaGeoUpdate[] = [];
      for (const row of missingCoords) {
        try {
          const parsed = JSON.parse(row.exifJson) as ExifMetadata;
          if (
            typeof parsed.latitude === 'number' &&
            Number.isFinite(parsed.latitude) &&
            typeof parsed.longitude === 'number' &&
            Number.isFinite(parsed.longitude)
          ) {
            const offline = this.getOfflineGeocoder().lookup(parsed.latitude, parsed.longitude);
            coordUpdates.push({
              id: row.id,
              latitude: parsed.latitude,
              longitude: parsed.longitude,
              placeName: offline?.placeName,
              city: offline?.city,
              region: offline?.region,
              country: offline?.country,
              geocodeSource: offline ? 'offline' : undefined,
            });
            coordsUpdated++;
            if (offline) offlineGeocoded++;
          }
        } catch {
          // Ignore malformed exif_json rows
        }
      }
      if (coordUpdates.length > 0) {
        await this.db.updateMediaGeoBatch(coordUpdates);
      }
    }

    const missingPlace = await this.db.getMediaMissingOfflinePlace();
    if (missingPlace.length > 0) {
      const placeUpdates: MediaGeoUpdate[] = [];
      for (const row of missingPlace) {
        const offline = this.getOfflineGeocoder().lookup(row.latitude, row.longitude);
        if (offline) {
          placeUpdates.push({
            id: row.id,
            placeName: offline.placeName,
            city: offline.city,
            region: offline.region,
            country: offline.country,
            geocodeSource: 'offline',
          });
          offlineGeocoded++;
        }
      }
      if (placeUpdates.length > 0) {
        await this.db.updateMediaGeoBatch(placeUpdates);
      }
    }

    if (coordsUpdated > 0 || offlineGeocoded > 0) {
      this.emit('updated');
    }

    return { coordsUpdated, offlineGeocoded };
  }

  /**
   * Starts optional background street-level reverse geocoding via OpenStreetMap Nominatim.
   * Respects 1 req / 1.1 s rate limit and deduplicates nearby photos via SQLite `geocode_cache`.
   */
  async enrichOnline(driveId: string | 'all' = 'all'): Promise<void> {
    if (this.activePromise) {
      if (this.paused) {
        this.resume();
      }
      return this.activePromise;
    }

    this.paused = false;
    this.stopRequested = false;
    this.status = 'running';

    this.activePromise = (async () => {
      try {
        // Ensure offline metadata & EXIF coordinates are populated first
        await this.backfillFromExif();
        const pending = await this.db.getMediaPendingOnlineGeocode(driveId);

        this.emitProgress({
          status: pending.length === 0 ? 'completed' : 'running',
          totalPending: pending.length,
          processed: 0,
          cachedHits: 0,
          apiRequests: 0,
          currentPlace: '',
          error: undefined,
        });

        if (pending.length === 0) {
          this.status = 'completed';
          return;
        }

        let processed = 0;
        let cachedHits = 0;
        let apiRequests = 0;
        let pendingUpdates: MediaGeoUpdate[] = [];

        const flushUpdates = async (): Promise<void> => {
          if (pendingUpdates.length === 0) return;
          const batch = pendingUpdates;
          pendingUpdates = [];
          await this.db.updateMediaGeoBatch(batch);
          this.emit('updated');
        };

        for (const item of pending) {
          while (this.paused && !this.stopRequested) {
            if (this.status !== 'paused') {
              this.status = 'paused';
              this.emitProgress({ status: 'paused' });
            }
            await delay(150);
          }

          if (this.stopRequested) {
            await flushUpdates();
            this.status = 'stopped';
            this.emitProgress({ status: 'stopped', currentPlace: '' });
            return;
          }

          if (this.status !== 'running') {
            this.status = 'running';
            this.emitProgress({ status: 'running' });
          }

          const coordKey = makeGeoCacheKey(item.latitude, item.longitude);
          const cached = await this.db.getGeocodeCache(coordKey);
          if (cached && cached.source === 'nominatim') {
            cachedHits++;
            pendingUpdates.push({
              id: item.id,
              placeName: cached.placeName,
              city: cached.city,
              region: cached.region,
              country: cached.country,
              geocodeSource: 'nominatim',
            });
            processed++;
            this.emitProgress({
              processed,
              cachedHits,
              apiRequests,
              currentPlace: cached.placeName ?? item.placeName ?? coordKey,
            });
            if (pendingUpdates.length >= 25) {
              await flushUpdates();
            }
            continue;
          }

          // Respect Nominatim rate limit
          const elapsed = Date.now() - this.lastApiCallAt;
          if (this.minRequestIntervalMs > 0 && elapsed < this.minRequestIntervalMs) {
            await delay(this.minRequestIntervalMs - elapsed);
          }

          if (this.stopRequested) {
            await flushUpdates();
            this.status = 'stopped';
            this.emitProgress({ status: 'stopped', currentPlace: '' });
            return;
          }

          this.lastApiCallAt = Date.now();
          apiRequests++;

          const url =
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2` +
            `&lat=${encodeURIComponent(item.latitude)}` +
            `&lon=${encodeURIComponent(item.longitude)}` +
            `&zoom=16&addressdetails=1`;

          const response = await this.fetchFn(url, {
            headers: {
              Accept: 'application/json',
              'Accept-Language': 'en',
              'User-Agent': this.userAgent,
            },
          });

          if (!response.ok) {
            throw new Error(`Nominatim HTTP ${response.status}`);
          }

          const json = (await response.json()) as NominatimResponse;
          const resolved = buildReadableNominatimPlace(json);

          await this.db.upsertGeocodeCache({
            coordKey,
            latitude: item.latitude,
            longitude: item.longitude,
            placeName: resolved.placeName ?? item.placeName,
            city: resolved.city ?? item.city,
            region: resolved.region ?? item.region,
            country: resolved.country ?? item.country,
            source: 'nominatim',
            updatedAt: Date.now(),
          });

          pendingUpdates.push({
            id: item.id,
            placeName: resolved.placeName ?? item.placeName,
            city: resolved.city ?? item.city,
            region: resolved.region ?? item.region,
            country: resolved.country ?? item.country,
            geocodeSource: 'nominatim',
          });

          processed++;
          this.emitProgress({
            processed,
            cachedHits,
            apiRequests,
            currentPlace: resolved.placeName ?? item.placeName ?? coordKey,
          });

          if (pendingUpdates.length >= 5) {
            await flushUpdates();
          }
        }

        await flushUpdates();
        this.status = 'completed';
        this.emitProgress({
          status: 'completed',
          processed,
          cachedHits,
          apiRequests,
          currentPlace: '',
        });
      } catch (error) {
        this.status = 'error';
        this.emitProgress({
          status: 'error',
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        this.activePromise = null;
      }
    })();

    return this.activePromise;
  }

  pause(): void {
    if (this.activePromise && !this.paused) {
      this.paused = true;
      this.status = 'paused';
      this.emitProgress({ status: 'paused' });
    }
  }

  resume(): void {
    if (this.activePromise && this.paused) {
      this.paused = false;
      this.status = 'running';
      this.emitProgress({ status: 'running' });
    }
  }

  stop(): void {
    if (this.activePromise) {
      this.stopRequested = true;
      this.paused = false;
    }
  }
}
