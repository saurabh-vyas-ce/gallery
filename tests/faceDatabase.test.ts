import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import { type IDatabaseAdapter, SqlJsDatabaseAdapter } from '../electron/services/database.ts';

describe.each([
  { name: 'SqlJsDatabaseAdapter (Faces)', factory: () => new SqlJsDatabaseAdapter(':memory:') },
  {
    name: 'BetterSqlite3DatabaseAdapter (Faces)',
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

  it('stores persons & face detections, filters media by personId, and cleans up on deletion', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Photos',
      mountPath: 'D:\\',
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: 'D:\\a.jpg',
        folderPath: 'D:\\',
        fileName: 'a.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 100,
        takenAt: 1000,
        modifiedAt: 1000,
      },
      {
        driveId: 'd1',
        filePath: 'D:\\b.jpg',
        folderPath: 'D:\\',
        fileName: 'b.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 100,
        takenAt: 2000,
        modifiedAt: 2000,
      },
    ]);

    const pending = await db.getMediaPendingFaceScan({ driveId: 'all' });
    expect(pending).toHaveLength(2);

    const embA = new Float32Array([1, 0, 0, 0]);
    const embB = new Float32Array([0, 1, 0, 0]);

    const personA = await db.createPerson({
      name: 'Alice',
      isNamed: true,
      centroid: embA,
      faceCount: 1,
    });
    const personB = await db.createPerson({
      name: 'Person 1',
      isNamed: false,
      centroid: embB,
      faceCount: 1,
    });

    const detIds = await db.insertFaceDetections([
      {
        mediaId: pending[0].id,
        personId: personB.id,
        boxX: 0.1,
        boxY: 0.1,
        boxW: 0.2,
        boxH: 0.2,
        score: 0.95,
        embedding: embB,
        createdAt: Date.now(),
      },
      {
        mediaId: pending[1].id,
        personId: personA.id,
        boxX: 0.2,
        boxY: 0.2,
        boxW: 0.25,
        boxH: 0.25,
        score: 0.98,
        embedding: embA,
        createdAt: Date.now(),
      },
    ]);
    expect(detIds).toHaveLength(2);

    await db.markMediaFaceScannedBatch([pending[0].id], Date.now());
    const remainingPending = await db.getMediaPendingFaceScan({ driveId: 'all' });
    expect(remainingPending).toHaveLength(1);

    await db.recomputePersonStats(personA.id);
    await db.recomputePersonStats(personB.id);

    const aliceMedia = await db.queryMedia({
      driveId: 'all',
      personId: personA.id,
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(aliceMedia.totalCount).toBe(1);
    expect(aliceMedia.items[0].fileName).toBe('a.jpg');

    const facesOnA = await db.getFacesForMedia(pending[1].id);
    expect(facesOnA).toHaveLength(1);
    expect(facesOnA[0].personName).toBe('Alice');

    // Deleting media removes detections and updates person stats
    await db.deleteMediaByIds([pending[1].id]);
    const aliceAfterDelete = await db.getPersonById(personA.id);
    expect(aliceAfterDelete?.faceCount).toBe(0);

    // Persists settings and resets unnamed assignments without touching named profiles
    await db.setAppSetting('face_recognition_settings', JSON.stringify({ minDetectionScore: 0.7 }));
    expect(await db.getAppSetting('face_recognition_settings')).toContain('0.7');
    await db.resetUnnamedPersonAssignments();
    const afterReset = await db.listPeople();
    expect(afterReset.some((p) => p.id === personA.id && p.isNamed)).toBe(true);
    expect(afterReset.some((p) => p.id === personB.id)).toBe(false);
  });

  it('filters photos containing ALL selected people (personIds AND) vs ANY (OR)', async () => {
    await db.upsertDrive({
      id: 'd1',
      name: 'Photos',
      mountPath: 'D:\\',
      kind: 'internal',
      totalBytes: 1000,
      freeBytes: 500,
      isCustom: false,
    });

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: 'D:\\alice_only.jpg',
        folderPath: 'D:\\',
        fileName: 'alice_only.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 100,
        takenAt: 1000,
        modifiedAt: 1000,
      },
      {
        driveId: 'd1',
        filePath: 'D:\\bob_only.jpg',
        folderPath: 'D:\\',
        fileName: 'bob_only.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 100,
        takenAt: 2000,
        modifiedAt: 2000,
      },
      {
        driveId: 'd1',
        filePath: 'D:\\together.jpg',
        folderPath: 'D:\\',
        fileName: 'together.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 100,
        takenAt: 3000,
        modifiedAt: 3000,
      },
    ]);

    const queried = await db.queryMedia({
      driveId: 'all',
      sortBy: 'takenAt',
      sortDir: 'asc',
    });
    const aliceOnlyId = queried.items[0].id;
    const bobOnlyId = queried.items[1].id;
    const togetherId = queried.items[2].id;

    const embA = new Float32Array([1, 0, 0, 0]);
    const embB = new Float32Array([0, 1, 0, 0]);

    const alice = await db.createPerson({
      name: 'Alice',
      isNamed: true,
      centroid: embA,
      faceCount: 2,
    });
    const bob = await db.createPerson({
      name: 'Bob',
      isNamed: true,
      centroid: embB,
      faceCount: 2,
    });

    await db.insertFaceDetections([
      {
        mediaId: aliceOnlyId,
        personId: alice.id,
        boxX: 0.1,
        boxY: 0.1,
        boxW: 0.2,
        boxH: 0.2,
        score: 0.9,
        embedding: embA,
        createdAt: Date.now(),
      },
      {
        mediaId: bobOnlyId,
        personId: bob.id,
        boxX: 0.1,
        boxY: 0.1,
        boxW: 0.2,
        boxH: 0.2,
        score: 0.9,
        embedding: embB,
        createdAt: Date.now(),
      },
      {
        mediaId: togetherId,
        personId: alice.id,
        boxX: 0.1,
        boxY: 0.1,
        boxW: 0.2,
        boxH: 0.2,
        score: 0.92,
        embedding: embA,
        createdAt: Date.now(),
      },
      {
        mediaId: togetherId,
        personId: bob.id,
        boxX: 0.5,
        boxY: 0.1,
        boxW: 0.2,
        boxH: 0.2,
        score: 0.91,
        embedding: embB,
        createdAt: Date.now(),
      },
    ]);

    const bothTogether = await db.queryMedia({
      driveId: 'all',
      personIds: [alice.id, bob.id],
      personMatchMode: 'all',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(bothTogether.totalCount).toBe(1);
    expect(bothTogether.items[0].fileName).toBe('together.jpg');

    const eitherPerson = await db.queryMedia({
      driveId: 'all',
      personIds: [alice.id, bob.id],
      personMatchMode: 'any',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    expect(eitherPerson.totalCount).toBe(3);
  });
});
