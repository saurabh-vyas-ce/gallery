import fs from 'node:fs';
import path from 'node:path';
import exifr from 'exifr';
import type {
  ExifMetadata,
  MediaType,
  NewMediaItem,
  ScanOptions,
  ScanProgress,
  StorageDevice,
} from '../../src/shared/types.ts';
import type { IDatabaseAdapter } from './database.ts';
import { getSharedOfflineGeocoder } from './offlineGeocoder.ts';

export const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.svg',
]);

export const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.m4v',
  '.mkv',
]);

const ALWAYS_EXCLUDED_DIRS = new Set([
  '$recycle.bin',
  'system volume information',
  '$windows.~bt',
  '$windows.~ws',
  'windows.old',
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  '.trash',
  '.trashes',
  '.spotlight-v100',
  '.fseventsd',
  '.temporaryitems',
  '__macosx',
  '.cache',
  'gpucache',
  'code cache',
  'shadercache',
  'dawngraphitecache',
  'dawnwebgpucache',
  'crashpad',
  '.vscode',
  '.idea',
  '__pycache__',
  '.venv',
  'venv',
  '.next',
  '.nuxt',
  '.gradle',
  '.cargo',
  '.pnpm-store',
  'deriveddata',
  'pods',
]);

const STANDARD_SYSTEM_DIRS = new Set([
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
  'recovery',
  'msocache',
  'perflogs',
  'system',
  'library',
  'private',
  'usr',
  'bin',
  'sbin',
  'lib',
  'lib64',
  'proc',
  'sys',
  'dev',
  'snap',
  'var',
  'etc',
  'opt',
  'tmp',
  'cores',
  'applications',
]);

export function classifyMediaExtension(fileName: string): {
  ext: string;
  mediaType: MediaType;
} | null {
  const ext = path.extname(fileName).toLowerCase();
  if (!ext) return null;
  if (IMAGE_EXTENSIONS.has(ext)) return { ext, mediaType: 'image' };
  if (VIDEO_EXTENSIONS.has(ext)) return { ext, mediaType: 'video' };
  return null;
}

export function shouldSkipDirectory(
  dirName: string,
  depth: number,
  options: ScanOptions,
  isSystemDrive?: boolean
): boolean {
  const lower = dirName.toLowerCase();
  if (ALWAYS_EXCLUDED_DIRS.has(lower)) return true;

  if (!options.deepScan) {
    if (lower.startsWith('.')) return true;
    // Skip OS/app folders at shallow depth or well-known AppData/Library caches anywhere
    if (lower === 'appdata' || lower === 'library') return true;
    if ((isSystemDrive || depth <= 2) && STANDARD_SYSTEM_DIRS.has(lower)) {
      return true;
    }
  }
  return false;
}

const DEFAULT_READDIR_TIMEOUT_MS = 15_000;
const DEFAULT_STAT_TIMEOUT_MS = 8_000;
const DEFAULT_EXIF_TIMEOUT_MS = 4_000;
const MAX_SCAN_DEPTH = 48;
const SCAN_BATCH_SIZE = 150;
const MAX_INFLIGHT_DB_BATCHES = 2;

export interface MediaScannerOptions {
  readdirFn?: (dirPath: string) => Promise<fs.Dirent[]>;
  statFn?: (filePath: string) => Promise<fs.Stats>;
  realpathFn?: (dirPath: string) => Promise<string>;
  parseExifFn?: (filePath: string) => Promise<Record<string, unknown> | null>;
  readdirTimeoutMs?: number;
  statTimeoutMs?: number;
  exifTimeoutMs?: number;
  batchSize?: number;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T
): Promise<T> {
  if (timeoutMs <= 0) return promise.catch(() => fallback);
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);
    timer.unref?.();

    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

async function extractImageMetadata(
  filePath: string,
  ext: string,
  parseExifFn: (filePath: string) => Promise<Record<string, unknown> | null>,
  exifTimeoutMs: number
): Promise<{
  exif?: ExifMetadata;
  takenAt?: number;
  width?: number;
  height?: number;
  cameraMake?: string;
  cameraModel?: string;
}> {
  if (ext === '.svg' || ext === '.gif' || ext === '.bmp' || ext === '.png' || ext === '.webp') {
    return {};
  }
  try {
    const raw = await withTimeout(parseExifFn(filePath), exifTimeoutMs, null);

    if (!raw || typeof raw !== 'object') return {};

    const dateVal = raw.DateTimeOriginal ?? raw.CreateDate;
    const takenAt =
      dateVal instanceof Date && !Number.isNaN(dateVal.getTime())
        ? dateVal.getTime()
        : undefined;

    const width =
      typeof raw.ExifImageWidth === 'number'
        ? raw.ExifImageWidth
        : typeof raw.ImageWidth === 'number'
          ? raw.ImageWidth
          : undefined;

    const height =
      typeof raw.ExifImageHeight === 'number'
        ? raw.ExifImageHeight
        : typeof raw.ImageHeight === 'number'
          ? raw.ImageHeight
          : undefined;

    const exif: ExifMetadata = {
      make: typeof raw.Make === 'string' ? raw.Make.trim() : undefined,
      model: typeof raw.Model === 'string' ? raw.Model.trim() : undefined,
      lensModel: typeof raw.LensModel === 'string' ? raw.LensModel.trim() : undefined,
      fNumber: typeof raw.FNumber === 'number' ? raw.FNumber : undefined,
      exposureTime: typeof raw.ExposureTime === 'number' ? raw.ExposureTime : undefined,
      iso: typeof raw.ISO === 'number' ? raw.ISO : undefined,
      focalLength: typeof raw.FocalLength === 'number' ? raw.FocalLength : undefined,
      width,
      height,
      orientation: typeof raw.Orientation === 'number' ? raw.Orientation : undefined,
      dateTimeOriginal: takenAt,
      latitude: typeof raw.latitude === 'number' ? raw.latitude : undefined,
      longitude: typeof raw.longitude === 'number' ? raw.longitude : undefined,
    };

    return {
      exif,
      takenAt,
      width,
      height,
      cameraMake: exif.make,
      cameraModel: exif.model,
    };
  } catch {
    return {};
  }
}

function defaultParseExif(filePath: string): Promise<Record<string, unknown> | null> {
  return exifr.parse(filePath, {
    pick: [
      'Make',
      'Model',
      'LensModel',
      'FNumber',
      'ExposureTime',
      'ISO',
      'FocalLength',
      'ExifImageWidth',
      'ExifImageHeight',
      'ImageWidth',
      'ImageHeight',
      'Orientation',
      'DateTimeOriginal',
      'CreateDate',
      'latitude',
      'longitude',
    ],
    tiff: true,
    exif: true,
    gps: true,
    // Keep header read compact (32 KB x 1) to avoid seeking slow USB HDD platters
    firstChunkSize: 32768,
    chunkSize: 32768,
    chunkLimit: 1,
  }) as Promise<Record<string, unknown> | null>;
}

interface ActiveScanControl {
  controller: AbortController;
  paused: boolean;
  resumeResolvers: Array<() => void>;
  progress: ScanProgress;
}

export class MediaScanner {
  private activeScans = new Map<string, ActiveScanControl>();
  private progressByDrive = new Map<string, ScanProgress>();
  private listeners = new Set<(progress: ScanProgress) => void>();
  private readonly readdirFn: (dirPath: string) => Promise<fs.Dirent[]>;
  private readonly statFn: (filePath: string) => Promise<fs.Stats>;
  private readonly realpathFn: (dirPath: string) => Promise<string>;
  private readonly parseExifFn: (filePath: string) => Promise<Record<string, unknown> | null>;
  private readonly readdirTimeoutMs: number;
  private readonly statTimeoutMs: number;
  private readonly exifTimeoutMs: number;
  private readonly batchSize: number;

  constructor(
    private readonly db: IDatabaseAdapter,
    scannerOptions: MediaScannerOptions = {}
  ) {
    this.readdirFn =
      scannerOptions.readdirFn ??
      ((dirPath: string) => fs.promises.readdir(dirPath, { withFileTypes: true }));
    this.statFn =
      scannerOptions.statFn ?? ((filePath: string) => fs.promises.stat(filePath));
    this.realpathFn =
      scannerOptions.realpathFn ?? ((dirPath: string) => fs.promises.realpath(dirPath));
    this.parseExifFn = scannerOptions.parseExifFn ?? defaultParseExif;
    this.readdirTimeoutMs =
      scannerOptions.readdirTimeoutMs ?? DEFAULT_READDIR_TIMEOUT_MS;
    this.statTimeoutMs = scannerOptions.statTimeoutMs ?? DEFAULT_STAT_TIMEOUT_MS;
    this.exifTimeoutMs = scannerOptions.exifTimeoutMs ?? DEFAULT_EXIF_TIMEOUT_MS;
    this.batchSize = Math.max(16, scannerOptions.batchSize ?? SCAN_BATCH_SIZE);
  }

  onProgress(listener: (progress: ScanProgress) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAllProgress(): Record<string, ScanProgress> {
    const out: Record<string, ScanProgress> = {};
    for (const [k, v] of this.progressByDrive.entries()) {
      out[k] = { ...v };
    }
    return out;
  }

  private emitProgress(progress: ScanProgress): void {
    const snapshot = { ...progress };
    this.progressByDrive.set(progress.driveId, snapshot);
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  pause(driveId: string): void {
    const ctrl = this.activeScans.get(driveId);
    if (!ctrl || ctrl.paused) return;
    ctrl.paused = true;
    ctrl.progress.status = 'paused';
    this.emitProgress(ctrl.progress);
  }

  resume(driveId: string): void {
    const ctrl = this.activeScans.get(driveId);
    if (!ctrl || !ctrl.paused) return;
    ctrl.paused = false;
    ctrl.progress.status = 'scanning';
    const resolvers = ctrl.resumeResolvers.splice(0);
    for (const resolve of resolvers) resolve();
    this.emitProgress(ctrl.progress);
  }

  cancel(driveId: string): void {
    const ctrl = this.activeScans.get(driveId);
    if (!ctrl) return;
    ctrl.controller.abort();
    ctrl.paused = false;
    const resolvers = ctrl.resumeResolvers.splice(0);
    for (const resolve of resolvers) resolve();
  }

  private async waitIfPaused(ctrl: ActiveScanControl): Promise<void> {
    if (!ctrl.paused) return;
    await new Promise<void>((resolve) => {
      ctrl.resumeResolvers.push(resolve);
    });
  }

  async scanDrive(drive: StorageDevice, options: ScanOptions = {}): Promise<ScanProgress> {
    const existing = this.activeScans.get(drive.id);
    if (existing) {
      return { ...existing.progress };
    }

    const controller = new AbortController();
    const progress: ScanProgress = {
      driveId: drive.id,
      status: 'scanning',
      scannedDirs: 0,
      scannedFiles: 0,
      mediaFound: 0,
      newOrUpdated: 0,
      currentPath: drive.mountPath,
      startedAt: Date.now(),
    };
    const ctrl: ActiveScanControl = {
      controller,
      paused: false,
      resumeResolvers: [],
      progress,
    };

    this.activeScans.set(drive.id, ctrl);
    this.emitProgress(progress);

    let lastEmitTime = Date.now();
    const maybeEmit = (force = false): void => {
      const now = Date.now();
      if (force || now - lastEmitTime >= 150) {
        lastEmitTime = now;
        this.emitProgress(progress);
      }
    };

    try {
      const rootPath = path.normalize(drive.mountPath);
      if (!fs.existsSync(rootPath)) {
        throw new Error(`Storage path is not accessible: ${rootPath}`);
      }

      interface PendingMediaEntry {
        fullPath: string;
        folderPath: string;
        fileName: string;
        ext: string;
        mediaType: MediaType;
        stat: fs.Stats;
      }

      const isSlowDevice =
        drive.kind === 'external' ||
        drive.kind === 'removable' ||
        drive.kind === 'network';
      const dirConcurrency = isSlowDevice ? 2 : 12;
      const statConcurrency = isSlowDevice ? 4 : 12;
      const exifConcurrency = isSlowDevice ? 3 : 8;

      const existingStats = await this.db.getExistingFileStatsForDrive(drive.id);
      const seenPaths = new Set<string>();
      const visitedRealDirs = new Set<string>();
      let pendingNewFiles: PendingMediaEntry[] = [];
      let pendingDbFlush: Promise<void> = Promise.resolve();
      let inFlightDbBatches = 0;

      const processAndUpsertBatch = async (batch: PendingMediaEntry[]): Promise<void> => {
        if (batch.length === 0 || controller.signal.aborted) return;
        const items: NewMediaItem[] = new Array(batch.length);
        let cursor = 0;

        const metaWorker = async () => {
          while (true) {
            if (controller.signal.aborted) return;
            await this.waitIfPaused(ctrl);
            if (controller.signal.aborted) return;
            const idx = cursor++;
            if (idx >= batch.length) return;
            const entry = batch[idx];
            if (!entry) continue;
            progress.currentPath = entry.fullPath;
            maybeEmit();
            const modifiedAt = Math.trunc(entry.stat.mtimeMs);
            const fallbackTaken =
              entry.stat.birthtimeMs > 0 && entry.stat.birthtimeMs < entry.stat.mtimeMs
                ? Math.trunc(entry.stat.birthtimeMs)
                : modifiedAt;

            if (entry.mediaType === 'image') {
              const meta = await extractImageMetadata(
                entry.fullPath,
                entry.ext,
                this.parseExifFn,
                this.exifTimeoutMs
              );
              const lat = meta.exif?.latitude;
              const lon = meta.exif?.longitude;
              const offlineGeo =
                lat != null && lon != null
                  ? getSharedOfflineGeocoder().lookup(lat, lon)
                  : null;
              items[idx] = {
                driveId: drive.id,
                filePath: entry.fullPath,
                folderPath: entry.folderPath,
                fileName: entry.fileName,
                ext: entry.ext,
                mediaType: entry.mediaType,
                sizeBytes: entry.stat.size,
                width: meta.width,
                height: meta.height,
                takenAt: meta.takenAt ?? fallbackTaken,
                modifiedAt,
                cameraMake: meta.cameraMake,
                cameraModel: meta.cameraModel,
                exifJson: meta.exif ? JSON.stringify(meta.exif) : undefined,
                latitude: lat,
                longitude: lon,
                placeName: offlineGeo?.placeName,
                city: offlineGeo?.city,
                region: offlineGeo?.region,
                country: offlineGeo?.country,
                geocodeSource: offlineGeo ? 'offline' : undefined,
              };
            } else {
              items[idx] = {
                driveId: drive.id,
                filePath: entry.fullPath,
                folderPath: entry.folderPath,
                fileName: entry.fileName,
                ext: entry.ext,
                mediaType: entry.mediaType,
                sizeBytes: entry.stat.size,
                takenAt: fallbackTaken,
                modifiedAt,
              };
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(exifConcurrency, batch.length) }, () => metaWorker())
        );

        if (controller.signal.aborted) return;
        const validItems = items.filter(Boolean);
        if (validItems.length === 0) return;

        await this.db.upsertMediaBatch(validItems);
        progress.newOrUpdated += validItems.length;
        maybeEmit(true);
      };

      const enqueueReadyBatches = async (flushRemainder: boolean): Promise<void> => {
        while (
          pendingNewFiles.length >= this.batchSize ||
          (flushRemainder && pendingNewFiles.length > 0)
        ) {
          if (controller.signal.aborted) return;
          if (!flushRemainder && inFlightDbBatches >= MAX_INFLIGHT_DB_BATCHES) {
            // Backpressure: prevent directory walker from queueing unbounded memory ahead of DB writes
            await pendingDbFlush;
          }
          const batch = pendingNewFiles.splice(0, this.batchSize);
          if (batch.length === 0) continue;
          inFlightDbBatches += 1;
          pendingDbFlush = pendingDbFlush
            .then(() => processAndUpsertBatch(batch))
            .finally(() => {
              inFlightDbBatches = Math.max(0, inFlightDbBatches - 1);
            });
        }
        if (flushRemainder) {
          await pendingDbFlush;
        }
      };

      const queue: Array<{ dirPath: string; depth: number }> = [
        { dirPath: rootPath, depth: 0 },
      ];
      let queueIndex = 0;
      let activeWorkers = 0;

      let resolveAllDone: (() => void) | null = null;
      const allDonePromise = new Promise<void>((resolve) => {
        resolveAllDone = resolve;
      });

      const processDir = async (dirPath: string, depth: number): Promise<void> => {
        if (controller.signal.aborted || depth > MAX_SCAN_DEPTH) return;
        await this.waitIfPaused(ctrl);
        if (controller.signal.aborted) return;

        // Break NTFS junction / symlink cycles cleanly
        const canonical = await withTimeout(
          this.realpathFn(dirPath).catch(() => dirPath),
          this.statTimeoutMs,
          dirPath
        );
        const dirKey =
          process.platform === 'win32' ? canonical.toLowerCase() : canonical;
        if (visitedRealDirs.has(dirKey)) {
          return;
        }
        visitedRealDirs.add(dirKey);

        progress.scannedDirs += 1;
        progress.currentPath = dirPath;
        maybeEmit();

        const entries = await withTimeout<fs.Dirent[] | null>(
          this.readdirFn(dirPath),
          this.readdirTimeoutMs,
          null
        );
        if (!entries || controller.signal.aborted) {
          return;
        }

        const mediaCandidates: Array<{
          fullPath: string;
          fileName: string;
          ext: string;
          mediaType: MediaType;
        }> = [];

        for (const dirent of entries) {
          if (controller.signal.aborted) break;
          if (dirent.isSymbolicLink()) continue;

          if (dirent.isDirectory()) {
            if (!shouldSkipDirectory(dirent.name, depth + 1, options, drive.isSystemDrive)) {
              queue.push({ dirPath: path.join(dirPath, dirent.name), depth: depth + 1 });
            }
            continue;
          }

          if (!dirent.isFile()) continue;
          progress.scannedFiles += 1;
          if (progress.scannedFiles % 256 === 0) {
            maybeEmit();
          }

          const classified = classifyMediaExtension(dirent.name);
          if (classified) {
            mediaCandidates.push({
              fullPath: path.join(dirPath, dirent.name),
              fileName: dirent.name,
              ext: classified.ext,
              mediaType: classified.mediaType,
            });
          }
        }

        if (mediaCandidates.length > 0 && !controller.signal.aborted) {
          // Process candidates in bounded windows so giant folders stream live to DB without high RAM or stalled progress
          for (
            let winStart = 0;
            winStart < mediaCandidates.length && !controller.signal.aborted;
            winStart += this.batchSize
          ) {
            const winEnd = Math.min(mediaCandidates.length, winStart + this.batchSize);
            const winLen = winEnd - winStart;
            let candOffset = 0;
            const stats: Array<fs.Stats | null> = new Array(winLen).fill(null);

            const statWorker = async () => {
              while (true) {
                if (controller.signal.aborted) return;
                await this.waitIfPaused(ctrl);
                if (controller.signal.aborted) return;
                const localIdx = candOffset++;
                if (localIdx >= winLen) return;
                const cand = mediaCandidates[winStart + localIdx];
                stats[localIdx] = await withTimeout<fs.Stats | null>(
                  this.statFn(cand.fullPath),
                  this.statTimeoutMs,
                  null
                );
                if (localIdx % 32 === 0) {
                  progress.currentPath = cand.fullPath;
                  maybeEmit();
                }
              }
            };

            await Promise.all(
              Array.from(
                { length: Math.min(statConcurrency, winLen) },
                () => statWorker()
              )
            );

            for (let localIdx = 0; localIdx < winLen; localIdx++) {
              if (controller.signal.aborted) break;
              const stat = stats[localIdx];
              if (!stat || stat.size <= 0) continue;
              const cand = mediaCandidates[winStart + localIdx];

              progress.mediaFound += 1;
              seenPaths.add(cand.fullPath);

              const prev = existingStats.get(cand.fullPath);
              const mtime = Math.trunc(stat.mtimeMs);
              if (prev && prev.modifiedAt === mtime && prev.sizeBytes === stat.size) {
                continue;
              }

              pendingNewFiles.push({
                fullPath: cand.fullPath,
                folderPath: dirPath,
                fileName: cand.fileName,
                ext: cand.ext,
                mediaType: cand.mediaType,
                stat,
              });

              if (pendingNewFiles.length >= this.batchSize) {
                await enqueueReadyBatches(false);
              }
            }
          }
        }

        maybeEmit();
      };

      const dispatchNext = (): void => {
        if (controller.signal.aborted) {
          if (activeWorkers === 0) resolveAllDone?.();
          return;
        }
        while (activeWorkers < dirConcurrency && queueIndex < queue.length) {
          const item = queue[queueIndex++];
          // Periodically compact processed queue prefix to keep array small
          if (queueIndex > 1000 && queueIndex * 2 >= queue.length) {
            queue.splice(0, queueIndex);
            queueIndex = 0;
          }
          activeWorkers += 1;
          void processDir(item.dirPath, item.depth).finally(() => {
            activeWorkers -= 1;
            if (
              (queueIndex >= queue.length || controller.signal.aborted) &&
              activeWorkers === 0
            ) {
              resolveAllDone?.();
            } else {
              dispatchNext();
            }
          });
        }
        if (queueIndex >= queue.length && activeWorkers === 0) {
          resolveAllDone?.();
        }
      };

      dispatchNext();
      await allDonePromise;
      if (controller.signal.aborted) {
        pendingNewFiles = [];
        await pendingDbFlush;
      } else {
        await enqueueReadyBatches(true);
      }

      if (controller.signal.aborted) {
        progress.status = 'cancelled';
        progress.finishedAt = Date.now();
        await this.db.flush();
        this.emitProgress(progress);
        return { ...progress };
      }

      await this.db.pruneMissingMediaForDrive(drive.id, seenPaths);
      await this.db.markDriveScanned(drive.id, Date.now());
      await this.db.flush();

      progress.status = 'completed';
      progress.finishedAt = Date.now();
      this.emitProgress(progress);
      return { ...progress };
    } catch (error) {
      progress.status = 'error';
      progress.error = error instanceof Error ? error.message : String(error);
      progress.finishedAt = Date.now();
      this.emitProgress(progress);
      return { ...progress };
    } finally {
      this.activeScans.delete(drive.id);
    }
  }
}
