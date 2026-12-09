import { parentPort, workerData } from 'node:worker_threads';
import { getNodeRequire } from './cjsRequire.ts';

interface WorkerInitData {
  modelsDir: string;
}

interface WorkerOcrMessage {
  jobId: number;
  pngBytes: Uint8Array;
  languages: string;
  psm?: string;
  allowInvert?: boolean;
}

interface TesseractWorkerInstance {
  recognize(
    image: Buffer,
    options?: Record<string, unknown>,
    output?: Record<string, boolean>
  ): Promise<{
    data: {
      text: string;
      confidence: number;
    };
  }>;
  setParameters?(params: Record<string, string | number>): Promise<unknown>;
  terminate(): Promise<void>;
}

async function runOcrWorker() {
  if (!parentPort) return;
  const { modelsDir } = workerData as WorkerInitData;
  const tesseract = getNodeRequire()('tesseract.js') as {
    createWorker: (
      langs?: string,
      oem?: number,
      options?: Record<string, unknown>
    ) => Promise<TesseractWorkerInstance>;
  };

  let activeLanguages = '';
  let activeParamsKey = '';
  let activeWorker: TesseractWorkerInstance | null = null;

  const ensureLangWorker = async (
    languages: string,
    psm: string,
    allowInvert: boolean
  ): Promise<TesseractWorkerInstance> => {
    if (!activeWorker || activeLanguages !== languages) {
      if (activeWorker) {
        await activeWorker.terminate().catch(() => {});
        activeWorker = null;
      }
      activeWorker = await tesseract.createWorker(languages, 1, {
        langPath: modelsDir,
        cacheMethod: 'none',
        gzip: true,
      });
      activeLanguages = languages;
      activeParamsKey = '';
    }

    const paramsKey = `${psm}|${allowInvert ? '1' : '0'}`;
    if (
      activeParamsKey !== paramsKey &&
      typeof activeWorker.setParameters === 'function'
    ) {
      await activeWorker.setParameters({
        tessedit_pageseg_mode: psm,
        user_defined_dpi: '150',
        tessedit_do_invert: allowInvert ? '1' : '0',
      });
      activeParamsKey = paramsKey;
    }

    return activeWorker;
  };

  parentPort.postMessage({ type: 'ready' });

  parentPort.on('message', async (msg: WorkerOcrMessage) => {
    try {
      const worker = await ensureLangWorker(
        msg.languages || 'eng',
        msg.psm || '3',
        Boolean(msg.allowInvert)
      );
      const imgBuf = Buffer.from(
        msg.pngBytes.buffer,
        msg.pngBytes.byteOffset,
        msg.pngBytes.byteLength
      );
      const res = await worker.recognize(imgBuf, undefined, {
        text: true,
        blocks: false,
        hocr: false,
        tsv: false,
        box: false,
        unlv: false,
        osd: false,
        pdf: false,
      });
      parentPort!.postMessage({
        type: 'result',
        jobId: msg.jobId,
        text: res.data?.text ?? '',
        confidence: res.data?.confidence ?? 0,
      });
    } catch (error) {
      parentPort!.postMessage({
        type: 'result',
        jobId: msg.jobId,
        text: '',
        confidence: 0,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

void runOcrWorker().catch((err) => {
  parentPort?.postMessage({
    type: 'init-error',
    error: err instanceof Error ? err.message : String(err),
  });
});
