import fs from 'node:fs';
import path from 'node:path';
import type { OcrLanguageMode, OcrModelStatus } from '../../src/shared/types.ts';

export interface OcrModelSpec {
  lang: 'eng' | 'hin';
  fileName: string;
  url: string;
  expectedBytes: number;
}

export const OCR_MODEL_SPECS: OcrModelSpec[] = [
  {
    lang: 'eng',
    fileName: 'eng.traineddata.gz',
    url: 'https://tessdata.projectnaptha.com/4.0.0_fast/eng.traineddata.gz',
    expectedBytes: 1984273,
  },
  {
    lang: 'hin',
    fileName: 'hin.traineddata.gz',
    url: 'https://tessdata.projectnaptha.com/4.0.0_fast/hin.traineddata.gz',
    expectedBytes: 922758,
  },
];

export const TOTAL_OCR_MODEL_BYTES = OCR_MODEL_SPECS.reduce(
  (sum, spec) => sum + spec.expectedBytes,
  0
);

function isValidGzipHeader(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, buf, 0, 2, 0);
    return bytesRead === 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  } catch {
    return false;
  } finally {
    if (fd != null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore
      }
    }
  }
}

export class OcrModelManager {
  private downloading = false;
  private abortController: AbortController | null = null;
  private status: OcrModelStatus;
  private listeners = new Set<(status: OcrModelStatus) => void>();

  constructor(
    private readonly modelsDir: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly specs: OcrModelSpec[] = OCR_MODEL_SPECS
  ) {
    this.status = this.computeDiskStatus();
  }

  private computeDiskStatus(): OcrModelStatus {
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

  onStatusChange(listener: (status: OcrModelStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitStatus(): void {
    const snap = { ...this.status };
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  getStatus(): OcrModelStatus {
    if (!this.downloading && this.status.status !== 'error') {
      this.status = this.computeDiskStatus();
    }
    return { ...this.status };
  }

  areModelsInstalled(languages: OcrLanguageMode = 'eng+hin'): boolean {
    const needed =
      languages === 'eng'
        ? this.specs.filter((s) => s.lang === 'eng')
        : this.specs;
    return needed.every((spec) => {
      const p = path.join(this.modelsDir, spec.fileName);
      try {
        return fs.existsSync(p) && fs.statSync(p).size > 0;
      } catch {
        return false;
      }
    });
  }

  getModelsDir(): string {
    return this.modelsDir;
  }

  cancelDownload(): void {
    this.abortController?.abort();
  }

  async deleteModels(): Promise<OcrModelStatus> {
    if (this.downloading) {
      this.cancelDownload();
    }
    for (const spec of this.specs) {
      for (const candidate of [
        path.join(this.modelsDir, spec.fileName),
        path.join(this.modelsDir, `${spec.fileName}.part`),
      ]) {
        try {
          if (fs.existsSync(candidate)) fs.unlinkSync(candidate);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    this.status = this.computeDiskStatus();
    this.emitStatus();
    return this.getStatus();
  }

  async downloadModels(): Promise<OcrModelStatus> {
    if (this.downloading) return this.getStatus();
    if (this.areModelsInstalled('eng+hin')) {
      this.status = this.computeDiskStatus();
      this.emitStatus();
      return this.getStatus();
    }

    fs.mkdirSync(this.modelsDir, { recursive: true });
    this.downloading = true;
    this.abortController = new AbortController();
    const totalBytes = this.specs.reduce((s, m) => s + m.expectedBytes, 0);
    let completedBaseBytes = 0;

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
        const finalPath = path.join(this.modelsDir, spec.fileName);
        if (fs.existsSync(finalPath) && fs.statSync(finalPath).size > 0) {
          completedBaseBytes += spec.expectedBytes;
          continue;
        }

        const partPath = `${finalPath}.part`;
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);

        this.status = {
          ...this.status,
          currentFile: spec.fileName,
          downloadedBytes: completedBaseBytes,
        };
        this.emitStatus();

        const resp = await this.fetchFn(spec.url, {
          signal: this.abortController.signal,
        });
        if (!resp.ok || !resp.body) {
          throw new Error(
            `Failed to download ${spec.fileName}: HTTP ${resp.status} ${resp.statusText}`
          );
        }

        const writer = fs.createWriteStream(partPath);
        const reader = resp.body.getReader();
        let fileDownloaded = 0;
        let lastEmit = 0;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              fileDownloaded += value.byteLength;
              if (!writer.write(value)) {
                await new Promise<void>((resolve) => writer.once('drain', resolve));
              }
              const now = Date.now();
              if (now - lastEmit >= 120) {
                lastEmit = now;
                this.status = {
                  ...this.status,
                  downloadedBytes: Math.min(
                    totalBytes,
                    completedBaseBytes + fileDownloaded
                  ),
                };
                this.emitStatus();
              }
            }
          }
          await new Promise<void>((resolve, reject) => {
            writer.end(() => resolve());
            writer.on('error', reject);
          });
        } catch (err) {
          writer.destroy();
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
          throw err;
        }

        if (!isValidGzipHeader(partPath)) {
          fs.unlinkSync(partPath);
          throw new Error(`Downloaded ${spec.fileName} is not a valid gzip traineddata file.`);
        }

        fs.renameSync(partPath, finalPath);
        completedBaseBytes += spec.expectedBytes;
      }

      this.status = {
        status: 'installed',
        downloadedBytes: totalBytes,
        totalBytes,
        modelsDir: this.modelsDir,
      };
      this.emitStatus();
      return this.getStatus();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const aborted = this.abortController?.signal.aborted;
      this.status = {
        status: aborted ? 'not_installed' : 'error',
        downloadedBytes: 0,
        totalBytes,
        modelsDir: this.modelsDir,
        error: aborted ? undefined : msg,
      };
      this.emitStatus();
      return this.getStatus();
    } finally {
      this.downloading = false;
      this.abortController = null;
    }
  }
}
