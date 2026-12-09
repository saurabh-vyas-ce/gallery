import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { FaceModelManager } from './faceModelManager.ts';
import type {
  DetectedFaceOutput,
  IFaceDetectorAdapter,
  PreparedFaceInput,
} from './faceScanner.ts';

interface PendingWorkerJob {
  resolve: (faces: DetectedFaceOutput[]) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface WorkerOutMessage {
  type: 'ready' | 'result' | 'init-error';
  jobId?: number;
  faces?: Array<{
    boxX: number;
    boxY: number;
    boxW: number;
    boxH: number;
    score: number;
    embedding: number[];
  }>;
  error?: string;
}

/**
 * Runs InsightFace SCRFD + ArcFace models via `onnxruntime-node` in a background
 * Node `worker_threads` worker, keeping Electron's UI and Main thread responsive.
 */
export class OnnxFaceDetectorAdapter implements IFaceDetectorAdapter {
  readonly recommendedThreshold = 0.42;

  private worker: Worker | null = null;
  private readyPromise: Promise<Worker> | null = null;
  private nextJobId = 1;
  private pendingJobs = new Map<number, PendingWorkerJob>();
  private idleDisposeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly mainDir: string,
    private readonly modelManager: FaceModelManager
  ) {}

  scheduleIdleDispose(delayMs = 15000): void {
    if (this.idleDisposeTimer) clearTimeout(this.idleDisposeTimer);
    this.idleDisposeTimer = setTimeout(() => {
      this.idleDisposeTimer = null;
      if (this.pendingJobs.size === 0) {
        void this.dispose();
      }
    }, delayMs);
  }

  cancelIdleDispose(): void {
    if (this.idleDisposeTimer) {
      clearTimeout(this.idleDisposeTimer);
      this.idleDisposeTimer = null;
    }
  }

  private async ensureWorkerReady(): Promise<Worker> {
    if (!this.modelManager.areModelsInstalled()) {
      throw new Error(
        'Face recognition models are not installed. Download them from People & Faces first.'
      );
    }

    if (this.worker && this.readyPromise) {
      return this.readyPromise;
    }

    const { detModelPath, recModelPath } = this.modelManager.getModelPaths();
    const workerPath = path.join(this.mainDir, 'onnxFaceWorker.js');

    const w = new Worker(workerPath, {
      workerData: { detModelPath, recModelPath },
    });
    this.worker = w;

    this.readyPromise = new Promise<Worker>((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('ONNX face worker initialization timed out'));
        }
      }, 20000);

      w.on('message', (msg: WorkerOutMessage) => {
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
            reject(new Error(msg.error || 'ONNX face worker failed to initialize'));
          }
          return;
        }
        if (msg.type === 'result' && msg.jobId != null) {
          const job = this.pendingJobs.get(msg.jobId);
          if (!job) return;
          this.pendingJobs.delete(msg.jobId);
          clearTimeout(job.timer);
          if (msg.error) {
            job.reject(new Error(msg.error));
            return;
          }
          job.resolve(
            (msg.faces ?? []).map((f) => ({
              boxX: f.boxX,
              boxY: f.boxY,
              boxW: f.boxW,
              boxH: f.boxH,
              score: f.score,
              embedding: new Float32Array(f.embedding),
            }))
          );
        }
      });

      w.on('error', (err) => {
        const error = err instanceof Error ? err : new Error(String(err));
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(error);
        }
        for (const [, job] of this.pendingJobs.entries()) {
          clearTimeout(job.timer);
          job.reject(error);
        }
        this.pendingJobs.clear();
        this.worker = null;
        this.readyPromise = null;
      });

      w.on('exit', () => {
        for (const [, job] of this.pendingJobs.entries()) {
          clearTimeout(job.timer);
          job.reject(new Error('ONNX face worker exited'));
        }
        this.pendingJobs.clear();
        if (this.worker === w) {
          this.worker = null;
          this.readyPromise = null;
        }
      });
    });

    return this.readyPromise;
  }

  async detectFaces(
    input: PreparedFaceInput,
    minFacePx = 36,
    minDetectionScore = 0.5
  ): Promise<DetectedFaceOutput[]> {
    this.cancelIdleDispose();
    const w = await this.ensureWorkerReady();

    const jobId = this.nextJobId++;
    const payloadBytes = new Uint8Array(
      input.buffer.buffer,
      input.buffer.byteOffset,
      input.buffer.byteLength
    );

    return new Promise<DetectedFaceOutput[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingJobs.delete(jobId);
        reject(new Error('ONNX face detection timeout'));
      }, 20000);

      this.pendingJobs.set(jobId, { resolve, reject, timer });
      w.postMessage({
        jobId,
        rgbaBytes: payloadBytes,
        width: input.width,
        height: input.height,
        minFacePx,
        minScore: minDetectionScore,
      });
    });
  }

  async dispose(): Promise<void> {
    this.cancelIdleDispose();
    const w = this.worker;
    this.worker = null;
    this.readyPromise = null;
    if (w) {
      await w.terminate().catch(() => {});
    }
  }
}
