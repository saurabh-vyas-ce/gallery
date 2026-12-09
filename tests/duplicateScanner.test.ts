import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type IDatabaseAdapter,
  SqlJsDatabaseAdapter,
} from '../electron/services/database.ts';
import {
  clusterSimilarDHashes,
  computeDHashFromGray9x8,
  hammingDistanceHex64,
} from '../electron/services/duplicateHashUtils.ts';
import { DuplicateScanCoordinator } from '../electron/services/duplicateScanner.ts';
import type { NewMediaItem } from '../src/shared/types.ts';

describe('Duplicate hash utils & DuplicateScanCoordinator', () => {
  let tmpDir: string;
  let db: IDatabaseAdapter;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-dup-'));
    db = new SqlJsDatabaseAdapter(':memory:');
    await db.init();
    await db.upsertDrive({
      id: 'drive-c',
      name: 'Local Disk',
      mountPath: tmpDir,
      kind: 'internal',
      totalBytes: 10_000,
      freeBytes: 5_000,
      isCustom: true,
    });
  });

  afterEach(async () => {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('computes 64-bit dHash and Hamming distance clustering accurately', () => {
    const gradient = new Uint8Array(72);
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 9; x++) {
        gradient[y * 9 + x] = x * 25;
      }
    }
    const hex = computeDHashFromGray9x8(gradient);
    expect(hex).toBe('0000000000000000');

    const inverse = gradient.map((v) => 255 - v);
    const hexInv = computeDHashFromGray9x8(inverse);
    expect(hammingDistanceHex64(hex, hexInv)).toBe(64);

    const clusters = clusterSimilarDHashes(
      [
        { id: 1, dhash: 'ffffffff00000000', fileHash: 'h1' },
        { id: 2, dhash: 'fffffffe00000000', fileHash: 'h2' },
        { id: 3, dhash: '00000000ffffffff', fileHash: 'h3' },
      ],
      4
    );
    expect(clusters).toHaveLength(1);
    expect(clusters[0].items.map((i) => i.id)).toEqual([1, 2]);
  });

  it('detects exact SHA-256 duplicates, skips different-byte same-size pairs, and detects recompressed visually similar images', async () => {
    const folderA = path.join(tmpDir, 'A');
    const folderB = path.join(tmpDir, 'B');
    fs.mkdirSync(folderA, { recursive: true });
    fs.mkdirSync(folderB, { recursive: true });

    // Create base test PNG image (gradient + stripe so dHash is distinctive)
    const rawW = 64;
    const rawH = 64;
    const rawPixels = Buffer.alloc(rawW * rawH * 3);
    for (let y = 0; y < rawH; y++) {
      for (let x = 0; x < rawW; x++) {
        const idx = (y * rawW + x) * 3;
        rawPixels[idx] = Math.min(255, x * 4);
        rawPixels[idx + 1] = Math.min(255, y * 4);
        rawPixels[idx + 2] = x > 32 && y > 32 ? 240 : 20;
      }
    }
    const pngBuf = await sharp(rawPixels, {
      raw: { width: rawW, height: rawH, channels: 3 },
    })
      .png()
      .toBuffer();

    // Exact copy 1 & 2
    const exact1 = path.join(folderA, 'photo.png');
    const exact2 = path.join(folderB, 'photo_copy.png');
    fs.writeFileSync(exact1, pngBuf);
    fs.writeFileSync(exact2, pngBuf);

    // Recompressed JPEG version of the same scene -> different bytes/hash, similar dHash
    const similarJpg = path.join(folderB, 'photo_whatsapp.jpg');
    await sharp(rawPixels, { raw: { width: rawW, height: rawH, channels: 3 } })
      .jpeg({ quality: 55 })
      .toFile(similarJpg);

    // Completely distinct image (inverted vertical pattern), padded to same byte length as another dummy file
    const otherPixels = Buffer.alloc(rawW * rawH * 3);
    for (let y = 0; y < rawH; y++) {
      for (let x = 0; x < rawW; x++) {
        const idx = (y * rawW + x) * 3;
        otherPixels[idx] = Math.min(255, (rawW - x) * 4);
        otherPixels[idx + 1] = 10;
        otherPixels[idx + 2] = Math.min(255, y * 3);
      }
    }
    const distinctPath = path.join(folderA, 'distinct.png');
    await sharp(otherPixels, { raw: { width: rawW, height: rawH, channels: 3 } })
      .png()
      .toFile(distinctPath);

    // Same-size different-byte binary negative test
    const dummy1 = path.join(folderA, 'same_size_1.jpg');
    const dummy2 = path.join(folderB, 'same_size_2.jpg');
    fs.writeFileSync(dummy1, Buffer.alloc(1500, 0xaa));
    fs.writeFileSync(dummy2, Buffer.alloc(1500, 0xbb));

    const now = Date.now();
    const toNewItem = (filePath: string, width = 64, height = 64): NewMediaItem => {
      const stat = fs.statSync(filePath);
      return {
        driveId: 'drive-c',
        filePath,
        folderPath: path.dirname(filePath),
        fileName: path.basename(filePath),
        ext: path.extname(filePath),
        mediaType: 'image',
        sizeBytes: stat.size,
        width,
        height,
        takenAt: now,
        modifiedAt: Math.trunc(stat.mtimeMs),
      };
    };

    await db.upsertMediaBatch([
      toNewItem(exact1),
      toNewItem(exact2),
      toNewItem(similarJpg),
      toNewItem(distinctPath),
      toNewItem(dummy1),
      toNewItem(dummy2),
    ]);

    const scanner = new DuplicateScanCoordinator(db);
    await scanner.startScan({ driveId: 'all', includeSimilar: true, similarityThreshold: 6 });

    expect(scanner.getProgress().status).toBe('completed');
    const result = await scanner.getDuplicateGroups('all', 6);

    // Only exact1 & exact2 match in Exact Copies (dummy1 & dummy2 excluded despite identical sizeBytes)
    expect(result.exactGroups).toHaveLength(1);
    expect(result.exactGroups[0].items.map((i) => i.fileName).sort()).toEqual([
      'photo.png',
      'photo_copy.png',
    ]);

    // exact1/exact2 + similarJpg cluster together in Visually Similar; distinctPath does NOT match
    expect(result.similarGroups).toHaveLength(1);
    const similarNames = result.similarGroups[0].items.map((i) => i.fileName);
    expect(similarNames).toContain('photo_whatsapp.jpg');
    expect(similarNames).not.toContain('distinct.png');
  });

  it('uses cached thumbPath for dHash when present and falls back cleanly when missing', async () => {
    const rawW = 64;
    const rawH = 64;
    const rawPixels = Buffer.alloc(rawW * rawH * 3);
    for (let y = 0; y < rawH; y++) {
      for (let x = 0; x < rawW; x++) {
        const idx = (y * rawW + x) * 3;
        rawPixels[idx] = Math.min(255, x * 4);
        rawPixels[idx + 1] = Math.min(255, y * 4);
        rawPixels[idx + 2] = 60;
      }
    }

    const img1 = path.join(tmpDir, 'img1.png');
    const img2 = path.join(tmpDir, 'img2.jpg');
    const thumb1 = path.join(tmpDir, 'thumb1.jpg');
    const missingThumb2 = path.join(tmpDir, 'missing_thumb2.jpg');

    await sharp(rawPixels, { raw: { width: rawW, height: rawH, channels: 3 } })
      .png()
      .toFile(img1);
    await sharp(rawPixels, { raw: { width: rawW, height: rawH, channels: 3 } })
      .jpeg({ quality: 80 })
      .toFile(thumb1);
    await sharp(rawPixels, { raw: { width: rawW, height: rawH, channels: 3 } })
      .jpeg({ quality: 70 })
      .toFile(img2);

    const now = Date.now();
    const stat1 = fs.statSync(img1);
    const stat2 = fs.statSync(img2);

    await db.upsertMediaBatch([
      {
        driveId: 'drive-c',
        filePath: img1,
        folderPath: tmpDir,
        fileName: 'img1.png',
        ext: '.png',
        mediaType: 'image',
        sizeBytes: stat1.size,
        width: 64,
        height: 64,
        takenAt: now,
        modifiedAt: Math.trunc(stat1.mtimeMs),
      },
      {
        driveId: 'drive-c',
        filePath: img2,
        folderPath: tmpDir,
        fileName: 'img2.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: stat2.size,
        width: 64,
        height: 64,
        takenAt: now + 10,
        modifiedAt: Math.trunc(stat2.mtimeMs),
      },
    ]);

    const rows = await db.getImagesForPerceptualHash('all');
    const row1 = rows.find((r) => r.fileName === 'img1.png');
    const row2 = rows.find((r) => r.fileName === 'img2.jpg');
    expect(row1).toBeDefined();
    expect(row2).toBeDefined();
    await db.updateMediaThumbPath(row1!.id, thumb1);
    await db.updateMediaThumbPath(row2!.id, missingThumb2);

    const scanner = new DuplicateScanCoordinator(db);
    await scanner.startScan({ driveId: 'all', includeSimilar: true, similarityThreshold: 6 });

    expect(scanner.getProgress().status).toBe('completed');
    const result = await scanner.getDuplicateGroups('all', 6);
    expect(result.similarGroups).toHaveLength(1);
    expect(result.similarGroups[0].items.map((i) => i.fileName).sort()).toEqual([
      'img1.png',
      'img2.jpg',
    ]);
  });

  it('halts concurrent dHash worker pool cleanly when stop() is called mid-scan', async () => {
    const items: NewMediaItem[] = [];
    const now = Date.now();
    for (let i = 0; i < 12; i++) {
      const fp = path.join(tmpDir, `concurrent_${i}.png`);
      fs.writeFileSync(fp, Buffer.from([1, 2, 3, i]));
      items.push({
        driveId: 'drive-c',
        filePath: fp,
        folderPath: tmpDir,
        fileName: `concurrent_${i}.png`,
        ext: '.png',
        mediaType: 'image',
        sizeBytes: 4 + i, // distinct sizes so phase 1 skips straight to phase 2
        width: 100,
        height: 100,
        takenAt: now + i,
        modifiedAt: now + i,
      });
    }
    await db.upsertMediaBatch(items);

    let callCount = 0;
    let scanner!: DuplicateScanCoordinator;
    scanner = new DuplicateScanCoordinator(db, {
      computeDHashFn: async () => {
        callCount++;
        if (callCount === 3) {
          scanner.stop();
        }
        await new Promise((r) => setTimeout(r, 15));
        return '0123456789abcdef';
      },
    });

    let updatedCount = 0;
    scanner.on('updated', () => {
      updatedCount++;
    });

    await scanner.startScan({ driveId: 'all', includeSimilar: true });
    expect(scanner.getProgress().status).toBe('stopped');
    expect(callCount).toBeLessThan(12);
    expect(updatedCount).toBe(1);
    expect(scanner.getProgress().similarGroupsFound).toBeGreaterThanOrEqual(1);
  });

  it('prevents single-linkage snowball chains across distinct hashes while grouping identical hashes fast', () => {
    // 6 distinct hashes forming a chain spaced by 2 bits each (threshold = 2):
    // 0 -> 1 -> 2 -> 3 -> 4 -> 5, where endpoints are distance 10 apart.
    const chain = [
      { id: 1, dhash: '0000000000000000', fileHash: 'a' },
      { id: 2, dhash: '0000000000000003', fileHash: 'b' }, // dist 2 from id 1
      { id: 3, dhash: '000000000000000f', fileHash: 'c' }, // dist 4 from id 1, 2 from id 2
      { id: 4, dhash: '000000000000003f', fileHash: 'd' }, // dist 6 from id 1, 2 from id 3
      { id: 5, dhash: '00000000000000ff', fileHash: 'e' }, // dist 8 from id 1, 2 from id 4
      { id: 6, dhash: '00000000000003ff', fileHash: 'f' }, // dist 10 from id 1, 2 from id 5
    ];
    const clusters = clusterSimilarDHashes(chain, 2);
    // Leader-centered refinement splits the chain cleanly rather than keeping dist=10 items together
    expect(clusters.length).toBeGreaterThanOrEqual(2);
    for (const c of clusters) {
      expect(c.maxDistance).toBeLessThanOrEqual(4);
    }

    // Also test 500 identical hashes are clustered together in one group without quadratic slowdown
    const identical = Array.from({ length: 500 }, (_, i) => ({
      id: i + 100,
      dhash: 'a5a5a5a5a5a5a5a5',
      fileHash: `diff_${i}`,
    }));
    const idClusters = clusterSimilarDHashes(identical, 6);
    expect(idClusters).toHaveLength(1);
    expect(idClusters[0].items).toHaveLength(500);
    expect(idClusters[0].maxDistance).toBe(0);
  });
});
