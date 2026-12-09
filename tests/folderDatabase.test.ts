import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import {
  type IDatabaseAdapter,
  SqlJsDatabaseAdapter,
} from '../electron/services/database.ts';
import type { NewMediaItem } from '../src/shared/types.ts';

describe.each([
  { name: 'SqlJsDatabaseAdapter', factory: () => new SqlJsDatabaseAdapter(':memory:') },
  {
    name: 'BetterSqlite3DatabaseAdapter',
    factory: () => new BetterSqlite3DatabaseAdapter(':memory:'),
  },
])('$name — Hierarchical Folder View', ({ factory }) => {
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
    await db.upsertDrive({
      id: 'drive-e',
      name: 'External HDD (E:)',
      mountPath: 'E:\\',
      kind: 'external',
      totalBytes: 1000,
      freeBytes: 800,
      isCustom: false,
    });
  });

  afterEach(async () => {
    await db.close();
  });

  it('builds drive root cards, nested subfolder counts/sizes/covers, and exact vs recursive media queries', async () => {
    const now = Date.now();
    const items: NewMediaItem[] = [
      {
        driveId: 'drive-c',
        filePath: 'C:\\Pictures\\root.jpg',
        folderPath: 'C:\\Pictures',
        fileName: 'root.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 1000,
        takenAt: now - 500,
        modifiedAt: now - 500,
      },
      {
        driveId: 'drive-c',
        filePath: 'C:\\Pictures\\2025\\Goa\\beach.jpg',
        folderPath: 'C:\\Pictures\\2025\\Goa',
        fileName: 'beach.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 2500,
        takenAt: now - 100,
        modifiedAt: now - 100,
      },
      {
        driveId: 'drive-e',
        filePath: 'E:\\Trips\\snow.jpg',
        folderPath: 'E:\\Trips',
        fileName: 'snow.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 4000,
        takenAt: now - 200,
        modifiedAt: now - 200,
      },
    ];
    await db.upsertMediaBatch(items);

    // 1. All Drives root lists drive roots with recursive totals & covers
    const allRoot = await db.getFolderContents('all', null);
    expect(allRoot.currentPath).toBeNull();
    expect(allRoot.breadcrumbs).toEqual([{ name: 'All Drives', path: '' }]);
    expect(allRoot.subfolders.map((s) => `${s.name}:${s.totalCount}:${s.totalBytes}`)).toEqual([
      'External HDD (E:):1:4000',
      'Local Disk (C:):2:3500',
    ]);
    const localCard = allRoot.subfolders.find((s) => s.name === 'Local Disk (C:)');
    expect(localCard?.coverMediaIds).toHaveLength(2);

    // 2. Navigating into C:\Pictures shows immediate child "2025" + accurate breadcrumbs
    const picsView = await db.getFolderContents('drive-c', 'C:\\Pictures');
    expect(picsView.currentPath).toBe(path.normalize('C:\\Pictures'));
    expect(picsView.breadcrumbs.map((b) => b.name)).toEqual([
      'Local Disk (C:)',
      'Pictures',
    ]);
    expect(picsView.subfolders.map((s) => `${s.name}:${s.totalCount}:${s.totalBytes}`)).toEqual([
      '2025:1:2500',
    ]);

    // 3. Direct vs recursive query inside C:\Pictures
    const directOnly = await db.queryMedia({
      driveId: 'drive-c',
      folderPath: 'C:\\Pictures',
      folderRecursive: false,
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(directOnly.items.map((i) => i.fileName)).toEqual(['root.jpg']);

    const withSubfolders = await db.queryMedia({
      driveId: 'drive-c',
      folderPath: 'C:\\Pictures',
      folderRecursive: true,
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(withSubfolders.items.map((i) => i.fileName)).toEqual(['beach.jpg', 'root.jpg']);
  });
});
