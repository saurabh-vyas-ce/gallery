import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function createSampleJpeg(filePath: string, size = 256): Promise<number> {
  const buf = await sharp({
    create: {
      width: size,
      height: size,
      channels: 3,
      background: { r: 180, g: 140, b: 120 },
    },
  })
    .jpeg()
    .toBuffer();
  fs.writeFileSync(filePath, buf);
  return buf.length;
}
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import {
  type DetectedFaceOutput,
  FaceScanCoordinator,
  type IFaceDetectorAdapter,
} from '../electron/services/faceScanner.ts';

describe('FaceScanCoordinator — pause/resume/stop & mid-scan profile saving', () => {
  let tempDir: string;
  let cropsDir: string;
  let db: BetterSqlite3DatabaseAdapter;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-face-scan-'));
    cropsDir = path.join(tempDir, 'crops');
    db = new BetterSqlite3DatabaseAdapter(':memory:');
    await db.init();
  });

  afterEach(async () => {
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('merges previous scan matches AND routes new scan matches when saving a face profile during a running scan', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    // Create 4 real JPEG image files (newest takenAt first: img4, img3, img2, img1)
    const files = await Promise.all(
      ['img1.jpg', 'img2.jpg', 'img3.jpg', 'img4.jpg'].map(async (name, idx) => {
        const p = path.join(tempDir, name);
        const sizeBytes = await createSampleJpeg(p);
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

    const aliceEmbedding = new Float32Array([0.9, 0.1, 0.0, 0.0]);
    const aliceSimilar = new Float32Array([0.88, 0.14, 0.0, 0.0]);
    const bobEmbedding = new Float32Array([0.0, 0.1, 0.9, 0.0]);

    let callIndex = 0;
    let coordinator!: FaceScanCoordinator;

    const mockDetector: IFaceDetectorAdapter = {
      async detectFaces(): Promise<DetectedFaceOutput[]> {
        callIndex += 1;
        // Image 1 (img4): Alice
        if (callIndex === 1) {
          return [{ boxX: 0.1, boxY: 0.1, boxW: 0.2, boxH: 0.2, score: 0.95, embedding: aliceEmbedding }];
        }
        // Image 2 (img3): Bob -> pause right after this image is processed? No, pause on start of image 3!
        if (callIndex === 2) {
          return [{ boxX: 0.2, boxY: 0.2, boxW: 0.2, boxH: 0.2, score: 0.92, embedding: bobEmbedding }];
        }
        // Image 3 (img2): Alice again (will run AFTER user pauses, saves Alice profile, and resumes!)
        if (callIndex === 3) {
          return [{ boxX: 0.1, boxY: 0.1, boxW: 0.2, boxH: 0.2, score: 0.96, embedding: aliceSimilar }];
        }
        // Image 4 (img1): Alice again
        return [{ boxX: 0.15, boxY: 0.15, boxW: 0.2, boxH: 0.2, score: 0.97, embedding: aliceEmbedding }];
      },
    };

    coordinator = new FaceScanCoordinator(db, mockDetector, cropsDir);

    let savedMidScan = false;
    let savedPersonId = 0;

    coordinator.onProgress((prog) => {
      // Pause right after 2nd media item finishes while scan is still running
      if (prog.status === 'scanning' && prog.scannedMedia === 2 && !savedMidScan) {
        savedMidScan = true;
        coordinator.pause();
        void (async () => {
          const peopleBefore = await db.listPeople();
          const aliceCluster = peopleBefore.find((p) => p.name === 'Person 1');
          expect(aliceCluster).toBeDefined();

          // Save profile while scan is paused mid-run!
          const saved = await coordinator.saveProfile({
            name: 'Alice',
            sourcePersonId: aliceCluster!.id,
          });
          savedPersonId = saved.person.id;
          expect(saved.person.name).toBe('Alice');
          expect(saved.person.faceCount).toBe(1); // img4 from earlier in scan

          coordinator.resume();
        })();
      }
    });

    const finalProgress = await coordinator.startScan({ driveId: 'all' });
    expect(finalProgress.status).toBe('completed');
    expect(finalProgress.scannedMedia).toBe(4);
    expect(finalProgress.facesDetected).toBe(4);
    expect(savedMidScan).toBe(true);

    // All 3 Alice photos (1 prior to saving + 2 scanned after saving) are now in Alice's Face Album!
    const aliceAlbum = await db.queryMedia({
      driveId: 'all',
      personId: savedPersonId,
      sortBy: 'takenAt',
      sortDir: 'asc',
    });
    expect(aliceAlbum.totalCount).toBe(3);
    expect(aliceAlbum.items.map((i) => i.fileName)).toEqual([
      'img1.jpg',
      'img2.jpg',
      'img4.jpg',
    ]);
  });

  it('supports stopping an in-progress scan cleanly while keeping detected faces', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    const files = await Promise.all(
      ['a.jpg', 'b.jpg', 'c.jpg'].map(async (name, i) => {
        const p = path.join(tempDir, name);
        const sizeBytes = await createSampleJpeg(p);
        return { path: p, sizeBytes, takenAt: (i + 1) * 1000 };
      })
    );

    await db.upsertMediaBatch(
      files.map((f) => ({
        driveId: 'd1',
        filePath: f.path,
        folderPath: tempDir,
        fileName: path.basename(f.path),
        ext: '.jpg',
        mediaType: 'image' as const,
        sizeBytes: f.sizeBytes,
        takenAt: f.takenAt,
        modifiedAt: f.takenAt,
      }))
    );

    const coordinator = new FaceScanCoordinator(
      db,
      {
        async detectFaces() {
          return [
            {
              boxX: 0.1,
              boxY: 0.1,
              boxW: 0.2,
              boxH: 0.2,
              score: 0.9,
              embedding: new Float32Array([1, 0, 0, 0]),
            },
          ];
        },
      },
      cropsDir
    );

    coordinator.onProgress((p) => {
      if (p.status === 'scanning' && p.scannedMedia === 1) {
        coordinator.stop();
      }
    });

    const res = await coordinator.startScan();
    expect(res.status).toBe('stopped');
    expect(res.scannedMedia).toBe(1);
    const people = await db.listPeople();
    expect(people.length).toBe(1);
    expect(people[0].faceCount).toBe(1);
  });

  it('filters out tiny faces and tiny source icons while keeping normal-sized faces', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    const normalImg = path.join(tempDir, 'portrait.jpg');
    const tinyIcon = path.join(tempDir, 'icon.jpg');
    const normalSize = await createSampleJpeg(normalImg, 400);
    const iconSize = await createSampleJpeg(tinyIcon, 64);

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: normalImg,
        folderPath: tempDir,
        fileName: 'portrait.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: normalSize,
        takenAt: 2000,
        modifiedAt: 2000,
      },
      {
        driveId: 'd1',
        filePath: tinyIcon,
        folderPath: tempDir,
        fileName: 'icon.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: iconSize,
        takenAt: 1000,
        modifiedAt: 1000,
      },
    ]);

    const coordinator = new FaceScanCoordinator(
      db,
      {
        async detectFaces() {
          return [
            // Tiny background face: 3% (12px on 400px image) -> should be ignored
            {
              boxX: 0.05,
              boxY: 0.05,
              boxW: 0.03,
              boxH: 0.03,
              score: 0.9,
              embedding: new Float32Array([0, 1, 0, 0]),
            },
            // Normal face: 25% (100px on 400px image) -> should be kept
            {
              boxX: 0.3,
              boxY: 0.2,
              boxW: 0.25,
              boxH: 0.25,
              score: 0.95,
              embedding: new Float32Array([1, 0, 0, 0]),
            },
          ];
        },
      },
      cropsDir
    );

    const res = await coordinator.startScan();
    expect(res.status).toBe('completed');
    expect(res.facesDetected).toBe(1);
    const people = await db.listPeople();
    expect(people).toHaveLength(1);
  });

  it('scans a single photo on demand and disposes worker memory after full scan', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    const singlePath = path.join(tempDir, 'single.jpg');
    const sizeBytes = await createSampleJpeg(singlePath, 300);

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: singlePath,
        folderPath: tempDir,
        fileName: 'single.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes,
        takenAt: 5000,
        modifiedAt: 5000,
      },
    ]);

    const { items } = await db.queryMedia({
      driveId: 'd1',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    const mediaId = items[0].id;

    const disposeSpy = vi.fn(async () => {});
    const scheduleIdleDisposeSpy = vi.fn();

    const coordinator = new FaceScanCoordinator(
      db,
      {
        async detectFaces() {
          return [
            {
              boxX: 0.2,
              boxY: 0.2,
              boxW: 0.3,
              boxH: 0.3,
              score: 0.94,
              embedding: new Float32Array([0.8, 0.2, 0, 0]),
            },
          ];
        },
        dispose: disposeSpy,
        scheduleIdleDispose: scheduleIdleDisposeSpy,
      },
      cropsDir
    );

    const detected = await coordinator.scanSingleMedia(mediaId);
    expect(detected).toHaveLength(1);
    expect(detected[0].mediaId).toBe(mediaId);
    expect(scheduleIdleDisposeSpy).toHaveBeenCalledTimes(1);

    // Full scan should dispose the worker when complete
    const scanRes = await coordinator.startScan({ rescanAll: true });
    expect(scanRes.status).toBe('completed');
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('supports savedProfilesOnly mode without creating unnamed clusters for strangers', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    const p1 = path.join(tempDir, 'group.jpg');
    const sizeBytes = await createSampleJpeg(p1, 300);

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: p1,
        folderPath: tempDir,
        fileName: 'group.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes,
        takenAt: 5000,
        modifiedAt: 5000,
      },
    ]);

    const aliceVec = new Float32Array([1, 0, 0, 0]);
    const strangerVec = new Float32Array([0, 1, 0, 0]);

    await db.createPerson({
      name: 'Alice',
      isNamed: true,
      centroid: aliceVec,
      faceCount: 0,
    });

    const coordinator = new FaceScanCoordinator(
      db,
      {
        async detectFaces() {
          return [
            {
              boxX: 0.1,
              boxY: 0.1,
              boxW: 0.25,
              boxH: 0.25,
              score: 0.95,
              embedding: aliceVec,
            },
            {
              boxX: 0.6,
              boxY: 0.1,
              boxW: 0.25,
              boxH: 0.25,
              score: 0.92,
              embedding: strangerVec,
            },
          ];
        },
      },
      cropsDir
    );

    const res = await coordinator.startScan({ savedProfilesOnly: true });
    expect(res.status).toBe('completed');
    expect(res.facesDetected).toBe(1);
    expect(res.namedMatches).toBe(1);

    const people = await db.listPeople();
    expect(people).toHaveLength(1);
    expect(people[0].name).toBe('Alice');
    expect(people[0].faceCount).toBe(1);
  });

  it('persists settings, filters by minDetectionScore, re-groups by distance, and separates detections', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive',
      mountPath: tempDir,
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    const p1 = path.join(tempDir, 'g1.jpg');
    const p2 = path.join(tempDir, 'g2.jpg');
    const s1 = await createSampleJpeg(p1, 300);
    const s2 = await createSampleJpeg(p2, 300);

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: p1,
        folderPath: tempDir,
        fileName: 'g1.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: s1,
        takenAt: 1000,
        modifiedAt: 1000,
      },
      {
        driveId: 'd1',
        filePath: p2,
        folderPath: tempDir,
        fileName: 'g2.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: s2,
        takenAt: 2000,
        modifiedAt: 2000,
      },
    ]);

    const { items } = await db.queryMedia({
      driveId: 'd1',
      sortBy: 'takenAt',
      sortDir: 'asc',
    });

    let callCount = 0;
    const coordinator = new FaceScanCoordinator(
      db,
      {
        async detectFaces() {
          callCount += 1;
          const primaryEmb =
            callCount === 1
              ? new Float32Array([1, 0, 0, 0])
              : new Float32Array([0.65, 0.76, 0, 0]); // cosine similarity ~0.65 (distance ~0.35)
          return [
            {
              boxX: 0.1,
              boxY: 0.1,
              boxW: 0.25,
              boxH: 0.25,
              score: 0.91,
              embedding: primaryEmb,
            },
            {
              boxX: 0.55,
              boxY: 0.1,
              boxW: 0.25,
              boxH: 0.25,
              score: 0.42, // Excluded when minDetectionScore = 0.65
              embedding: new Float32Array([0, 0, 1, 0]),
            },
          ];
        },
      },
      cropsDir
    );

    const savedSettings = await coordinator.updateSettings({
      minDetectionScore: 0.65,
      maxRecognitionDistance: 0.3,
      minRecognizedFaces: 2,
    });
    expect(savedSettings.minDetectionScore).toBe(0.65);

    const scanRes = await coordinator.startScan();
    // Low score (0.42) face filtered out on both photos => only 2 detections stored
    expect(scanRes.facesDetected).toBe(2);

    // Manually make second detection slightly different (~0.66 cosine sim => distance 0.34)
    const detsMedia1 = await db.getFacesForMedia(items[0].id);
    const detsMedia2 = await db.getFacesForMedia(items[1].id);
    expect(detsMedia1).toHaveLength(1);
    expect(detsMedia2).toHaveLength(1);

    // Separate second face into its own named profile
    const separated = await coordinator.separateDetections([detsMedia2[0].id], 'Charlie');
    expect(separated?.name).toBe('Charlie');
    expect(separated?.faceCount).toBe(1);

    // Loosen maxRecognitionDistance to 0.70 and raise minRecognizedFaces to 2 during regroup
    const regroup = await coordinator.regroupFaces({
      minDetectionScore: 0.65,
      maxRecognitionDistance: 0.7,
      minRecognizedFaces: 2,
    });
    // Remaining unnamed face matches Charlie within loosened distance 0.70!
    expect(regroup.namedMatches).toBe(1);
  });
});
