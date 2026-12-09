import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { nativeImage, type WebContents } from 'electron';
import { getNodeRequire } from './cjsRequire.ts';
import type {
  MediaItem,
  VideoThumbPayload,
  VideoThumbRequest,
} from '../../src/shared/types.ts';
import type { IDatabaseAdapter } from './database.ts';

/**
 * Adapter interface for image thumbnail generation.
 * Swap `ElectronImageThumbnailer` with a `SharpImageThumbnailer` in the future.
 */
export interface IImageThumbnailer {
  generateJpegThumbnail(filePath: string, maxEdgePx: number): Promise<Buffer | null>;
}

/**
 * Adapter interface for video frame extraction & metadata probing.
 * Swap `RendererVideoThumbnailer` with an `FfmpegVideoThumbnailer` in the future.
 */
export interface IVideoThumbnailer {
  generateVideoThumbnail(
    media: MediaItem
  ): Promise<{ jpegBuffer: Buffer; width: number; height: number; durationSec: number } | null>;
}

export class ElectronImageThumbnailer implements IImageThumbnailer {
  async generateJpegThumbnail(filePath: string, maxEdgePx: number): Promise<Buffer | null> {
    const img = nativeImage.createFromPath(filePath);
    if (img.isEmpty()) return null;

    const { width, height } = img.getSize();
    if (width <= 0 || height <= 0) return null;

    let resized = img;
    if (width > maxEdgePx || height > maxEdgePx) {
      if (width >= height) {
        resized = img.resize({ width: maxEdgePx, quality: 'good' });
      } else {
        resized = img.resize({ height: maxEdgePx, quality: 'good' });
      }
    }

    const jpeg = resized.toJPEG(80);
    return jpeg.length > 0 ? jpeg : null;
  }
}

type SharpFactory = typeof import('sharp').default;

export class SharpImageThumbnailer implements IImageThumbnailer {
  private readonly sharpFn: SharpFactory;

  constructor(sharpModule: SharpFactory) {
    this.sharpFn = sharpModule;
    // Keep libvips memory cache tightly bounded
    this.sharpFn.cache({ memory: 24, files: 0, items: 32 });
    this.sharpFn.concurrency(2);
  }

  async generateJpegThumbnail(filePath: string, maxEdgePx: number): Promise<Buffer | null> {
    try {
      const buf = await this.sharpFn(filePath, {
        failOn: 'none',
        sequentialRead: true,
        limitInputPixels: 268402689, // ~16k x 16k max safety cap
      })
        .rotate()
        .resize(maxEdgePx, maxEdgePx, {
          fit: 'inside',
          withoutEnlargement: true,
        })
        .jpeg({ quality: 80 })
        .toBuffer();

      return buf.length > 0 ? buf : null;
    } catch {
      return null;
    }
  }
}

export async function createImageThumbnailer(): Promise<IImageThumbnailer> {
  try {
    const sharpFn = getNodeRequire()('sharp') as SharpFactory;
    return new SharpImageThumbnailer(sharpFn);
  } catch (error) {
    console.warn(
      'Falling back to ElectronImageThumbnailer (sharp unavailable):',
      error instanceof Error ? error.message : String(error)
    );
    return new ElectronImageThumbnailer();
  }
}

interface PendingVideoJob {
  resolve: (
    result: { jpegBuffer: Buffer; width: number; height: number; durationSec: number } | null
  ) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RendererVideoThumbnailer implements IVideoThumbnailer {
  private webContents: WebContents | null = null;
  private pending = new Map<number, PendingVideoJob>();
  private queue: Array<{
    media: MediaItem;
    resolve: PendingVideoJob['resolve'];
  }> = [];
  private activeCount = 0;
  private readonly maxConcurrent = 2;

  attachWebContents(wc: WebContents): void {
    this.webContents = wc;
    this.drainQueue();
  }

  detach(): void {
    this.webContents = null;
    for (const [, job] of this.pending.entries()) {
      clearTimeout(job.timer);
      job.resolve(null);
    }
    this.pending.clear();
  }

  submitResult(payload: VideoThumbPayload): void {
    const job = this.pending.get(payload.mediaId);
    if (!job) return;
    this.pending.delete(payload.mediaId);
    clearTimeout(job.timer);

    const base64 = payload.dataUrl.replace(/^data:image\/\w+;base64,/, '');
    const jpegBuffer = Buffer.from(base64, 'base64');
    job.resolve({
      jpegBuffer,
      width: payload.width,
      height: payload.height,
      durationSec: payload.durationSec,
    });
    this.activeCount = Math.max(0, this.activeCount - 1);
    this.drainQueue();
  }

  reportError(mediaId: number): void {
    const job = this.pending.get(mediaId);
    if (!job) return;
    this.pending.delete(mediaId);
    clearTimeout(job.timer);
    job.resolve(null);
    this.activeCount = Math.max(0, this.activeCount - 1);
    this.drainQueue();
  }

  generateVideoThumbnail(
    media: MediaItem
  ): Promise<{ jpegBuffer: Buffer; width: number; height: number; durationSec: number } | null> {
    return new Promise((resolve) => {
      this.queue.push({ media, resolve });
      this.drainQueue();
    });
  }

  private drainQueue(): void {
    if (!this.webContents || this.webContents.isDestroyed()) return;
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) break;
      this.activeCount += 1;
      const timer = setTimeout(() => {
        this.reportError(next.media.id);
      }, 12000);

      this.pending.set(next.media.id, { resolve: next.resolve, timer });
      const req: VideoThumbRequest = {
        mediaId: next.media.id,
        filePath: next.media.filePath,
      };
      this.webContents.send('thumbnails:video-request', req);
    }
  }
}

export class ThumbnailService {
  private inflight = new Map<string, Promise<string | null>>();
  private imageActive = 0;
  private imageQueue: Array<() => void> = [];
  private readonly maxImageConcurrent = 4;

  constructor(
    private readonly cacheRoot: string,
    private readonly db: IDatabaseAdapter,
    private readonly imageThumbnailer: IImageThumbnailer,
    private readonly videoThumbnailer: IVideoThumbnailer
  ) {
    fs.mkdirSync(this.cacheRoot, { recursive: true });
  }

  getExpectedThumbPath(driveId: string, filePath: string): string {
    const hash = crypto.createHash('sha1').update(filePath).digest('hex');
    return path.join(this.cacheRoot, driveId, `${hash}.jpg`);
  }

  private withImageSlot<T>(task: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const run = () => {
        this.imageActive += 1;
        task()
          .then(resolve, reject)
          .finally(() => {
            this.imageActive = Math.max(0, this.imageActive - 1);
            const next = this.imageQueue.shift();
            if (next) next();
          });
      };

      if (this.imageActive < this.maxImageConcurrent) {
        run();
      } else {
        this.imageQueue.push(run);
      }
    });
  }

  async getOrCreateThumbnail(media: MediaItem): Promise<string | null> {
    const targetPath =
      media.thumbPath && fs.existsSync(media.thumbPath)
        ? media.thumbPath
        : this.getExpectedThumbPath(media.driveId, media.filePath);

    if (fs.existsSync(targetPath)) {
      return targetPath;
    }

    if (!fs.existsSync(media.filePath)) {
      return null;
    }

    // Small SVG files can be served directly by protocol
    if (media.ext === '.svg') {
      return media.sizeBytes <= 256 * 1024 ? media.filePath : null;
    }

    const existingPromise = this.inflight.get(targetPath);
    if (existingPromise) {
      return existingPromise;
    }

    const jobPromise = (async (): Promise<string | null> => {
      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });

        if (media.mediaType === 'image') {
          const buf = await this.withImageSlot(() =>
            this.imageThumbnailer.generateJpegThumbnail(media.filePath, 360)
          );
          if (!buf) {
            return null;
          }
          fs.writeFileSync(targetPath, buf);
          await this.db.updateMediaThumbPath(media.id, targetPath);
          return targetPath;
        }

        const vid = await this.videoThumbnailer.generateVideoThumbnail(media);
        if (!vid || vid.jpegBuffer.length === 0) {
          return null;
        }
        fs.writeFileSync(targetPath, vid.jpegBuffer);
        await this.db.updateMediaVideoMetadata(media.id, {
          width: vid.width,
          height: vid.height,
          durationSec: vid.durationSec,
          thumbPath: targetPath,
        });
        return targetPath;
      } catch {
        return null;
      } finally {
        this.inflight.delete(targetPath);
      }
    })();

    this.inflight.set(targetPath, jobPromise);
    return jobPromise;
  }

  deleteCachedThumbnail(media: MediaItem): void {
    const candidate =
      media.thumbPath ?? this.getExpectedThumbPath(media.driveId, media.filePath);
    if (
      candidate.startsWith(this.cacheRoot) &&
      fs.existsSync(candidate)
    ) {
      try {
        fs.unlinkSync(candidate);
      } catch {
        // Ignore
      }
    }
  }
}
