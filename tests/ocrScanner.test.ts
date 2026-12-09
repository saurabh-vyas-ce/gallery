import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import {
  type IOcrEngineAdapter,
  OcrScanCoordinator,
} from '../electron/services/ocrScanner.ts';

async function createSampleImage(
  filePath: string,
  width = 400,
  height = 300
): Promise<number> {
  const buf = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 245, g: 245, b: 245 },
    },
  })
    .jpeg()
    .toBuffer();
  fs.writeFileSync(filePath, buf);
  return buf.length;
}

describe('OcrScanCoordinator', () => {
  let tempDir: string;
  let db: BetterSqlite3DatabaseAdapter;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-ocr-scan-'));
    db = new BetterSqlite3DatabaseAdapter(':memory:');
    await db.init();
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 10000,
      freeBytes: 5000,
      isCustom: false,
    });
  });

  afterEach(async () => {
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('scans images, persists categories/tags, supports pause/resume/stop, and enables full-text search', async () => {
    const files = await Promise.all(
      ['aadhaar.jpg', 'diwali.jpg', 'receipt.jpg', 'tiny_icon.jpg'].map(
        async (name, idx) => {
          const p = path.join(tempDir, name);
          const isTiny = name.startsWith('tiny');
          const sizeBytes = await createSampleImage(
            p,
            isTiny ? 64 : 400,
            isTiny ? 64 : 300
          );
          return { name, path: p, sizeBytes, takenAt: (4 - idx) * 1000 };
        }
      )
    );

    await db.upsertMediaBatch(
      files.map((f) => ({
        driveId: 'd1',
        filePath: f.path,
        folderPath: tempDir,
        fileName: f.name,
        ext: '.jpg',
        mediaType: 'image' as const,
        sizeBytes: f.sizeBytes,
        takenAt: f.takenAt,
        modifiedAt: f.takenAt,
      }))
    );

    let calls = 0;
    let coordinator!: OcrScanCoordinator;
    const statuses: string[] = [];

    const mockEngine: IOcrEngineAdapter = {
      async recognizeText(pngBuffer) {
        expect(pngBuffer.byteLength).toBeGreaterThan(0);
        calls += 1;
        if (calls === 1) {
          // Aadhaar
          return {
            text: 'Government of India Unique Identification Mera Aadhaar 4567 8912 3456',
            confidence: 88,
          };
        }
        if (calls === 2) {
          // Pause on 2nd image, verify paused state, then resume
          coordinator.pause();
          expect(coordinator.getProgress().status).toBe('paused');
          setTimeout(() => coordinator.resume(), 20);
          return {
            text: 'Happy Diwali Wishes to everyone!',
            confidence: 82,
          };
        }
        return {
          text: 'Tax Invoice Total Paid via UPI INR 350.00 GST 5%',
          confidence: 90,
        };
      },
    };

    coordinator = new OcrScanCoordinator(db, mockEngine);
    coordinator.onProgress((p) => statuses.push(p.status));

    await coordinator.startScan({
      driveId: 'd1',
      languages: 'eng+hin',
      concurrency: 1,
    });

    const finalProgress = coordinator.getProgress();
    expect(finalProgress.status).toBe('completed');
    expect(finalProgress.scannedMedia).toBe(4);
    expect(finalProgress.textFound).toBe(1); // Only diwali greeting matched; aadhaar, receipt & tiny_icon ignored
    expect(finalProgress.documentsFound).toBe(0);
    expect(finalProgress.greetingsFound).toBe(1);
    expect(statuses).toContain('paused');

    const counts = await db.getOcrCategoryCounts('all');
    expect(counts.totalWithText).toBe(1);
    expect(counts.categories.document).toBe(0);
    expect(counts.categories.greeting).toBe(1);
    expect(counts.tags.festival).toBe(1);

    // Filter classified greeting items by tag/name
    const searchGreeting = await db.queryMedia({
      driveId: 'all',
      ocrCategory: 'greeting',
      search: 'diwali',
      sortBy: 'takenAt',
      sortDir: 'desc',
      limit: 50,
      offset: 0,
    });
    expect(searchGreeting.items).toHaveLength(1);
    expect(searchGreeting.items[0].fileName).toBe('diwali.jpg');
    expect(searchGreeting.items[0].ocrCategory).toBe('greeting');

    // Incremental second pass should find 0 pending
    const prevCalls = calls;
    await coordinator.startScan({ driveId: 'd1', rescanAll: false });
    expect(calls).toBe(prevCalls);
    expect(coordinator.getProgress().totalMedia).toBe(0);

    // Single-photo scan clears classification when non-greeting text is returned
    const rescanTarget = searchGreeting.items[0];
    const updatedItem = await coordinator.scanSingleMedia(rescanTarget.id, 'eng');
    expect(calls).toBe(prevCalls + 1);
    expect(updatedItem?.ocrCategory).toBeUndefined();
    expect(updatedItem?.ocrText).toBe('');
  });

  it('supports parallel worker concurrency, minConfidence noise filtering, and low-confidence contrast retry', async () => {
    const files = await Promise.all(
      ['noise.jpg', 'faint_pan.jpg', 'card1.jpg', 'card2.jpg'].map(async (name, idx) => {
        const p = path.join(tempDir, name);
        const sizeBytes = await createSampleImage(p, 400, 300);
        return { name, path: p, sizeBytes, takenAt: (idx + 1) * 1000 };
      })
    );

    await db.upsertMediaBatch(
      files.map((f) => ({
        driveId: 'd1',
        filePath: f.path,
        folderPath: tempDir,
        fileName: f.name,
        ext: '.jpg',
        mediaType: 'image' as const,
        sizeBytes: f.sizeBytes,
        takenAt: f.takenAt,
        modifiedAt: f.takenAt,
      }))
    );

    let maxInFlight = 0;
    let inFlight = 0;

    const mockEngine: IOcrEngineAdapter = {
      async recognizeText(_buf, _langs, opts) {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 60));
        inFlight -= 1;

        // Simulate low-confidence contrast retry improving PSM 6 greeting output
        if (opts?.psm === '6') {
          return {
            text: 'Happy Diwali Wishes to you and your family',
            confidence: 86,
          };
        }
        return {
          text: 'noisy foliage texture xx',
          confidence: 18, // below minConfidence=40
        };
      },
    };

    const coordinator = new OcrScanCoordinator(db, mockEngine);
    await coordinator.startScan({
      driveId: 'd1',
      accuracyPreset: 'accurate',
      concurrency: 3,
      minConfidence: 40,
      enhanceContrast: true,
      psmMode: '3',
    });

    const p = coordinator.getProgress();
    expect(p.status).toBe('completed');
    expect(p.scannedMedia).toBe(4);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(p.greetingsFound).toBe(4);
  });

  it('clears previous OCR results when rescanAll is true and filters low-confidence portrait noise', async () => {
    const portraitPath = path.join(tempDir, 'portrait.jpg');
    const sizeBytes = await createSampleImage(portraitPath, 400, 300);

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: portraitPath,
        folderPath: tempDir,
        fileName: 'portrait.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes,
        takenAt: 1000,
        modifiedAt: 1000,
      },
    ]);

    const item = (await db.queryMedia({ driveId: 'all', sortBy: 'takenAt', sortDir: 'desc' }))
      .items[0];
    // Simulate prior classification stored on previous scan
    await db.updateMediaOcrBatch([
      {
        id: item.id,
        ocrText: 'stale false text',
        ocrCategory: 'greeting',
        ocrScannedAt: Date.now() - 5000,
      },
    ]);
    expect((await db.getOcrCategoryCounts('all')).totalWithText).toBe(1);

    // Rescan resets previous OCR index first, and portrait hallucination ("ae," / low conf) is rejected
    const mockEngine: IOcrEngineAdapter = {
      async recognizeText() {
        return { text: 'ae,', confidence: 48 };
      },
    };
    const coordinator = new OcrScanCoordinator(db, mockEngine);
    let sawClearedCounts = false;
    coordinator.onUpdated(async () => {
      const c = await db.getOcrCategoryCounts('all');
      if (c.totalWithText === 0) sawClearedCounts = true;
    });

    await coordinator.startScan({ driveId: 'd1', rescanAll: true, accuracyPreset: 'balanced' });
    expect(sawClearedCounts).toBe(true);

    const afterCounts = await db.getOcrCategoryCounts('all');
    expect(afterCounts.totalWithText).toBe(0);
    const updated = await db.getMediaById(item.id);
    expect(updated?.ocrText).toBe('');
  });
});
