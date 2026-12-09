import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import type {
  DuplicateGroup,
  DuplicateScanOptions,
  DuplicateScanProgress,
  DuplicateScanResult,
} from '../../src/shared/types.ts';
import { getNodeRequire } from './cjsRequire.ts';
import type {
  DuplicateHashCandidateRow,
  DuplicateIndexedMediaItem,
  IDatabaseAdapter,
  MediaHashUpdate,
} from './database.ts';
import {
  clusterSimilarDHashes,
  computeDHashFromGray9x8,
} from './duplicateHashUtils.ts';

type SharpFactory = typeof import('sharp').default;

export interface DuplicateScannerOptions {
  computeDHashFn?: (filePath: string) => Promise<string | null>;
}

const PARTIAL_CHUNK_BYTES = 64 * 1024;
const PARTIAL_HASH_CONCURRENCY = 8;
const FULL_HASH_CONCURRENCY = 4;
const HASH_DB_BATCH_SIZE = 100;
const PROGRESS_THROTTLE_MS = 100;

function getDHashConcurrency(): number {
  return Math.min(8, Math.max(4, os.cpus().length || 4));
}

async function computePartialFileDigest(
  filePath: string,
  sizeBytes: number
): Promise<string | null> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const hash = crypto.createHash('sha256');
    const headLen = Math.min(PARTIAL_CHUNK_BYTES, sizeBytes);
    const headBuf = Buffer.allocUnsafe(headLen);
    const headRead = await handle.read(headBuf, 0, headLen, 0);
    hash.update(headBuf.subarray(0, headRead.bytesRead));

    if (sizeBytes > PARTIAL_CHUNK_BYTES * 2) {
      const tailBuf = Buffer.allocUnsafe(PARTIAL_CHUNK_BYTES);
      const tailRead = await handle.read(
        tailBuf,
        0,
        PARTIAL_CHUNK_BYTES,
        sizeBytes - PARTIAL_CHUNK_BYTES
      );
      hash.update(tailBuf.subarray(0, tailRead.bytesRead));
    }
    return hash.digest('hex');
  } catch {
    return null;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function computeFullFileSha256(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', () => resolve(null));
  });
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Coordinates two-stage Exact SHA-256 duplicate scanning and perceptual dHash
 * similarity detection with SQLite caching and Pause/Resume/Stop controls.
 */
export class DuplicateScanCoordinator extends EventEmitter {
  private paused = false;
  private stopRequested = false;
  private activePromise: Promise<void> | null = null;
  private sharpFn: SharpFactory | null = null;
  private readonly customDHashFn?: (filePath: string) => Promise<string | null>;

  private progress: DuplicateScanProgress = {
    status: 'idle',
    phase: 'idle',
    totalCandidates: 0,
    processed: 0,
    exactGroupsFound: 0,
    similarGroupsFound: 0,
    currentPath: '',
  };

  constructor(
    private readonly db: IDatabaseAdapter,
    options: DuplicateScannerOptions = {}
  ) {
    super();
    this.customDHashFn = options.computeDHashFn;
  }

  private getSharp(): SharpFactory | null {
    if (this.sharpFn) return this.sharpFn;
    try {
      const mod = getNodeRequire()('sharp') as SharpFactory | { default: SharpFactory };
      const fn = typeof mod === 'function' ? mod : mod.default;
      // Disable libvips operation cache for one-shot dHash decodes and keep 1 thread per parallel worker
      fn.cache({ memory: 32, files: 0, items: 0 });
      fn.concurrency(1);
      this.sharpFn = fn;
      return fn;
    } catch {
      return null;
    }
  }

  private async computeDHashFromPath(
    sharp: SharpFactory,
    sourcePath: string,
    shrinkBeforeRotate: boolean
  ): Promise<string | null> {
    try {
      let pipeline = sharp(sourcePath, {
        failOn: 'none',
        sequentialRead: true,
        limitInputPixels: 268402689,
      });
      if (shrinkBeforeRotate) {
        // Bounding square preserves aspect ratio across EXIF rotations while enabling JPEG DCT shrink-on-load
        pipeline = pipeline.resize(64, 64, {
          fit: 'inside',
          withoutEnlargement: true,
        });
      }
      const pixels = await pipeline
        .rotate()
        .grayscale()
        .resize(9, 8, { fit: 'fill' })
        .raw()
        .toBuffer();
      if (pixels.length < 72) return null;
      return computeDHashFromGray9x8(pixels);
    } catch {
      return null;
    }
  }

  private async computeDHash(filePath: string, thumbPath?: string): Promise<string | null> {
    if (this.customDHashFn) {
      return this.customDHashFn(filePath);
    }
    const sharp = this.getSharp();
    if (!sharp) return null;
    if (thumbPath) {
      const thumbHash = await this.computeDHashFromPath(sharp, thumbPath, false);
      if (thumbHash) return thumbHash;
    }
    return this.computeDHashFromPath(sharp, filePath, true);
  }

  private async runConcurrentPool<T>(
    items: readonly T[],
    concurrency: number,
    workerFn: (item: T) => Promise<void>
  ): Promise<boolean> {
    if (items.length === 0) return !this.stopRequested;
    const workerCount = Math.min(Math.max(1, concurrency), items.length);
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (true) {
        if (!(await this.waitIfPaused())) {
          return;
        }
        const idx = nextIndex++;
        if (idx >= items.length) {
          return;
        }
        await workerFn(items[idx]);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return !this.stopRequested;
  }

  getProgress(): DuplicateScanProgress {
    return { ...this.progress };
  }

  private emitProgress(patch: Partial<DuplicateScanProgress>): void {
    this.progress = { ...this.progress, ...patch };
    this.emit('progress', this.getProgress());
  }

  private async waitIfPaused(): Promise<boolean> {
    while (this.paused && !this.stopRequested) {
      if (this.progress.status !== 'paused') {
        this.emitProgress({ status: 'paused' });
      }
      await delay(120);
    }
    if (this.stopRequested) return false;
    if (this.progress.status !== 'scanning') {
      this.emitProgress({ status: 'scanning' });
    }
    return true;
  }

  async startScan(options: DuplicateScanOptions = {}): Promise<void> {
    if (this.activePromise) {
      if (this.paused) {
        this.resume();
      }
      return this.activePromise;
    }

    const driveId = options.driveId ?? 'all';
    const includeSimilar = options.includeSimilar !== false;
    const similarityThreshold = options.similarityThreshold ?? 6;

    this.paused = false;
    this.stopRequested = false;

    this.activePromise = (async () => {
      try {
        // Phase 1: Collect exact size-collision & perceptual-hash candidates
        const exactCandidates = await this.db.getExactSizeCollisionCandidates(driveId);
        const needExactHash = exactCandidates.filter(
          (c) => !c.fileHash || c.hashMtime !== c.modifiedAt
        );

        const imageCandidates = includeSimilar
          ? await this.db.getImagesForPerceptualHash(driveId)
          : [];
        const needDHash = imageCandidates.filter(
          (c) => !c.dhash || c.hashMtime !== c.modifiedAt
        );

        const totalWork = needExactHash.length + needDHash.length;
        let processed = 0;

        this.emitProgress({
          status: 'scanning',
          phase: 'exact-hashing',
          totalCandidates: totalWork,
          processed: 0,
          exactGroupsFound: 0,
          similarGroupsFound: 0,
          currentPath: '',
          error: undefined,
        });

        let lastProgressEmitAt = 0;
        const maybeEmitProgress = (currentPath: string, force = false): void => {
          if (this.paused || this.stopRequested) return;
          const now = Date.now();
          if (force || now - lastProgressEmitAt >= PROGRESS_THROTTLE_MS) {
            lastProgressEmitAt = now;
            this.emitProgress({ processed, currentPath });
          }
        };

        const hashUpdates: MediaHashUpdate[] = [];
        let flushPromise: Promise<void> | null = null;
        const flushHashes = async (): Promise<void> => {
          if (flushPromise) {
            await flushPromise;
          }
          if (hashUpdates.length === 0) return;
          const batch = hashUpdates.splice(0, hashUpdates.length);
          const pending = (async () => {
            await this.db.updateMediaHashesBatch(batch);
            await yieldToEventLoop();
          })();
          flushPromise = pending;
          try {
            await pending;
          } finally {
            if (flushPromise === pending) {
              flushPromise = null;
            }
          }
        };

        const handleStop = async (): Promise<void> => {
          await flushHashes();
          await this.db.flush();
          let exactGroupsFound = this.progress.exactGroupsFound;
          let similarGroupsFound = this.progress.similarGroupsFound;
          if (processed > 0) {
            try {
              const partialSummary = await this.getDuplicateGroups(
                driveId,
                similarityThreshold
              );
              exactGroupsFound = partialSummary.exactGroups.length;
              similarGroupsFound = partialSummary.similarGroups.length;
            } catch {
              // Ignore summary computation errors on teardown
            }
          }
          this.emitProgress({
            status: 'stopped',
            phase: 'done',
            exactGroupsFound,
            similarGroupsFound,
            currentPath: '',
          });
          this.emit('updated');
        };

        // Pre-index all exact candidates by size in O(N)
        const allBySize = new Map<number, DuplicateHashCandidateRow[]>();
        for (const c of exactCandidates) {
          const list = allBySize.get(c.sizeBytes);
          if (list) {
            list.push(c);
          } else {
            allBySize.set(c.sizeBytes, [c]);
          }
        }

        // Group uncached exact candidates by exact byte size
        const bySize = new Map<number, DuplicateHashCandidateRow[]>();
        for (const c of needExactHash) {
          const list = bySize.get(c.sizeBytes);
          if (list) {
            list.push(c);
          } else {
            bySize.set(c.sizeBytes, [c]);
          }
        }

        const partialTasks: DuplicateHashCandidateRow[] = [];
        const cachedCountBySize = new Map<number, number>();
        for (const [sizeBytes, uncachedGroup] of bySize.entries()) {
          const allOfSize = allBySize.get(sizeBytes) ?? [];
          if (allOfSize.length < 2) {
            processed += uncachedGroup.length;
            continue;
          }
          cachedCountBySize.set(sizeBytes, allOfSize.length - uncachedGroup.length);
          partialTasks.push(...uncachedGroup);
        }

        // Phase 1a: Concurrent head+tail partial digest filtering
        const partialBucketsBySize = new Map<number, Map<string, DuplicateHashCandidateRow[]>>();
        const partialOk = await this.runConcurrentPool(
          partialTasks,
          PARTIAL_HASH_CONCURRENCY,
          async (item) => {
            const partial = await computePartialFileDigest(item.filePath, item.sizeBytes);
            if (!partial) {
              processed++;
              maybeEmitProgress(item.filePath);
              return;
            }
            let buckets = partialBucketsBySize.get(item.sizeBytes);
            if (!buckets) {
              buckets = new Map<string, DuplicateHashCandidateRow[]>();
              partialBucketsBySize.set(item.sizeBytes, buckets);
            }
            const group = buckets.get(partial);
            if (group) {
              group.push(item);
            } else {
              buckets.set(partial, [item]);
            }
          }
        );

        if (!partialOk) {
          await handleStop();
          return;
        }

        // Phase 1b: Concurrent full SHA-256 hashing only for partial collisions (or sizes with cached entries)
        const fullHashTasks: DuplicateHashCandidateRow[] = [];
        for (const [sizeBytes, buckets] of partialBucketsBySize.entries()) {
          const cachedCount = cachedCountBySize.get(sizeBytes) ?? 0;
          for (const partialGroup of buckets.values()) {
            if (partialGroup.length === 1 && cachedCount === 0) {
              processed++;
              maybeEmitProgress(partialGroup[0].filePath);
              continue;
            }
            fullHashTasks.push(...partialGroup);
          }
        }

        const fullOk = await this.runConcurrentPool(
          fullHashTasks,
          FULL_HASH_CONCURRENCY,
          async (item) => {
            const fullHash = await computeFullFileSha256(item.filePath);
            if (fullHash) {
              hashUpdates.push({
                id: item.id,
                fileHash: fullHash,
                hashMtime: item.modifiedAt,
              });
            }
            processed++;
            maybeEmitProgress(item.filePath);
            if (hashUpdates.length >= HASH_DB_BATCH_SIZE) {
              await flushHashes();
            }
          }
        );

        if (!fullOk) {
          await handleStop();
          return;
        }
        await flushHashes();

        // Phase 2: Concurrent perceptual dHash for images (prefer cached thumbnails when available)
        if (includeSimilar && needDHash.length > 0) {
          this.emitProgress({ phase: 'perceptual-hashing', processed, currentPath: '' });
          const dhashOk = await this.runConcurrentPool(
            needDHash,
            getDHashConcurrency(),
            async (item) => {
              const dhash = await this.computeDHash(item.filePath, item.thumbPath);
              if (dhash) {
                hashUpdates.push({
                  id: item.id,
                  dhash,
                  hashMtime: item.modifiedAt,
                });
              }
              processed++;
              maybeEmitProgress(item.filePath);
              if (hashUpdates.length >= HASH_DB_BATCH_SIZE) {
                await flushHashes();
              }
            }
          );

          if (!dhashOk) {
            await handleStop();
            return;
          }
          await flushHashes();
        }
        await this.db.flush();

        // Phase 3: Group results and emit updated signal
        this.emitProgress({ phase: 'grouping', currentPath: '' });
        const summary = await this.getDuplicateGroups(driveId, similarityThreshold);
        this.emitProgress({
          status: 'completed',
          phase: 'done',
          processed: totalWork,
          exactGroupsFound: summary.exactGroups.length,
          similarGroupsFound: summary.similarGroups.length,
          currentPath: '',
        });
        this.emit('updated');
      } catch (error) {
        this.emitProgress({
          status: 'error',
          phase: 'done',
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        this.activePromise = null;
      }
    })();

    return this.activePromise;
  }

  /**
   * Groups already-hashed items in SQLite into Exact Copies and Visually Similar clusters.
   */
  async getDuplicateGroups(
    driveId: string | 'all' = 'all',
    similarityThreshold = 6
  ): Promise<DuplicateScanResult> {
    const items = await this.db.getDuplicateSummaryItems(driveId);

    // 1. Exact binary duplicate groups (grouped by SHA-256 `fileHash` + matching sizeBytes)
    const exactMap = new Map<string, DuplicateIndexedMediaItem[]>();
    for (const item of items) {
      if (!item.fileHash) continue;
      const key = `${item.fileHash}:${item.sizeBytes}`;
      const list = exactMap.get(key) ?? [];
      list.push(item);
      exactMap.set(key, list);
    }

    const exactGroups: DuplicateGroup[] = [];
    for (const [key, list] of exactMap.entries()) {
      if (list.length < 2) continue;
      const sorted = [...list].sort((a, b) => a.takenAt - b.takenAt || a.id - b.id);
      const reclaimableBytes = (sorted.length - 1) * sorted[0].sizeBytes;
      exactGroups.push({
        id: `exact-${key}`,
        kind: 'exact',
        similarityPct: 100,
        fileHash: sorted[0].fileHash,
        reclaimableBytes,
        items: sorted,
      });
    }
    exactGroups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);

    // 2. Perceptual dHash visually similar groups
    const dhashItems = items.filter(
      (i): i is DuplicateIndexedMediaItem & { dhash: string } =>
        typeof i.dhash === 'string' && i.dhash.length === 16
    );
    const rawSimilar = clusterSimilarDHashes(dhashItems, similarityThreshold);

    const similarGroups: DuplicateGroup[] = rawSimilar.map((cluster) => {
      const sorted = [...cluster.items].sort((a, b) => {
        const resA = (a.width ?? 0) * (a.height ?? 0);
        const resB = (b.width ?? 0) * (b.height ?? 0);
        if (resB !== resA) return resB - resA;
        if (b.sizeBytes !== a.sizeBytes) return b.sizeBytes - a.sizeBytes;
        return a.takenAt - b.takenAt || a.id - b.id;
      });
      const totalSize = sorted.reduce((acc, m) => acc + m.sizeBytes, 0);
      const reclaimableBytes = Math.max(0, totalSize - sorted[0].sizeBytes);
      const similarityPct = Math.max(
        50,
        Math.round(((64 - cluster.maxDistance) / 64) * 100)
      );
      return {
        id: `similar-${sorted.map((m) => m.id).join('-')}`,
        kind: 'similar',
        similarityPct,
        reclaimableBytes,
        items: sorted,
      };
    });
    similarGroups.sort((a, b) => b.reclaimableBytes - a.reclaimableBytes);

    const totalReclaimableBytes =
      exactGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0) +
      similarGroups.reduce((acc, g) => acc + g.reclaimableBytes, 0);

    return {
      exactGroups,
      similarGroups,
      totalReclaimableBytes,
    };
  }

  pause(): void {
    if (this.activePromise && !this.paused) {
      this.paused = true;
      this.emitProgress({ status: 'paused' });
    }
  }

  resume(): void {
    if (this.activePromise && this.paused) {
      this.paused = false;
      this.emitProgress({ status: 'scanning' });
    }
  }

  stop(): void {
    if (this.activePromise) {
      this.stopRequested = true;
      this.paused = false;
    }
  }
}
