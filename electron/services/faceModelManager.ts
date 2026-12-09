import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FaceModelStatus } from '../../src/shared/types.ts';

export interface FaceModelSpec {
  fileName: string;
  url: string;
  expectedBytes: number;
  sha256: string;
}

export const FACE_MODEL_SPECS: FaceModelSpec[] = [
  {
    fileName: 'det_500m.onnx',
    url: 'https://huggingface.co/deepghs/insightface/resolve/main/buffalo_s/det_500m.onnx',
    expectedBytes: 2524817,
    sha256: '5e4447f50245bbd7966bd6c0fa52938c61474a04ec7def48753668a9d8b4ea3a',
  },
  {
    fileName: 'w600k_mbf.onnx',
    url: 'https://huggingface.co/deepghs/insightface/resolve/main/buffalo_s/w600k_mbf.onnx',
    expectedBytes: 13616099,
    sha256: '9cc6e4a75f0e2bf0b1aed94578f144d15175f357bdc05e815e5c4a02b319eb4f',
  },
];

export const TOTAL_FACE_MODEL_BYTES = FACE_MODEL_SPECS.reduce(
  (sum, spec) => sum + spec.expectedBytes,
  0
);

export class FaceModelManager {
  private downloading = false;
  private abortController: AbortController | null = null;
  private status: FaceModelStatus;
  private listeners = new Set<(status: FaceModelStatus) => void>();

  constructor(
    private readonly modelsDir: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly specs: FaceModelSpec[] = FACE_MODEL_SPECS
  ) {
    this.status = this.computeDiskStatus();
  }

  private computeDiskStatus(): FaceModelStatus {
    const totalBytes = this.specs.reduce((s, m) => s + m.expectedBytes, 0);
    const allPresent = this.specs.every((spec) => {
      const p = path.join(this.modelsDir, spec.fileName);
      if (!fs.existsSync(p)) return false;
      try {
        return fs.statSync(p).size > 0;
      } catch {
        return false;
      }
    });

    return {
      status: allPresent ? 'installed' : 'not_installed',
      downloadedBytes: allPresent ? totalBytes : 0,
      totalBytes,
      modelsDir: this.modelsDir,
    };
  }

  onStatusChange(listener: (status: FaceModelStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitStatus(): void {
    const snap = { ...this.status };
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  getStatus(): FaceModelStatus {
    if (!this.downloading && this.status.status !== 'error') {
      this.status = this.computeDiskStatus();
    }
    return { ...this.status };
  }

  areModelsInstalled(): boolean {
    return this.computeDiskStatus().status === 'installed';
  }

  getModelPaths(): { detModelPath: string; recModelPath: string } {
    return {
      detModelPath: path.join(this.modelsDir, this.specs[0].fileName),
      recModelPath: path.join(this.modelsDir, this.specs[1].fileName),
    };
  }

  cancelDownload(): void {
    this.abortController?.abort();
  }

  async deleteModels(): Promise<FaceModelStatus> {
    if (this.downloading) {
      this.cancelDownload();
    }
    for (const spec of this.specs) {
      const p = path.join(this.modelsDir, spec.fileName);
      const part = `${p}.part`;
      for (const candidate of [p, part]) {
        if (fs.existsSync(candidate)) {
          try {
            fs.unlinkSync(candidate);
          } catch {
            // Ignore
          }
        }
      }
    }
    this.status = this.computeDiskStatus();
    this.emitStatus();
    return this.getStatus();
  }

  async downloadModels(): Promise<FaceModelStatus> {
    if (this.downloading) {
      return this.getStatus();
    }
    if (this.areModelsInstalled()) {
      this.status = this.computeDiskStatus();
      this.emitStatus();
      return this.getStatus();
    }

    fs.mkdirSync(this.modelsDir, { recursive: true });
    this.downloading = true;
    this.abortController = new AbortController();

    const totalBytes = this.specs.reduce((s, m) => s + m.expectedBytes, 0);
    let completedPriorBytes = 0;

    this.status = {
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes,
      currentFile: this.specs[0]?.fileName,
      modelsDir: this.modelsDir,
    };
    this.emitStatus();

    try {
      for (const spec of this.specs) {
        if (this.abortController.signal.aborted) {
          throw new Error('Model download cancelled');
        }

        const targetPath = path.join(this.modelsDir, spec.fileName);
        if (fs.existsSync(targetPath) && fs.statSync(targetPath).size > 0) {
          completedPriorBytes += spec.expectedBytes;
          this.status.downloadedBytes = completedPriorBytes;
          this.emitStatus();
          continue;
        }

        const partPath = `${targetPath}.part`;
        if (fs.existsSync(partPath)) {
          fs.unlinkSync(partPath);
        }

        this.status.currentFile = spec.fileName;
        this.emitStatus();

        const response = await this.fetchFn(spec.url, {
          redirect: 'follow',
          signal: this.abortController.signal,
        });
        if (!response.ok || !response.body) {
          throw new Error(
            `Failed to download ${spec.fileName} (HTTP ${response.status})`
          );
        }

        const hash = crypto.createHash('sha256');
        const stream = fs.createWriteStream(partPath);
        const reader = response.body.getReader();
        let fileBytes = 0;
        let lastEmit = Date.now();

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (this.abortController.signal.aborted) {
              throw new Error('Model download cancelled');
            }
            if (value) {
              hash.update(value);
              fileBytes += value.byteLength;
              if (!stream.write(value)) {
                await new Promise<void>((resolve) => stream.once('drain', resolve));
              }
              const now = Date.now();
              if (now - lastEmit >= 120) {
                lastEmit = now;
                this.status.downloadedBytes = completedPriorBytes + fileBytes;
                this.emitStatus();
              }
            }
          }
        } finally {
          await new Promise<void>((resolve) => stream.end(resolve));
        }

        const actualSha = hash.digest('hex');
        if (spec.sha256 && actualSha !== spec.sha256) {
          fs.unlinkSync(partPath);
          throw new Error(`Checksum mismatch for ${spec.fileName}`);
        }

        fs.renameSync(partPath, targetPath);
        completedPriorBytes += fileBytes || spec.expectedBytes;
        this.status.downloadedBytes = completedPriorBytes;
        this.emitStatus();
      }

      this.status = this.computeDiskStatus();
      this.emitStatus();
      return this.getStatus();
    } catch (error) {
      // Clean up any partial files
      for (const spec of this.specs) {
        const partPath = path.join(this.modelsDir, `${spec.fileName}.part`);
        if (fs.existsSync(partPath)) {
          try {
            fs.unlinkSync(partPath);
          } catch {
            // Ignore
          }
        }
      }
      const cancelled = this.abortController?.signal.aborted;
      this.status = cancelled
        ? this.computeDiskStatus()
        : {
            status: 'error',
            downloadedBytes: 0,
            totalBytes,
            modelsDir: this.modelsDir,
            error: error instanceof Error ? error.message : String(error),
          };
      this.emitStatus();
      return this.getStatus();
    } finally {
      this.downloading = false;
      this.abortController = null;
    }
  }
}
