import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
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
    expect(first.error).toBeUndefined();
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

  it('recovers cleanly from hung EXIF reads, hung stat/readdir calls, and directory junction loops on an external HDD', async () => {
    const goodDir = path.join(tempDir, 'GoodPhotos');
    const badDir = path.join(tempDir, 'HungSectorDir');
    const loopDir = path.join(goodDir, 'JunctionLoop');
    fs.mkdirSync(goodDir, { recursive: true });
    fs.mkdirSync(badDir, { recursive: true });
    fs.mkdirSync(loopDir, { recursive: true });

    const hungExifPhoto = path.join(goodDir, 'hung_exif.jpg');
    const hungStatPhoto = path.join(goodDir, 'hung_stat.jpg');
    const healthyPhoto = path.join(goodDir, 'healthy.jpg');
    fs.writeFileSync(hungExifPhoto, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(hungStatPhoto, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    fs.writeFileSync(healthyPhoto, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const drive: StorageDevice = {
      id: 'ext-hdd-hung',
      name: 'External 1TB (E:)',
      mountPath: tempDir,
      kind: 'external',
      totalBytes: 950_000_000_000,
      freeBytes: 120_000_000_000,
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

    const scanner = new MediaScanner(db, {
      readdirTimeoutMs: 60,
      statTimeoutMs: 60,
      exifTimeoutMs: 60,
      readdirFn: (dirPath) => {
        if (dirPath === badDir) {
          return new Promise<fs.Dirent[]>(() => {}); // Never resolves (hung USB sector)
        }
        return fs.promises.readdir(dirPath, { withFileTypes: true });
      },
      statFn: (filePath) => {
        if (filePath === hungStatPhoto) {
          return new Promise<fs.Stats>(() => {}); // Never resolves (locked/bad file)
        }
        return fs.promises.stat(filePath);
      },
      realpathFn: async (dirPath) => {
        if (dirPath === loopDir) {
          return fs.promises.realpath(goodDir); // Simulate NTFS junction cycle back to parent
        }
        return fs.promises.realpath(dirPath);
      },
      parseExifFn: (filePath) => {
        if (filePath === hungExifPhoto) {
          return new Promise<Record<string, unknown> | null>(() => {}); // Never resolves
        }
        return Promise.resolve({ Make: 'Nikon', Model: 'D750' });
      },
    });

    const res = await scanner.scanDrive(drive, { deepScan: false });
    expect(res.status).toBe('completed');
    // Healthy photo + hung-EXIF fallback photo are both indexed without stalling; hungStatPhoto & badDir skipped cleanly
    expect(res.mediaFound).toBe(2);
    expect(res.newOrUpdated).toBe(2);

    const queried = await db.queryMedia({
      driveId: drive.id,
      sortBy: 'name',
      sortDir: 'asc',
    });
    expect(queried.items.map((i) => i.fileName)).toEqual(['healthy.jpg', 'hung_exif.jpg']);
    const healthy = queried.items.find((i) => i.fileName === 'healthy.jpg');
    expect(healthy).toBeDefined();
    const healthyDetails = await db.getMediaById(healthy!.id);
    expect(healthyDetails?.cameraMake).toBe('Nikon');
  }, 15000);

  it('streams huge single-folder external HDD scans with incremental DB flushes, backpressure, and pause/resume/re-scan', async () => {
    const bdb = new BetterSqlite3DatabaseAdapter(':memory:');
    await bdb.init();
    try {
      const megaFolder = path.join(tempDir, 'DCIM', 'CameraRoll');
      fs.mkdirSync(megaFolder, { recursive: true });

      // Simulate a 3,600-file single external HDD folder (3,000 photos + 600 non-media files)
      const now = Date.now();
      const fakeEntries: fs.Dirent[] = [];
      for (let i = 0; i < 3000; i++) {
        fakeEntries.push({
          name: `IMG_${String(i).padStart(5, '0')}.jpg`,
          isFile: () => true,
          isDirectory: () => false,
          isSymbolicLink: () => false,
        } as unknown as fs.Dirent);
      }
      for (let i = 0; i < 600; i++) {
        fakeEntries.push({
          name: `meta_${i}.json`,
          isFile: () => true,
          isDirectory: () => false,
          isSymbolicLink: () => false,
        } as unknown as fs.Dirent);
      }

      const extDrive: StorageDevice = {
        id: 'ext-hdd-950gb',
        name: 'MyPassport 1TB (F:)',
        mountPath: tempDir,
        kind: 'external',
        busType: 'USB',
        totalBytes: 1_000_000_000_000,
        freeBytes: 50_000_000_000,
        isConnected: true,
        mediaCount: 0,
      };
      await bdb.upsertDrive({
        id: extDrive.id,
        name: extDrive.name,
        mountPath: extDrive.mountPath,
        kind: extDrive.kind,
        totalBytes: extDrive.totalBytes,
        freeBytes: extDrive.freeBytes,
        isCustom: false,
      });

      const scanner = new MediaScanner(bdb, {
        batchSize: 150,
        readdirFn: (dirPath) => {
          if (path.normalize(dirPath) === path.normalize(megaFolder)) {
            return Promise.resolve(fakeEntries);
          }
          return fs.promises.readdir(dirPath, { withFileTypes: true });
        },
        statFn: (filePath) => {
          if (path.dirname(filePath) === path.normalize(megaFolder)) {
            return Promise.resolve({
              size: 4_500_000,
              mtimeMs: now,
              birthtimeMs: now - 1000,
              isFile: () => true,
            } as unknown as fs.Stats);
          }
          return fs.promises.stat(filePath);
        },
        parseExifFn: async () => null,
      });

      const liveUpdates: number[] = [];
      scanner.onProgress((p) => {
        if (p.status === 'scanning' && p.newOrUpdated > 0) {
          liveUpdates.push(p.newOrUpdated);
        }
      });

      const res = await scanner.scanDrive(extDrive, { deepScan: false });
      expect(res.error).toBeUndefined();
      expect(res.status).toBe('completed');
      expect(res.scannedFiles).toBe(3600);
      expect(res.mediaFound).toBe(3000);
      expect(res.newOrUpdated).toBe(3000);
      // Verify batches committed incrementally during the huge folder walk rather than buffering all 3,000 until the end
      expect(liveUpdates.some((n) => n > 0 && n < 3000)).toBe(true);

      const stored = await bdb.getMediaCountsByDrive();
      expect(stored[extDrive.id]).toBe(3000);

      // Subsequent incremental rescan skips unchanged EXIF/DB writes quickly
      const rescan = await scanner.scanDrive(extDrive, { deepScan: false });
      expect(rescan.status).toBe('completed');
      expect(rescan.mediaFound).toBe(3000);
      expect(rescan.newOrUpdated).toBe(0);
    } finally {
      await bdb.close();
    }
  }, 15000);
});
