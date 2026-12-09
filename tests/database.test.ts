import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import { type IDatabaseAdapter, SqlJsDatabaseAdapter } from '../electron/services/database.ts';
import type { NewMediaItem } from '../src/shared/types.ts';

describe.each([
  { name: 'SqlJsDatabaseAdapter', factory: () => new SqlJsDatabaseAdapter(':memory:') },
  {
    name: 'BetterSqlite3DatabaseAdapter',
    factory: () => new BetterSqlite3DatabaseAdapter(':memory:'),
  },
])('$name', ({ factory }) => {
  let db: IDatabaseAdapter;

  beforeEach(async () => {
    db = factory();
    await db.init();
  });

  afterEach(async () => {
    await db.close();
  });

  it('stores drives, queries paginated lightweight items, builds folder trees, and toggles favorites', async () => {
    await db.upsertDrive({
      id: 'drive-c',
      name: 'Local Disk (C:)',
      mountPath: 'C:\\',
      kind: 'internal',
      totalBytes: 500,
      freeBytes: 200,
      isCustom: false,
    });
    await db.upsertDrive({
      id: 'drive-e',
      name: 'External HDD (E:)',
      mountPath: 'E:\\',
      kind: 'external',
      totalBytes: 1000,
      freeBytes: 800,
      isCustom: false,
    });

    const items: NewMediaItem[] = [
      {
        driveId: 'drive-c',
        filePath: 'C:\\Photos\\2026\\sunset.jpg',
        folderPath: 'C:\\Photos\\2026',
        fileName: 'sunset.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 1200,
        takenAt: 1700000100000,
        modifiedAt: 1700000100000,
        cameraMake: 'Sony',
        cameraModel: 'A7IV',
        exifJson: JSON.stringify({ make: 'Sony', model: 'A7IV', iso: 400 }),
      },
      {
        driveId: 'drive-e',
        filePath: 'E:\\Trip\\clip.mp4',
        folderPath: 'E:\\Trip',
        fileName: 'clip.mp4',
        ext: '.mp4',
        mediaType: 'video',
        sizeBytes: 98000,
        takenAt: 1700000200000,
        modifiedAt: 1700000200000,
      },
      {
        driveId: 'drive-e',
        filePath: 'E:\\Trip\\Day2\\beach.png',
        folderPath: 'E:\\Trip\\Day2',
        fileName: 'beach.png',
        ext: '.png',
        mediaType: 'image',
        sizeBytes: 3400,
        takenAt: 1700000300000,
        modifiedAt: 1700000300000,
      },
    ];

    await db.upsertMediaBatch(items);

    const allRes = await db.queryMedia({
      driveId: 'all',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(allRes.totalCount).toBe(3);
    expect(allRes.items[0].fileName).toBe('beach.png');

    // Pagination check
    const page1 = await db.queryMedia({
      driveId: 'all',
      sortBy: 'takenAt',
      sortDir: 'desc',
      limit: 2,
      offset: 0,
    });
    const page2 = await db.queryMedia({
      driveId: 'all',
      sortBy: 'takenAt',
      sortDir: 'desc',
      limit: 2,
      offset: 2,
    });
    expect(page1.totalCount).toBe(3);
    expect(page1.items.map((i) => i.fileName)).toEqual(['beach.png', 'clip.mp4']);
    expect(page2.items.map((i) => i.fileName)).toEqual(['sunset.jpg']);
    // Grid query omits exifJson; getMediaById returns full details
    expect(page2.items[0].exifJson).toBeUndefined();
    const fullDetail = await db.getMediaById(page2.items[0].id);
    expect(fullDetail?.exifJson).toContain('A7IV');

    const driveERes = await db.queryMedia({
      driveId: 'drive-e',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(driveERes.totalCount).toBe(2);

    const videoRes = await db.queryMedia({
      driveId: 'all',
      mediaType: 'video',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(videoRes.totalCount).toBe(1);
    expect(videoRes.items[0].fileName).toBe('clip.mp4');

    const cameraSearch = await db.queryMedia({
      driveId: 'all',
      search: 'A7IV',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(cameraSearch.totalCount).toBe(1);
    expect(cameraSearch.items[0].fileName).toBe('sunset.jpg');

    // Favorite toggle
    const toggled = await db.toggleFavorite(cameraSearch.items[0].id);
    expect(toggled?.isFavorite).toBe(true);

    const favRes = await db.queryMedia({
      driveId: 'all',
      favoritesOnly: true,
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(favRes.totalCount).toBe(1);

    // Folder tree for drive-e
    const foldersE = await db.getFoldersForDrive('drive-e', 'E:\\');
    expect(foldersE).toHaveLength(1);
    expect(foldersE[0].name).toBe('Trip');
    expect(foldersE[0].count).toBe(1);
    expect(foldersE[0].children).toHaveLength(1);
    expect(foldersE[0].children[0].name).toBe('Day2');

    // Prune missing files on drive-e
    const pruned = await db.pruneMissingMediaForDrive(
      'drive-e',
      new Set(['E:\\Trip\\clip.mp4'])
    );
    expect(pruned).toBe(1);

    const afterPrune = await db.queryMedia({
      driveId: 'drive-e',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(afterPrune.totalCount).toBe(1);
  });
});
