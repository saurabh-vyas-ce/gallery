import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqlJsDatabaseAdapter } from '../electron/services/database.ts';
import { FileActionsService } from '../electron/services/fileActions.ts';
import type { ThumbnailService } from '../electron/services/thumbnailService.ts';

describe('FileActionsService', () => {
  let tempDir: string;
  let db: SqlJsDatabaseAdapter;

  beforeEach(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-actions-test-'));
    db = new SqlJsDatabaseAdapter(':memory:');
    await db.init();
  });

  afterEach(async () => {
    await db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reveals items in folder, toggles favorites, and moves files to trash cleanly', async () => {
    const filePath = path.join(tempDir, 'sample.jpg');
    fs.writeFileSync(filePath, Buffer.from([1, 2, 3]));

    await db.upsertMediaBatch([
      {
        driveId: 'd1',
        filePath,
        folderPath: tempDir,
        fileName: 'sample.jpg',
        ext: '.jpg',
        mediaType: 'image',
        sizeBytes: 3,
        takenAt: 1000,
        modifiedAt: 1000,
      },
    ]);

    const { items } = await db.queryMedia({
      driveId: 'd1',
      sortBy: 'takenAt',
      sortDir: 'desc',
    });
    const mediaId = items[0].id;

    const showItemInFolder = vi.fn();
    const trashItem = vi.fn(async (p: string) => {
      fs.unlinkSync(p);
    });
    const deleteCachedThumbnail = vi.fn();

    const actions = new FileActionsService(
      db,
      { deleteCachedThumbnail } as unknown as ThumbnailService,
      { showItemInFolder, trashItem }
    );

    const revealed = await actions.revealInFolder(mediaId);
    expect(revealed).toBe(true);
    expect(showItemInFolder).toHaveBeenCalledWith(filePath);

    const fav = await actions.toggleFavorite(mediaId);
    expect(fav?.isFavorite).toBe(true);

    const trashRes = await actions.moveToTrash([mediaId]);
    expect(trashRes.trashedIds).toEqual([mediaId]);
    expect(trashRes.errors).toHaveLength(0);
    expect(trashItem).toHaveBeenCalledWith(filePath);
    expect(deleteCachedThumbnail).toHaveBeenCalled();

    const after = await db.getMediaById(mediaId);
    expect(after).toBeNull();
  });
});
