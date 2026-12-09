import { describe, expect, it } from 'vitest';
import {
  alignFaceForArcface,
  ARCFACE_DST_LANDMARKS,
  decodeScrfdOutputs,
  estimateSimilarityTransform,
  nmsProposals,
  preprocessForScrfd,
  SCRFD_INPUT_SIZE,
} from '../electron/services/onnxFaceUtils.ts';

describe('onnxFaceUtils (SCRFD + ArcFace geometry)', () => {
  it('letterboxes RGBA images to 640x640 RGB CHW tensor with normalized values', () => {
    const w = 320;
    const h = 160;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 255; // R
      rgba[i * 4 + 1] = 127; // G
      rgba[i * 4 + 2] = 0; // B
      rgba[i * 4 + 3] = 255;
    }

    const { tensorData, detScale } = preprocessForScrfd(rgba, w, h, SCRFD_INPUT_SIZE);
    expect(detScale).toBe(2);
    expect(tensorData.length).toBe(3 * 640 * 640);

    const plane = 640 * 640;
    // Top-left pixel (inside letterboxed region y < 320): R=255 -> ~0.996, B=0 -> ~-0.996
    expect(tensorData[0]).toBeCloseTo((255 - 127.5) / 128.0, 2);
    expect(tensorData[2 * plane]).toBeCloseTo((0 - 127.5) / 128.0, 2);
    // Bottom padded region (y = 500): padded with 0
    expect(tensorData[500 * 640]).toBeCloseTo(-127.5 / 128.0, 3);
  });

  it('decodes SCRFD stride proposals and applies IoU NMS', () => {
    const num8 = (640 / 8) * (640 / 8) * 2; // 12800
    const num16 = (640 / 16) * (640 / 16) * 2; // 3200
    const num32 = (640 / 32) * (640 / 32) * 2; // 800

    const s8 = new Float32Array(num8);
    const b8 = new Float32Array(num8 * 4);
    const k8 = new Float32Array(num8 * 10);

    // Put a high-score face at cell (x=10, y=10) anchor 0 -> idx = (10 * 80 + 10) * 2 = 1620
    const idx = (10 * 80 + 10) * 2;
    s8[idx] = 0.92; // cx = 80, cy = 80
    b8[idx * 4 + 0] = 4; // x1 = 80 - 32 = 48
    b8[idx * 4 + 1] = 4; // y1 = 48
    b8[idx * 4 + 2] = 4; // x2 = 112
    b8[idx * 4 + 3] = 4; // y2 = 112

    // Overlapping lower-score face on anchor 1 -> idx + 1
    s8[idx + 1] = 0.65;
    b8[(idx + 1) * 4 + 0] = 4;
    b8[(idx + 1) * 4 + 1] = 4;
    b8[(idx + 1) * 4 + 2] = 4;
    b8[(idx + 1) * 4 + 3] = 4;

    const outputs = {
      '443': { data: s8 },
      '468': { data: new Float32Array(num16) },
      '493': { data: new Float32Array(num32) },
      '446': { data: b8 },
      '471': { data: new Float32Array(num16 * 4) },
      '496': { data: new Float32Array(num32 * 4) },
      '449': { data: k8 },
      '474': { data: new Float32Array(num16 * 10) },
      '499': { data: new Float32Array(num32 * 10) },
    };

    const decoded = decodeScrfdOutputs(
      outputs,
      ['443', '468', '493', '446', '471', '496', '449', '474', '499'],
      1,
      640,
      640
    );

    expect(decoded).toHaveLength(1);
    expect(decoded[0].score).toBeCloseTo(0.92, 4);
    expect(decoded[0].x1).toBeCloseTo(48, 1);
    expect(decoded[0].x2).toBeCloseTo(112, 1);

    // NMS preserves non-overlapping boxes
    const kept = nmsProposals(
      [
        { x1: 0, y1: 0, x2: 50, y2: 50, score: 0.9, landmarks: [] },
        { x1: 200, y1: 200, x2: 260, y2: 260, score: 0.8, landmarks: [] },
      ],
      0.4
    );
    expect(kept).toHaveLength(2);
  });

  it('estimates exact 5-point similarity transform and warps aligned 112x112 tensor', () => {
    // Shift & scale ArcFace reference points by 2x + offset (40, 60)
    const srcPts = ARCFACE_DST_LANDMARKS.map(
      ([x, y]) => [x * 2 + 40, y * 2 + 60] as [number, number]
    );
    const xf = estimateSimilarityTransform(srcPts, ARCFACE_DST_LANDMARKS);
    expect(xf.a).toBeCloseTo(0.5, 4);
    expect(xf.b).toBeCloseTo(0, 4);
    expect(xf.tx).toBeCloseTo(-20, 3);
    expect(xf.ty).toBeCloseTo(-30, 3);

    const rgba = new Uint8Array(400 * 400 * 4).fill(200);
    const aligned = alignFaceForArcface(rgba, 400, 400, srcPts, 112);
    expect(aligned.length).toBe(3 * 112 * 112);
    expect(aligned[0]).toBeCloseTo((200 - 127.5) / 127.5, 2);
  });
});
