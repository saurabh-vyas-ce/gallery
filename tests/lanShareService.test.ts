import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlJsDatabaseAdapter, type IDatabaseAdapter } from '../electron/services/database.ts';
import { LanShareService } from '../electron/services/lanShareService.ts';
import type { ThumbnailService } from '../electron/services/thumbnailService.ts';

describe('LanShareService (QR, 6-digit PIN, Two-Way Upload & Peer Pull)', () => {
  let tmpDir: string;
  let receiveDir: string;
  let db: IDatabaseAdapter;
  let service: LanShareService;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-lan-srv-'));
    receiveDir = path.join(tmpDir, 'received');
    db = new SqlJsDatabaseAdapter(':memory:');
    await db.init();
    await db.upsertDrive({
      id: 'd1',
      name: 'Drive 1',
      mountPath: tmpDir,
      kind: 'internal',
      totalBytes: 100_000,
      freeBytes: 50_000,
      isCustom: false,
    });

    const thumbMock = {
      getOrCreateThumbnail: async () => null,
    } as unknown as ThumbnailService;

    service = new LanShareService(db, thumbMock, receiveDir, undefined, {
      bindHost: '127.0.0.1',
      port: 0,
    });
  });

  afterEach(async () => {
    await service.stopShare();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('enforces PIN/QR authentication, enforces scope isolation, supports Range streaming, and receives uploads', async () => {
    const sharedFile = path.join(tmpDir, 'shared_photo.jpg');
    const privateFile = path.join(tmpDir, 'private_photo.jpg');
    fs.writeFileSync(sharedFile, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    fs.writeFileSync(privateFile, 'SECRET_DATA');

    const now = Date.now();
    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath: sharedFile,
        folderPath: tmpDir,
        fileName: 'shared_photo.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 26,
        takenAt: now,
        modifiedAt: now,
      },
      {
        driveId: 'd1',
        filePath: privateFile,
        folderPath: tmpDir,
        fileName: 'private_photo.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 11,
        takenAt: now + 1,
        modifiedAt: now + 1,
      },
    ]);

    const queried = await db.queryMedia({
      driveId: 'd1',
      sortBy: 'takenAt',
      sortDir: 'asc',
      limit: 10,
      offset: 0,
    });
    const sharedItem = queried.items.find((i) => i.fileName === 'shared_photo.jpg')!;
    const privateItem = queried.items.find((i) => i.fileName === 'private_photo.jpg')!;

    const session = await service.startShare({
      scope: 'selection',
      mediaIds: [sharedItem.id],
      title: 'Vacation Album',
      allowUpload: true,
    });

    expect(session.active).toBe(true);
    expect(session.code).toMatch(/^\d{6}$/);
    expect(session.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(session.itemCount).toBe(1);

    // 1. Unauthenticated access rejected
    const unauthRes = await fetch(`${session.url}/api/items`);
    expect(unauthRes.status).toBe(401);

    // 2. QR auto-join endpoint redeems code cleanly & sets session cookie
    const qrRes = await fetch(session.joinUrl, { redirect: 'manual' });
    expect(qrRes.status).toBe(302);
    const cookieHeader = qrRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(cookieHeader).toContain('gallery_lan_session=');

    // 3. Scope isolation: private media outside shared selection cannot be accessed
    const forbiddenRes = await fetch(`${session.url}/api/media/${privateItem.id}`, {
      headers: { Cookie: cookieHeader },
    });
    expect(forbiddenRes.status).toBe(404);

    // 4. Range streaming (206 Partial Content) on shared media
    const rangeRes = await fetch(`${session.url}/api/media/${sharedItem.id}`, {
      headers: { Cookie: cookieHeader, Range: 'bytes=2-5' },
    });
    expect(rangeRes.status).toBe(206);
    expect(await rangeRes.text()).toBe('CDEF');

    // 5. Two-way phone upload writes safely into uploadDir
    const uploadRes = await fetch(
      `${session.url}/api/upload?filename=${encodeURIComponent('../../evil/phone_pic.jpg')}`,
      {
        method: 'POST',
        headers: { Cookie: cookieHeader },
        body: Buffer.from('PHONE_IMAGE_BYTES'),
      }
    );
    expect(uploadRes.status).toBe(200);
    const uploadJson = (await uploadRes.json()) as { ok: boolean; savedAs: string };
    expect(uploadJson.savedAs).toBe('phone_pic.jpg');
    expect(
      fs.readFileSync(path.join(session.uploadDir, 'phone_pic.jpg'), 'utf8')
    ).toBe('PHONE_IMAGE_BYTES');

    // 6. Client desktop joinByCode downloads shared media into custom destination folder
    const customDest = path.join(tmpDir, 'custom_pull');
    const prog = await service.joinByCode(session.url, session.code, customDest);
    expect(prog.status).toBe('completed');
    expect(prog.completedFiles).toBe(1);
    expect(fs.readFileSync(path.join(customDest, 'shared_photo.jpg'), 'utf8')).toBe(
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    );

    // 7. Rate limiting after repeated bad PIN attempts
    let lastStatus = 0;
    for (let i = 0; i < 6; i++) {
      const badRes = await fetch(`${session.url}/api/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: '000001' }),
      });
      lastStatus = badRes.status;
    }
    expect(lastStatus).toBe(429);
  });
});
