import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlJsDatabaseAdapter } from '../electron/services/database.ts';
import {
  classifyMediaExtension,
  MediaScanner,
  shouldSkipDirectory,
} from '../electron/services/mediaScanner.ts';
import type { StorageDevice } from '../src/shared/types.ts';

describe('MediaScanner', () => {
  let tempDir: string;
  let db: SqlJsDatabaseAdapter;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-scan-test-'));
    db = new SqlJsDatabaseAdapter(':memory:');
    await db.init();
  });

  afterEach(async () => {
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('classifies supported image and video extensions', () => {
    expect(classifyMediaExtension('photo.JPG')).toEqual({ ext: '.jpg', mediaType: 'image' });
    expect(classifyMediaExtension('clip.mov')).toEqual({ ext: '.mov', mediaType: 'video' });
    expect(classifyMediaExtension('notes.txt')).toBeNull();
  });

  it('skips excluded directories like node_modules and $RECYCLE.BIN', () => {
    expect(shouldSkipDirectory('node_modules', 1, { deepScan: false })).toBe(true);
    expect(shouldSkipDirectory('$RECYCLE.BIN', 1, { deepScan: true })).toBe(true);
    expect(shouldSkipDirectory('Vacation', 1, { deepScan: false })).toBe(false);
  });

  it('scans nested media files, skips excluded dirs, and supports incremental rescan', async () => {
    const photosDir = path.join(tempDir, 'Photos', 'Summer');
    const videoDir = path.join(tempDir, 'Videos');
    const excludedDir = path.join(tempDir, 'node_modules', 'pkg');
    const hiddenDir = path.join(tempDir, '.hidden');

    fs.mkdirSync(photosDir, { recursive: true });
    fs.mkdirSync(videoDir, { recursive: true });
    fs.mkdirSync(excludedDir, { recursive: true });
    fs.mkdirSync(hiddenDir, { recursive: true });

    fs.writeFileSync(path.join(photosDir, 'beach.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(path.join(photosDir, 'readme.txt'), 'ignore me');
    fs.writeFileSync(path.join(videoDir, 'surf.mp4'), Buffer.from('fake-mp4-bytes'));
    fs.writeFileSync(path.join(excludedDir, 'icon.png'), Buffer.from('ignore-node-modules'));
    fs.writeFileSync(path.join(hiddenDir, 'secret.jpg'), Buffer.from('ignore-hidden'));

    const drive: StorageDevice = {
      id: 'test-drive',
      name: 'Test USB',
      mountPath: tempDir,
      kind: 'external',
      totalBytes: 1000000,
      freeBytes: 500000,
      isConnected: true,
      mediaCount: 0,
    };

    await db.upsertDrive({
      id: drive.id,
      name: drive.name,
      mountPath: drive.mountPath,
      kind: drive.kind,
      totalBytes: drive.totalBytes,
      freeBytes: drive.freeBytes,
      isCustom: false,
    });

    const scanner = new MediaScanner(db);
    const first = await scanner.scanDrive(drive, { deepScan: false });
    expect(first.status).toBe('completed');
    expect(first.mediaFound).toBe(2);
    expect(first.newOrUpdated).toBe(2);

    const queried = await db.queryMedia({
      driveId: drive.id,
      sortBy: 'name',
      sortDir: 'asc',
    });
    expect(queried.items.map((i) => i.fileName)).toEqual(['beach.jpg', 'surf.mp4']);

    // Incremental rescan should find 2 media files but write 0 newOrUpdated
    const second = await scanner.scanDrive(drive, { deepScan: false });
    expect(second.status).toBe('completed');
    expect(second.mediaFound).toBe(2);
    expect(second.newOrUpdated).toBe(0);
  });

  it('indexes larger nested batches concurrently across multiple folders', async () => {
    for (let d = 0; d < 10; d++) {
      const sub = path.join(tempDir, `Album_${d}`);
      fs.mkdirSync(sub, { recursive: true });
      for (let f = 0; f < 22; f++) {
        fs.writeFileSync(
          path.join(sub, `img_${f}.jpg`),
          Buffer.from([0xff, 0xd8, 0xff, 0xd9])
        );
      }
    }

    const drive: StorageDevice = {
      id: 'batch-drive',
      name: 'Batch Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000000,
      freeBytes: 500000,
      isConnected: true,
      mediaCount: 0,
    };

    await db.upsertDrive({
      id: drive.id,
      name: drive.name,
      mountPath: drive.mountPath,
      kind: drive.kind,
      totalBytes: drive.totalBytes,
      freeBytes: drive.freeBytes,
      isCustom: false,
    });

    const scanner = new MediaScanner(db);
    const res = await scanner.scanDrive(drive, { deepScan: false });
    expect(res.status).toBe('completed');
    expect(res.mediaFound).toBe(220);
    expect(res.newOrUpdated).toBe(220);

    const queried = await db.queryMedia({
      driveId: drive.id,
      sortBy: 'name',
      sortDir: 'asc',
      limit: 500,
    });
    expect(queried.totalCount).toBe(220);
  }, 15000);
});
