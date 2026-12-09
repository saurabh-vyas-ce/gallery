import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import {
  type IDatabaseAdapter,
  SqlJsDatabaseAdapter,
} from '../electron/services/database.ts';
import type { NewMediaItem } from '../src/shared/types.ts';

describe('Legacy DB migration for geo columns', () => {
  it('migrates an existing database missing geo columns and indexes cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-geo-mig-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      // Simulate pre-geo media_items table without latitude/longitude/place columns
      const legacy = new Database(dbPath);
      legacy.exec(`
        CREATE TABLE drives (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, mount_path TEXT NOT NULL,
          kind TEXT NOT NULL, total_bytes INTEGER NOT NULL DEFAULT 0,
          free_bytes INTEGER NOT NULL DEFAULT 0, last_scanned_at INTEGER,
          is_custom INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE media_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          drive_id TEXT NOT NULL, file_path TEXT NOT NULL UNIQUE,
          folder_path TEXT NOT NULL, file_name TEXT NOT NULL,
          ext TEXT NOT NULL, media_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL, width INTEGER, height INTEGER,
          duration_sec REAL, taken_at INTEGER NOT NULL, modified_at INTEGER NOT NULL,
          is_favorite INTEGER NOT NULL DEFAULT 0,
          camera_make TEXT, camera_model TEXT, exif_json TEXT, thumb_path TEXT
        );
      `);
      legacy.close();

      const adapter = new BetterSqlite3DatabaseAdapter(dbPath);
      await adapter.init();
      const points = await adapter.getGeoPoints('all');
      expect(points).toEqual([]);
      await adapter.close();

      const sqljsAdapter = new SqlJsDatabaseAdapter(dbPath);
      await sqljsAdapter.init();
      const sqljsPoints = await sqljsAdapter.getGeoPoints('all');
      expect(sqljsPoints).toEqual([]);
      await sqljsAdapter.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe.each([
  { name: 'SqlJsDatabaseAdapter', factory: () => new SqlJsDatabaseAdapter(':memory:') },
  {
    name: 'BetterSqlite3DatabaseAdapter',
    factory: () => new BetterSqlite3DatabaseAdapter(':memory:'),
  },
])('$name — Geo & Places queries', ({ factory }) => {
  let db: IDatabaseAdapter;

  beforeEach(async () => {
    db = factory();
    await db.init();
    await db.upsertDrive({
      id: 'drive-c',
      name: 'Local Disk (C:)',
      mountPath: 'C:\\',
      kind: 'internal',
      totalBytes: 500,
      freeBytes: 200,
      isCustom: false,
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('stores geo metadata, aggregates countries/cities, and filters by place & bounds', async () => {
    const now = Date.now();
    const items: NewMediaItem[] = [
      {
        driveId: 'drive-c',
        filePath: 'C:\\Trips\\eiffel.jpg',
        folderPath: 'C:\\Trips',
        fileName: 'eiffel.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 1000,
        takenAt: now - 1000,
        modifiedAt: now - 1000,
        latitude: 48.8584,
        longitude: 2.2945,
        placeName: 'Champ de Mars, Paris, France',
        city: 'Paris',
        region: 'Ile-de-France',
        country: 'France',
        geocodeSource: 'nominatim',
      },
      {
        driveId: 'drive-c',
        filePath: 'C:\\Trips\\louvre.jpg',
        folderPath: 'C:\\Trips',
        fileName: 'louvre.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 1100,
        takenAt: now - 2000,
        modifiedAt: now - 2000,
        latitude: 48.8606,
        longitude: 2.3376,
        placeName: 'Paris, France',
        city: 'Paris',
        country: 'France',
        geocodeSource: 'offline',
      },
      {
        driveId: 'drive-c',
        filePath: 'C:\\Trips\\tokyo.jpg',
        folderPath: 'C:\\Trips',
        fileName: 'tokyo.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 1200,
        takenAt: now - 500,
        modifiedAt: now - 500,
        latitude: 35.6762,
        longitude: 139.6503,
        placeName: 'Tokyo, Japan',
        city: 'Tokyo',
        country: 'Japan',
        geocodeSource: 'offline',
      },
      {
        driveId: 'drive-c',
        filePath: 'C:\\Docs\\scan.png',
        folderPath: 'C:\\Docs',
        fileName: 'scan.png',
        ext: '.png',
        mediaType: 'image',
        sizeBytes: 300,
        takenAt: now - 3000,
        modifiedAt: now - 3000,
      },
    ];

    await db.upsertMediaBatch(items);

    const points = await db.getGeoPoints('drive-c');
    expect(points).toHaveLength(3);

    const summary = await db.getPlacesSummary('drive-c');
    expect(summary.totalGeotagged).toBe(3);
    expect(summary.pendingEnrichment).toBe(2);
    expect(summary.countries.map((c) => `${c.name}:${c.count}`)).toEqual([
      'France:2',
      'Japan:1',
    ]);
    expect(summary.cities.map((c) => `${c.city}:${c.count}`)).toEqual([
      'Paris:2',
      'Tokyo:1',
    ]);

    // Filter by country, city, bounds, and geo search term
    const parisRes = await db.queryMedia({
      driveId: 'all',
      city: 'Paris',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(parisRes.totalCount).toBe(2);

    const searchChamp = await db.queryMedia({
      driveId: 'all',
      search: 'Champ de Mars',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(searchChamp.items.map((m) => m.fileName)).toEqual(['eiffel.jpg']);

    const boundsJapan = await db.queryMedia({
      driveId: 'all',
      bounds: { north: 36, south: 35, east: 140, west: 139 },
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(boundsJapan.items.map((m) => m.fileName)).toEqual(['tokyo.jpg']);

    // Re-scanning with offline metadata preserves existing Nominatim enrichment
    await db.upsertMediaBatch([
      {
        ...items[0],
        placeName: 'Paris, France',
        geocodeSource: 'offline',
      },
    ]);
    const refreshed = await db.getMediaById(points[1].id);
    expect(refreshed?.placeName).toBe('Champ de Mars, Paris, France');
    expect(refreshed?.geocodeSource).toBe('nominatim');
  });

  it('caches nominatim lookups by rounded coordinate key', async () => {
    await db.upsertGeocodeCache({
      coordKey: '48.858,2.295',
      latitude: 48.8584,
      longitude: 2.2945,
      placeName: 'Eiffel Tower, Paris, France',
      city: 'Paris',
      region: 'Ile-de-France',
      country: 'France',
      source: 'nominatim',
      updatedAt: Date.now(),
    });
    const hit = await db.getGeocodeCache('48.858,2.295');
    expect(hit?.placeName).toBe('Eiffel Tower, Paris, France');
    expect(hit?.source).toBe('nominatim');
  });
});
