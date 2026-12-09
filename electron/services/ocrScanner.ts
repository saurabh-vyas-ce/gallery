import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type {
  MediaItem,
  OcrAccuracyPreset,
  OcrLanguageMode,
  OcrScanOptions,
  OcrScanProgress,
} from '../../src/shared/types.ts';
import { getNodeRequire } from './cjsRequire.ts';
import type { IDatabaseAdapter, MediaOcrUpdate, PendingOcrMediaRow } from './database.ts';
import { classifyOcrText } from './ocrClassifier.ts';
import type { OcrModelManager } from './ocrModelManager.ts';

export interface OcrOutput {
  text: string;
  confidence: number;
}

export interface OcrRecognizeCallOptions {
  psm?: string;
  targetConcurrency?: number;
  allowInvert?: boolean;
}

export interface IOcrEngineAdapter {
  recognizeText(
    pngBuffer: Buffer,
    languages: OcrLanguageMode,
    options?: OcrRecognizeCallOptions
  ): Promise<OcrOutput>;
  scheduleIdleDispose?(delayMs?: number): void;
  dispose?(): Promise<void>;
}

interface PendingOcrJob {
  jobId: number;
  resolve: (out: OcrOutput) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface QueuedOcrRequest {
  pngBuffer: Buffer;
  languages: OcrLanguageMode;
  psm: string;
  allowInvert: boolean;
  resolve: (out: OcrOutput) => void;
  reject: (err: Error) => void;
}

interface WorkerOutMsg {
  type: 'ready' | 'result' | 'init-error';
  jobId?: number;
  text?: string;
  confidence?: number;
  error?: string;
}

interface WorkerSlot {
  worker: Worker | null;
  readyPromise: Promise<Worker> | null;
  busy: boolean;
  jobsProcessed: number;
  currentJob: PendingOcrJob | null;
}

const SLOT_RECYCLE_INTERVAL = 300;
const MAX_POOL_WORKERS = 8;

export class TesseractOcrWorkerAdapter implements IOcrEngineAdapter {
  private slots: WorkerSlot[] = [];
  private waitQueue: QueuedOcrRequest[] = [];
  private nextJobId = 1;
  private idleDisposeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly mainDir: string,
    private readonly modelManager: OcrModelManager
  ) {}

  scheduleIdleDispose(delayMs = 15000): void {
    if (this.idleDisposeTimer) clearTimeout(this.idleDisposeTimer);
    this.idleDisposeTimer = setTimeout(() => {
      this.idleDisposeTimer = null;
      const anyBusy = this.slots.some((s) => s.busy) || this.waitQueue.length > 0;
      if (!anyBusy) {
        void this.dispose();
      }
    }, delayMs);
  }

  private cancelIdleDispose(): void {
    if (this.idleDisposeTimer) {
      clearTimeout(this.idleDisposeTimer);
      this.idleDisposeTimer = null;
    }
  }

  private async ensureSlotWorkerReady(
    slot: WorkerSlot,
    languages: OcrLanguageMode
  ): Promise<Worker> {
    if (!this.modelManager.areModelsInstalled(languages)) {
      throw new Error(
        'OCR language models are not installed. Download them from Documents & Text first.'
      );
    }

    if (slot.jobsProcessed >= SLOT_RECYCLE_INTERVAL && slot.worker) {
      await slot.worker.terminate().catch(() => {});
      slot.worker = null;
      slot.readyPromise = null;
      slot.jobsProcessed = 0;
    }

    if (slot.worker && slot.readyPromise) {
      return slot.readyPromise;
    }

    const workerPath = path.join(this.mainDir, 'ocrWorker.js');
    const w = new Worker(workerPath, {
      workerData: { modelsDir: this.modelManager.getModelsDir() },
    });
    slot.worker = w;

    slot.readyPromise = new Promise<Worker>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('OCR worker initialization timed out'));
        }
      }, 20000);

      w.on('message', (msg: WorkerOutMsg) => {
        if (msg.type === 'ready') {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            resolve(w);
          }
          return;
        }
        if (msg.type === 'init-error') {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error(msg.error || 'OCR worker failed to initialize'));
          }
          return;
        }
        if (msg.type === 'result' && msg.jobId != null) {
          const job = slot.currentJob;
          if (!job || job.jobId !== msg.jobId) return;
          slot.currentJob = null;
          clearTimeout(job.timer);
          if (msg.error) {
            job.reject(new Error(msg.error));
            return;
          }
          job.resolve({
            text: msg.text ?? '',
            confidence: msg.confidence ?? 0,
          });
        }
      });

      w.on('error', (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(error);
        }
        if (slot.currentJob) {
          clearTimeout(slot.currentJob.timer);
          slot.currentJob.reject(error);
          slot.currentJob = null;
        }
        if (slot.worker === w) {
          slot.worker = null;
          slot.readyPromise = null;
        }
      });

      w.on('exit', () => {
        if (slot.currentJob) {
          clearTimeout(slot.currentJob.timer);
          slot.currentJob.reject(new Error('OCR worker exited'));
          slot.currentJob = null;
        }
        if (slot.worker === w) {
          slot.worker = null;
          slot.readyPromise = null;
        }
      });
    });

    return slot.readyPromise;
  }

  private runOnSlot(
    slot: WorkerSlot,
    req: QueuedOcrRequest
  ): void {
    slot.busy = true;
    void (async () => {
      try {
        const w = await this.ensureSlotWorkerReady(slot, req.languages);
        const jobId = this.nextJobId++;
        const payloadBytes = new Uint8Array(
          req.pngBuffer.buffer,
          req.pngBuffer.byteOffset,
          req.pngBuffer.byteLength
        );

        const out = await new Promise<OcrOutput>((resolve, reject) => {
          const timer = setTimeout(() => {
            if (slot.currentJob?.jobId === jobId) {
              slot.currentJob = null;
            }
            reject(new Error('OCR recognition timed out'));
          }, 30000);

          slot.currentJob = { jobId, resolve, reject, timer };
          w.postMessage({
            jobId,
            pngBytes: payloadBytes,
            languages: req.languages,
            psm: req.psm,
            allowInvert: req.allowInvert,
          });
        });

        slot.jobsProcessed += 1;
        req.resolve(out);
      } catch (err) {
        req.reject(err instanceof Error ? err : new Error(String(err)));
      } finally {
        slot.busy = false;
        const nextReq = this.waitQueue.shift();
        if (nextReq) {
          this.runOnSlot(slot, nextReq);
        }
      }
    })();
  }

  async recognizeText(
    pngBuffer: Buffer,
    languages: OcrLanguageMode,
    options: OcrRecognizeCallOptions = {}
  ): Promise<OcrOutput> {
    this.cancelIdleDispose();
    const maxWorkers = Math.min(
      MAX_POOL_WORKERS,
      Math.max(1, options.targetConcurrency ?? 1)
    );
    const psm = options.psm ?? '3';
    const allowInvert = options.allowInvert ?? false;

    return new Promise<OcrOutput>((resolve, reject) => {
      const req: QueuedOcrRequest = {
        pngBuffer,
        languages,
        psm,
        allowInvert,
        resolve,
        reject,
      };

      const idleSlot = this.slots.find((s) => !s.busy);
      if (idleSlot) {
        this.runOnSlot(idleSlot, req);
        return;
      }

      if (this.slots.length < maxWorkers) {
        const newSlot: WorkerSlot = {
          worker: null,
          readyPromise: null,
          busy: false,
          jobsProcessed: 0,
          currentJob: null,
        };
        this.slots.push(newSlot);
        this.runOnSlot(newSlot, req);
        return;
      }

      this.waitQueue.push(req);
    });
  }

  async dispose(): Promise<void> {
    this.cancelIdleDispose();
    const pendingQueue = this.waitQueue.splice(0);
    for (const q of pendingQueue) {
      q.reject(new Error('OCR worker pool disposed'));
    }
    const oldSlots = this.slots.splice(0);
    await Promise.all(
      oldSlots.map(async (slot) => {
        if (slot.currentJob) {
          clearTimeout(slot.currentJob.timer);
          slot.currentJob.reject(new Error('OCR worker pool disposed'));
          slot.currentJob = null;
        }
        if (slot.worker) {
          await slot.worker.terminate().catch(() => {});
        }
      })
    );
  }
}

type SharpFactory = typeof import('sharp').default;

function tryLoadSharp(): SharpFactory | null {
  try {
    const s = getNodeRequire()('sharp') as SharpFactory;
    s.cache({ memory: 32, files: 0, items: 32 });
    s.concurrency(Math.min(4, Math.max(2, Math.floor((os.cpus().length || 4) / 2))));
    return s;
  } catch {
    return null;
  }
}

export interface ResolvedOcrTuning {
  preset: OcrAccuracyPreset;
  concurrency: number;
  maxEdgePx: number;
  preferCachedThumbnails: boolean;
  minConfidence: number;
  enhanceContrast: boolean;
  psmMode: '3' | '6' | '11';
}

export function resolveOcrTuning(options: OcrScanOptions = {}): ResolvedOcrTuning {
  const cpuCount = os.cpus().length || 4;
  const cpuCap = Math.max(2, Math.min(MAX_POOL_WORKERS, cpuCount));
  const preset: OcrAccuracyPreset = options.accuracyPreset ?? 'balanced';

  const presetDefaults: Record<OcrAccuracyPreset, Omit<ResolvedOcrTuning, 'preset'>> = {
    fast: {
      concurrency: Math.min(cpuCap, Math.max(3, cpuCount - 1)),
      maxEdgePx: 880,
      preferCachedThumbnails: true,
      minConfidence: 58,
      enhanceContrast: false,
      psmMode: '6',
    },
    balanced: {
      concurrency: Math.min(cpuCap, Math.max(2, Math.floor(cpuCount * 0.75))),
      maxEdgePx: 1150,
      preferCachedThumbnails: false,
      minConfidence: 52,
      enhanceContrast: false,
      psmMode: '3',
    },
    accurate: {
      concurrency: Math.min(4, Math.max(2, Math.floor(cpuCount / 2))),
      maxEdgePx: 1800,
      preferCachedThumbnails: false,
      minConfidence: 42,
      enhanceContrast: true,
      psmMode: '3',
    },
  };

  const base = presetDefaults[preset];
  return {
    preset,
    concurrency: Math.min(
      MAX_POOL_WORKERS,
      Math.max(1, options.concurrency ?? base.concurrency)
    ),
    maxEdgePx: Math.min(2400, Math.max(600, options.maxEdgePx ?? base.maxEdgePx)),
    preferCachedThumbnails:
      options.preferCachedThumbnails ?? base.preferCachedThumbnails,
    minConfidence: Math.min(85, Math.max(0, options.minConfidence ?? base.minConfidence)),
    enhanceContrast: options.enhanceContrast ?? base.enhanceContrast,
    psmMode: options.psmMode ?? base.psmMode,
  };
}

const MIN_OCR_EDGE_PX = 120;
const DB_BATCH_SIZE = 10;

export class OcrScanCoordinator {
  private abortController: AbortController | null = null;
  private paused = false;
  private resumeResolvers: Array<() => void> = [];
  private readonly sharpFn: SharpFactory | null;

  private progress: OcrScanProgress = {
    status: 'idle',
    totalMedia: 0,
    scannedMedia: 0,
    textFound: 0,
    documentsFound: 0,
    greetingsFound: 0,
    currentPath: '',
  };

  private progressListeners = new Set<(progress: OcrScanProgress) => void>();
  private updatedListeners = new Set<() => void>();

  constructor(
    private readonly db: IDatabaseAdapter,
    private readonly engine: IOcrEngineAdapter
  ) {
    this.sharpFn = tryLoadSharp();
  }

  onProgress(listener: (progress: OcrScanProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  onUpdated(listener: () => void): () => void {
    this.updatedListeners.add(listener);
    return () => this.updatedListeners.delete(listener);
  }

  private emitProgress(): void {
    const snap = { ...this.progress };
    for (const listener of this.progressListeners) {
      listener(snap);
    }
  }

  private emitUpdated(): void {
    for (const listener of this.updatedListeners) {
      listener();
    }
  }

  getProgress(): OcrScanProgress {
    return { ...this.progress };
  }

  pause(): void {
    if (!this.abortController || this.paused) return;
    this.paused = true;
    this.progress.status = 'paused';
    this.emitProgress();
  }

  resume(): void {
    if (!this.abortController || !this.paused) return;
    this.paused = false;
    this.progress.status = 'scanning';
    const resolvers = this.resumeResolvers.splice(0);
    for (const r of resolvers) r();
    this.emitProgress();
  }

  stop(): void {
    if (!this.abortController) return;
    this.abortController.abort();
    this.paused = false;
    const resolvers = this.resumeResolvers.splice(0);
    for (const r of resolvers) r();
  }

  private async waitIfPaused(): Promise<void> {
    if (!this.paused) return;
    await new Promise<void>((resolve) => {
      this.resumeResolvers.push(resolve);
    });
  }

  private async preprocessPath(
    sourcePath: string,
    maxEdgePx: number,
    enhanceMode: 'none' | 'standard' | 'strong'
  ): Promise<Buffer | null> {
    if (!fs.existsSync(sourcePath)) return null;
    if (this.sharpFn) {
      try {
        // Resize before auto-orient so libjpeg DCT shrink-on-load skips decoding full-res bitmaps
        let pipeline = this.sharpFn(sourcePath, {
          failOn: 'none',
          sequentialRead: true,
          limitInputPixels: 268402689,
        })
          .resize(maxEdgePx, maxEdgePx, {
            fit: 'inside',
            withoutEnlargement: true,
          })
          .rotate()
          .grayscale()
          .normalize();

        if (enhanceMode === 'standard') {
          pipeline = pipeline.linear(1.18, -14).sharpen({ sigma: 1.0 });
        } else if (enhanceMode === 'strong') {
          pipeline = pipeline.linear(1.35, -28).sharpen({ sigma: 1.25 });
        }

        const res = await pipeline
          .png({ compressionLevel: 0, adaptiveFiltering: false })
          .toBuffer({ resolveWithObject: true });

        if (res.info.width < MIN_OCR_EDGE_PX && res.info.height < MIN_OCR_EDGE_PX) {
          return null;
        }
        return res.data;
      } catch {
        return null;
      }
    }
    return fs.promises.readFile(sourcePath).catch(() => null);
  }

  private async prepareImageForOcr(
    row: Pick<PendingOcrMediaRow, 'filePath' | 'thumbPath'>,
    tuning: ResolvedOcrTuning
  ): Promise<Buffer | null> {
    const enhanceMode = tuning.enhanceContrast ? 'standard' : 'none';
    if (tuning.preferCachedThumbnails && row.thumbPath && fs.existsSync(row.thumbPath)) {
      const thumbBuf = await this.preprocessPath(
        row.thumbPath,
        tuning.maxEdgePx,
        enhanceMode
      );
      if (thumbBuf) return thumbBuf;
    }
    return this.preprocessPath(row.filePath, tuning.maxEdgePx, enhanceMode);
  }

  private async recognizeAndClassify(
    row: Pick<PendingOcrMediaRow, 'filePath' | 'thumbPath'>,
    languages: OcrLanguageMode,
    tuning: ResolvedOcrTuning
  ): Promise<{
    cleanText: string;
    category?: MediaItem['ocrCategory'];
    tags: string[];
  }> {
    const prepared = await this.prepareImageForOcr(row, tuning);
    if (!prepared) {
      return { cleanText: '', tags: [] };
    }

    let bestOut = await this.engine.recognizeText(prepared, languages, {
      psm: tuning.psmMode,
      targetConcurrency: tuning.concurrency,
      allowInvert: tuning.preset === 'accurate',
    });

    // High-accuracy contrast & PSM fallback for faint ID cards / receipts
    const alphaLen = bestOut.text.replace(/[^A-Za-z0-9\u0900-\u097F]/g, '').length;
    if (
      tuning.enhanceContrast &&
      (bestOut.confidence < 58 || alphaLen < 12) &&
      fs.existsSync(row.filePath)
    ) {
      const retryBuf = await this.preprocessPath(
        row.filePath,
        Math.max(tuning.maxEdgePx, 1800),
        'strong'
      );
      if (retryBuf) {
        const retryOut = await this.engine.recognizeText(retryBuf, languages, {
          psm: tuning.psmMode === '6' ? '3' : '6',
          targetConcurrency: tuning.concurrency,
          allowInvert: true,
        });
        const retryAlpha = retryOut.text.replace(/[^A-Za-z0-9\u0900-\u097F]/g, '').length;
        if (
          retryOut.confidence > bestOut.confidence ||
          (retryAlpha > alphaLen * 1.4 && retryOut.confidence >= bestOut.confidence - 5)
        ) {
          bestOut = retryOut;
        }
      }
    }

    const classified = classifyOcrText(bestOut.text);
    if (!classified.cleanText) {
      return { cleanText: '', tags: [] };
    }

    // Reject low-confidence detections below tuned minimum confidence threshold
    if (tuning.minConfidence > 0 && bestOut.confidence < tuning.minConfidence) {
      return { cleanText: '', tags: [] };
    }

    return {
      cleanText: classified.cleanText,
      category: classified.category,
      tags: classified.tags,
    };
  }

  async scanSingleMedia(
    mediaId: number,
    languages: OcrLanguageMode = 'eng+hin',
    options: Omit<OcrScanOptions, 'driveId' | 'languages' | 'rescanAll'> = {}
  ): Promise<MediaItem | null> {
    const item = await this.db.getMediaById(mediaId);
    if (!item || item.mediaType !== 'image') return item;

    const tuning = resolveOcrTuning({
      accuracyPreset: 'accurate',
      concurrency: 1,
      ...options,
      languages,
    });
    const now = Date.now();
    const res = await this.recognizeAndClassify(item, languages, tuning);

    await this.db.updateMediaOcrBatch([
      {
        id: item.id,
        ocrText: res.cleanText,
        ocrCategory: res.cleanText ? res.category : undefined,
        ocrTags: res.tags,
        ocrScannedAt: now,
      },
    ]);
    await this.db.flush();
    this.emitUpdated();

    if (!this.abortController) {
      this.engine.scheduleIdleDispose?.(15000);
    }

    return this.db.getMediaById(mediaId);
  }

  async startScan(options: OcrScanOptions = {}): Promise<OcrScanProgress> {
    if (this.abortController) {
      return this.getProgress();
    }

    this.abortController = new AbortController();
    this.paused = false;
    const languages: OcrLanguageMode = options.languages ?? 'eng+hin';
    const tuning = resolveOcrTuning(options);

    this.progress = {
      status: 'scanning',
      totalMedia: 0,
      scannedMedia: 0,
      textFound: 0,
      documentsFound: 0,
      greetingsFound: 0,
      currentPath: '',
    };
    this.emitProgress();

    try {
      const targetDriveId = options.driveId ?? 'all';
      if (options.rescanAll) {
        await this.db.clearOcrResults(targetDriveId);
        await this.db.flush();
        this.emitUpdated();
      }

      const pending: PendingOcrMediaRow[] = await this.db.getMediaPendingOcrScan({
        driveId: targetDriveId,
        rescanAll: options.rescanAll ?? false,
      });

      this.progress.totalMedia = pending.length;
      this.emitProgress();

      const pendingUpdates: MediaOcrUpdate[] = [];
      let flushPromise: Promise<void> = Promise.resolve();
      let lastEmit = Date.now();
      let lastUpdatedEmit = Date.now();
      let nextIdx = 0;

      const queueFlush = () => {
        if (pendingUpdates.length === 0) return;
        const batch = pendingUpdates.splice(0, pendingUpdates.length);
        flushPromise = flushPromise.then(() => this.db.updateMediaOcrBatch(batch));
      };

      const workerCount = Math.min(tuning.concurrency, Math.max(1, pending.length));
      const runLane = async () => {
        while (true) {
          if (this.abortController?.signal.aborted) break;
          await this.waitIfPaused();
          if (this.abortController?.signal.aborted) break;

          const idx = nextIdx++;
          if (idx >= pending.length) break;

          const row = pending[idx];
          this.progress.currentPath = row.filePath;
          const now = Date.now();

          try {
            const res = await this.recognizeAndClassify(row, languages, tuning);
            pendingUpdates.push({
              id: row.id,
              ocrText: res.cleanText,
              ocrCategory: res.cleanText ? res.category : undefined,
              ocrTags: res.tags,
              ocrScannedAt: now,
            });
            if (res.cleanText) {
              this.progress.textFound += 1;
              if (res.category === 'document') {
                this.progress.documentsFound += 1;
              } else if (res.category === 'greeting') {
                this.progress.greetingsFound += 1;
              }
            }
          } catch {
            pendingUpdates.push({ id: row.id, ocrText: '', ocrScannedAt: now });
          }

          this.progress.scannedMedia += 1;

          if (pendingUpdates.length >= DB_BATCH_SIZE) {
            queueFlush();
          }

          const tick = Date.now();
          if (tick - lastEmit >= 150) {
            lastEmit = tick;
            this.emitProgress();
          }
          if (tick - lastUpdatedEmit >= 800 && this.progress.textFound > 0) {
            lastUpdatedEmit = tick;
            this.emitUpdated();
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runLane()));
      queueFlush();
      await flushPromise;
      await this.db.flush();

      this.progress.status = this.abortController.signal.aborted
        ? 'stopped'
        : 'completed';
      this.progress.currentPath = '';
      this.emitProgress();
      this.emitUpdated();
      return this.getProgress();
    } catch (error) {
      this.progress.status = 'error';
      this.progress.error = error instanceof Error ? error.message : String(error);
      this.emitProgress();
      return this.getProgress();
    } finally {
      this.abortController = null;
      this.paused = false;
      this.resumeResolvers = [];
      await this.engine.dispose?.();
    }
  }
}
