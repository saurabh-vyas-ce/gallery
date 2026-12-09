import fs from 'node:fs';
import type { TrashResult } from '../../src/shared/types.ts';
import { getNodeRequire } from './cjsRequire.ts';
import type { IDatabaseAdapter } from './database.ts';
import type { ThumbnailService } from './thumbnailService.ts';

export interface IShellIntegration {
  showItemInFolder(fullPath: string): Promise<void> | void;
  trashItem(fullPath: string): Promise<void>;
}

const electronShellIntegration: IShellIntegration = {
  showItemInFolder: (fullPath) => {
    const { shell } = getNodeRequire()('electron') as typeof import('electron');
    shell.showItemInFolder(fullPath);
  },
  trashItem: async (fullPath) => {
    const { shell } = getNodeRequire()('electron') as typeof import('electron');
    await shell.trashItem(fullPath);
  },
};

export class FileActionsService {
  constructor(
    private readonly db: IDatabaseAdapter,
    private readonly thumbnails: ThumbnailService,
    private readonly osShell: IShellIntegration = electronShellIntegration
  ) {}

  async toggleFavorite(id: number) {
    return this.db.toggleFavorite(id);
  }

  async revealInFolder(id: number): Promise<boolean> {
    const item = await this.db.getMediaById(id);
    if (!item || !fs.existsSync(item.filePath)) {
      return false;
    }
    await this.osShell.showItemInFolder(item.filePath);
    return true;
  }

  async moveToTrash(ids: number[]): Promise<TrashResult> {
    const items = await this.db.getMediaByIds(ids);
    const trashedIds: number[] = [];
    const errors: TrashResult['errors'] = [];

    for (const item of items) {
      try {
        if (fs.existsSync(item.filePath)) {
          await this.osShell.trashItem(item.filePath);
        }
        this.thumbnails.deleteCachedThumbnail(item);
        trashedIds.push(item.id);
      } catch (error) {
        errors.push({
          id: item.id,
          filePath: item.filePath,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    if (trashedIds.length > 0) {
      await this.db.deleteMediaByIds(trashedIds);
      await this.db.flush();
    }

    return { trashedIds, errors };
  }
}
