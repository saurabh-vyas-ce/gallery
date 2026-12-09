export const SCRFD_INPUT_SIZE = 640;
export const ARCFACE_INPUT_SIZE = 112;
export const SCRFD_STRIDES = [8, 16, 32] as const;

/**
 * Standard InsightFace 5-landmark target coordinates for 112x112 ArcFace alignment:
 * [leftEye, rightEye, noseTip, leftMouth, rightMouth]
 */
export const ARCFACE_DST_LANDMARKS: ReadonlyArray<readonly [number, number]> = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

export interface ScrfdFaceProposal {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  score: number;
  landmarks: Array<[number, number]>;
}

export function preprocessForScrfd(
  rgba: Uint8Array | Buffer,
  srcWidth: number,
  srcHeight: number,
  targetSize = SCRFD_INPUT_SIZE
): { tensorData: Float32Array; detScale: number } {
  const detScale = Math.min(targetSize / srcWidth, targetSize / srcHeight);
  const newW = Math.max(1, Math.round(srcWidth * detScale));
  const newH = Math.max(1, Math.round(srcHeight * detScale));

  const planeSize = targetSize * targetSize;
  const tensorData = new Float32Array(3 * planeSize);
  // Pad with 0 pixel value -> (0 - 127.5) / 128.0
  tensorData.fill(-127.5 / 128.0);

  const scaleX = srcWidth / newW;
  const scaleY = srcHeight / newH;

  for (let y = 0; y < newH; y++) {
    const fy = Math.max(0, Math.min(srcHeight - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(srcHeight - 1, y0 + 1);
    const wy = fy - y0;
    const wy0 = 1 - wy;
    const dstRow = y * targetSize;

    for (let x = 0; x < newW; x++) {
      const fx = Math.max(0, Math.min(srcWidth - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(srcWidth - 1, x0 + 1);
      const wx = fx - x0;
      const wx0 = 1 - wx;

      const i00 = (y0 * srcWidth + x0) * 4;
      const i01 = (y0 * srcWidth + x1) * 4;
      const i10 = (y1 * srcWidth + x0) * 4;
      const i11 = (y1 * srcWidth + x1) * 4;

      const w00 = wy0 * wx0;
      const w01 = wy0 * wx;
      const w10 = wy * wx0;
      const w11 = wy * wx;

      const r =
        rgba[i00] * w00 + rgba[i01] * w01 + rgba[i10] * w10 + rgba[i11] * w11;
      const g =
        rgba[i00 + 1] * w00 +
        rgba[i01 + 1] * w01 +
        rgba[i10 + 1] * w10 +
        rgba[i11 + 1] * w11;
      const b =
        rgba[i00 + 2] * w00 +
        rgba[i01 + 2] * w01 +
        rgba[i10 + 2] * w10 +
        rgba[i11 + 2] * w11;

      const idx = dstRow + x;
      tensorData[idx] = (r - 127.5) / 128.0;
      tensorData[planeSize + idx] = (g - 127.5) / 128.0;
      tensorData[2 * planeSize + idx] = (b - 127.5) / 128.0;
    }
  }

  return { tensorData, detScale };
}

export function nmsProposals(
  proposals: ScrfdFaceProposal[],
  iouThreshold = 0.4
): ScrfdFaceProposal[] {
  const sorted = [...proposals].sort((a, b) => b.score - a.score);
  const kept: ScrfdFaceProposal[] = [];

  for (const cand of sorted) {
    let suppressed = false;
    const candArea = Math.max(0, cand.x2 - cand.x1) * Math.max(0, cand.y2 - cand.y1);

    for (const prev of kept) {
      const ix1 = Math.max(cand.x1, prev.x1);
      const iy1 = Math.max(cand.y1, prev.y1);
      const ix2 = Math.min(cand.x2, prev.x2);
      const iy2 = Math.min(cand.y2, prev.y2);
      const iw = Math.max(0, ix2 - ix1);
      const ih = Math.max(0, iy2 - iy1);
      const inter = iw * ih;
      if (inter <= 0) continue;

      const prevArea = Math.max(0, prev.x2 - prev.x1) * Math.max(0, prev.y2 - prev.y1);
      const iou = inter / (candArea + prevArea - inter);
      if (iou > iouThreshold) {
        suppressed = true;
        break;
      }
    }

    if (!suppressed) {
      kept.push(cand);
    }
  }

  return kept;
}

export function decodeScrfdOutputs(
  outputs: Record<string, { data: Float32Array | ArrayLike<number> }>,
  outputNames: readonly string[],
  detScale: number,
  srcWidth: number,
  srcHeight: number,
  options: {
    scoreThreshold?: number;
    iouThreshold?: number;
    maxDetected?: number;
    targetSize?: number;
  } = {}
): ScrfdFaceProposal[] {
  const scoreThreshold = options.scoreThreshold ?? 0.5;
  const iouThreshold = options.iouThreshold ?? 0.4;
  const maxDetected = options.maxDetected ?? 16;
  const targetSize = options.targetSize ?? SCRFD_INPUT_SIZE;
  const fmc = SCRFD_STRIDES.length;

  if (outputNames.length < fmc * 3) {
    return [];
  }

  const proposals: ScrfdFaceProposal[] = [];

  for (let sIdx = 0; sIdx < fmc; sIdx++) {
    const stride = SCRFD_STRIDES[sIdx];
    const gridW = Math.floor(targetSize / stride);
    const scores = outputs[outputNames[sIdx]]?.data;
    const bboxes = outputs[outputNames[sIdx + fmc]]?.data;
    const kps = outputs[outputNames[sIdx + fmc * 2]]?.data;
    if (!scores || !bboxes || !kps) continue;

    for (let a = 0; a < scores.length; a++) {
      const score = scores[a];
      if (score < scoreThreshold) continue;

      const cellIdx = Math.floor(a / 2);
      const cx = (cellIdx % gridW) * stride;
      const cy = Math.floor(cellIdx / gridW) * stride;

      const bOff = a * 4;
      const x1 = Math.max(0, (cx - bboxes[bOff] * stride) / detScale);
      const y1 = Math.max(0, (cy - bboxes[bOff + 1] * stride) / detScale);
      const x2 = Math.min(srcWidth, (cx + bboxes[bOff + 2] * stride) / detScale);
      const y2 = Math.min(srcHeight, (cy + bboxes[bOff + 3] * stride) / detScale);

      if (x2 <= x1 || y2 <= y1) continue;

      const kOff = a * 10;
      const landmarks: Array<[number, number]> = [];
      for (let j = 0; j < 5; j++) {
        landmarks.push([
          (cx + kps[kOff + j * 2] * stride) / detScale,
          (cy + kps[kOff + j * 2 + 1] * stride) / detScale,
        ]);
      }

      proposals.push({ x1, y1, x2, y2, score, landmarks });
    }
  }

  return nmsProposals(proposals, iouThreshold).slice(0, maxDetected);
}

export interface SimilarityTransform2D {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

/**
 * Fits a 4-DOF similarity transform (scale + rotation + translation):
 *   x' = a * x - b * y + tx
 *   y' = b * x + a * y + ty
 */
export function estimateSimilarityTransform(
  srcPts: ReadonlyArray<readonly [number, number]>,
  dstPts: ReadonlyArray<readonly [number, number]>
): SimilarityTransform2D {
  const n = Math.min(srcPts.length, dstPts.length);
  if (n === 0) return { a: 1, b: 0, tx: 0, ty: 0 };

  let mx = 0;
  let my = 0;
  let ux = 0;
  let uy = 0;
  for (let i = 0; i < n; i++) {
    mx += srcPts[i][0];
    my += srcPts[i][1];
    ux += dstPts[i][0];
    uy += dstPts[i][1];
  }
  mx /= n;
  my /= n;
  ux /= n;
  uy /= n;

  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (let i = 0; i < n; i++) {
    const sx = srcPts[i][0] - mx;
    const sy = srcPts[i][1] - my;
    const dx = dstPts[i][0] - ux;
    const dy = dstPts[i][1] - uy;
    denom += sx * sx + sy * sy;
    numA += sx * dx + sy * dy;
    numB += sx * dy - sy * dx;
  }

  if (denom === 0) return { a: 1, b: 0, tx: ux - mx, ty: uy - my };
  const a = numA / denom;
  const b = numB / denom;
  const tx = ux - (a * mx - b * my);
  const ty = uy - (b * mx + a * my);
  return { a, b, tx, ty };
}

/**
 * Warps and normalizes an aligned 112x112 RGB CHW Float32 tensor for ArcFace (w600k_mbf.onnx).
 */
export function alignFaceForArcface(
  rgba: Uint8Array | Buffer,
  srcWidth: number,
  srcHeight: number,
  landmarks: ReadonlyArray<readonly [number, number]>,
  outSize = ARCFACE_INPUT_SIZE
): Float32Array {
  const { a, b, tx, ty } = estimateSimilarityTransform(
    landmarks,
    ARCFACE_DST_LANDMARKS
  );
  const det = a * a + b * b;
  const invA = det === 0 ? 1 : a / det;
  const invB = det === 0 ? 0 : b / det;

  const planeSize = outSize * outSize;
  const out = new Float32Array(3 * planeSize);

  for (let dy = 0; dy < outSize; dy++) {
    const tyd = dy - ty;
    const rowOff = dy * outSize;
    for (let dx = 0; dx < outSize; dx++) {
      const txd = dx - tx;
      const sx = invA * txd + invB * tyd;
      const sy = -invB * txd + invA * tyd;

      let r = 0;
      let g = 0;
      let bl = 0;
      if (sx >= 0 && sx <= srcWidth - 1 && sy >= 0 && sy <= srcHeight - 1) {
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = Math.min(srcWidth - 1, x0 + 1);
        const y1 = Math.min(srcHeight - 1, y0 + 1);
        const wx = sx - x0;
        const wy = sy - y0;
        const wx0 = 1 - wx;
        const wy0 = 1 - wy;

        const i00 = (y0 * srcWidth + x0) * 4;
        const i01 = (y0 * srcWidth + x1) * 4;
        const i10 = (y1 * srcWidth + x0) * 4;
        const i11 = (y1 * srcWidth + x1) * 4;

        const w00 = wy0 * wx0;
        const w01 = wy0 * wx;
        const w10 = wy * wx0;
        const w11 = wy * wx;

        r = rgba[i00] * w00 + rgba[i01] * w01 + rgba[i10] * w10 + rgba[i11] * w11;
        g =
          rgba[i00 + 1] * w00 +
          rgba[i01 + 1] * w01 +
          rgba[i10 + 1] * w10 +
          rgba[i11 + 1] * w11;
        bl =
          rgba[i00 + 2] * w00 +
          rgba[i01 + 2] * w01 +
          rgba[i10 + 2] * w10 +
          rgba[i11 + 2] * w11;
      }

      const idx = rowOff + dx;
      out[idx] = (r - 127.5) / 127.5;
      out[planeSize + idx] = (g - 127.5) / 127.5;
      out[2 * planeSize + idx] = (bl - 127.5) / 127.5;
    }
  }

  return out;
}
