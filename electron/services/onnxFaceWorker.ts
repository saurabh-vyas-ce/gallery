import { parentPort, workerData } from 'node:worker_threads';
import type * as OrtModule from 'onnxruntime-node';
import { getNodeRequire } from './cjsRequire.ts';
import {
  alignFaceForArcface,
  ARCFACE_INPUT_SIZE,
  decodeScrfdOutputs,
  preprocessForScrfd,
  SCRFD_INPUT_SIZE,
} from './onnxFaceUtils.ts';

interface WorkerInitData {
  detModelPath: string;
  recModelPath: string;
}

interface WorkerDetectMessage {
  jobId: number;
  rgbaBytes: Uint8Array;
  width: number;
  height: number;
  minFacePx: number;
  minScore?: number;
}

interface WorkerDetectedFace {
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  score: number;
  embedding: number[];
}

async function runWorker() {
  if (!parentPort) return;
  const { detModelPath, recModelPath } = workerData as WorkerInitData;
  const ort = getNodeRequire()('onnxruntime-node') as typeof OrtModule;

  const [detSession, recSession] = await Promise.all([
    ort.InferenceSession.create(detModelPath, { executionProviders: ['cpu'] }),
    ort.InferenceSession.create(recModelPath, { executionProviders: ['cpu'] }),
  ]);

  const detInputName = detSession.inputNames[0];
  const recInputName = recSession.inputNames[0];
  const recOutputName = recSession.outputNames[0];

  parentPort.postMessage({ type: 'ready' });

  parentPort.on('message', async (msg: WorkerDetectMessage) => {
    try {
      const { jobId, rgbaBytes, width, height, minFacePx, minScore } = msg;
      const { tensorData, detScale } = preprocessForScrfd(
        rgbaBytes,
        width,
        height,
        SCRFD_INPUT_SIZE
      );

      const detTensor = new ort.Tensor('float32', tensorData, [
        1,
        3,
        SCRFD_INPUT_SIZE,
        SCRFD_INPUT_SIZE,
      ]);
      const detOut = await detSession.run({ [detInputName]: detTensor });
      const proposals = decodeScrfdOutputs(
        detOut as unknown as Record<string, { data: Float32Array }>,
        detSession.outputNames,
        detScale,
        width,
        height,
        { scoreThreshold: minScore ?? 0.5, iouThreshold: 0.4, maxDetected: 16 }
      );

      const faces: WorkerDetectedFace[] = [];

      for (const prop of proposals) {
        const bw = prop.x2 - prop.x1;
        const bh = prop.y2 - prop.y1;
        if (Math.min(bw, bh) < minFacePx) continue;

        const alignedData = alignFaceForArcface(
          rgbaBytes,
          width,
          height,
          prop.landmarks,
          ARCFACE_INPUT_SIZE
        );
        const recTensor = new ort.Tensor('float32', alignedData, [
          1,
          3,
          ARCFACE_INPUT_SIZE,
          ARCFACE_INPUT_SIZE,
        ]);
        const recOut = await recSession.run({ [recInputName]: recTensor });
        const embData = recOut[recOutputName]?.data as Float32Array | undefined;
        if (!embData || embData.length === 0) continue;

        faces.push({
          boxX: Math.max(0, Math.min(1, prop.x1 / width)),
          boxY: Math.max(0, Math.min(1, prop.y1 / height)),
          boxW: Math.max(0, Math.min(1, bw / width)),
          boxH: Math.max(0, Math.min(1, bh / height)),
          score: prop.score,
          embedding: Array.from(embData),
        });
      }

      parentPort!.postMessage({ type: 'result', jobId, faces });
    } catch (error) {
      parentPort!.postMessage({
        type: 'result',
        jobId: msg.jobId,
        faces: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}

void runWorker().catch((err) => {
  parentPort?.postMessage({
    type: 'init-error',
    error: err instanceof Error ? err.message : String(err),
  });
});
