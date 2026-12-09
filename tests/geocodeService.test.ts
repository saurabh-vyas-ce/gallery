import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type IDatabaseAdapter,
  SqlJsDatabaseAdapter,
} from '../electron/services/database.ts';
import { GeocodeService } from '../electron/services/geocodeService.ts';

describe('GeocodeService', () => {
  let db: IDatabaseAdapter;

  beforeEach(async () => {
    db = new SqlJsDatabaseAdapter(':memory:');
    await db.init();
    await db.upsertDrive({
      id: 'drive-c',
      name: 'Local Disk',
      mountPath: 'C:\\',
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('backfills lat/lon from exif_json and attaches offline city/country names', async () => {
    await db.upsertMediaBatch([
      {
        driveId: 'drive-c',
        filePath: 'C:\\Photos\\legacy.jpg',
        folderPath: 'C:\\Photos',
        fileName: 'legacy.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 500,
        takenAt: Date.now(),
        modifiedAt: Date.now(),
        exifJson: JSON.stringify({ latitude: 48.8566, longitude: 2.3522 }),
      },
    ]);

    const service = new GeocodeService(db, { minRequestIntervalMs: 0 });
    const res = await service.backfillFromExif();
    expect(res.coordsUpdated).toBe(1);
    expect(res.offlineGeocoded).toBe(1);

    const points = await db.getGeoPoints('drive-c');
    expect(points).toHaveLength(1);
    expect(points[0].country).toBe('France');
    expect(points[0].city?.toLowerCase()).toContain('paris');
  });

  it('enriches pending photos via Nominatim and deduplicates nearby coordinates via SQLite cache', async () => {
    const now = Date.now();
    await db.upsertMediaBatch([
      {
        driveId: 'drive-c',
        filePath: 'C:\\Photos\\spot1.jpg',
        folderPath: 'C:\\Photos',
        fileName: 'spot1.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 500,
        takenAt: now,
        modifiedAt: now,
        latitude: 48.85841,
        longitude: 2.29451,
        placeName: 'Paris, France',
        city: 'Paris',
        country: 'France',
        geocodeSource: 'offline',
      },
      {
        driveId: 'drive-c',
        filePath: 'C:\\Photos\\spot2.jpg',
        folderPath: 'C:\\Photos',
        fileName: 'spot2.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 500,
        takenAt: now - 10,
        modifiedAt: now - 10,
        // Same 3-decimal grid cell (48.858,2.295) as spot1
        latitude: 48.85844,
        longitude: 2.29454,
        placeName: 'Paris, France',
        city: 'Paris',
        country: 'France',
        geocodeSource: 'offline',
      },
    ]);

    const mockFetch = vi.fn(async () => {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          address: {
            attraction: 'Eiffel Tower',
            road: 'Avenue Anatole France',
            city: 'Paris',
            state: 'Ile-de-France',
            country: 'France',
          },
        }),
      } as Response;
    });

    const service = new GeocodeService(db, {
      fetchFn: mockFetch,
      minRequestIntervalMs: 0,
    });

    await service.enrichOnline('drive-c');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const progress = service.getProgress();
    expect(progress.status).toBe('completed');
    expect(progress.processed).toBe(2);
    expect(progress.apiRequests).toBe(1);
    expect(progress.cachedHits).toBe(1);

    const points = await db.getGeoPoints('drive-c');
    expect(points.every((p) => p.placeName === 'Eiffel Tower, Paris, France')).toBe(true);
  });
});
