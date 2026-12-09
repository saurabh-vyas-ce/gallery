import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FaceModelManager,
  type FaceModelSpec,
} from '../electron/services/faceModelManager.ts';

function makeResponse(bytes: Uint8Array): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, Math.ceil(bytes.length / 2)));
      controller.enqueue(bytes.slice(Math.ceil(bytes.length / 2)));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

describe('FaceModelManager', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-model-mgr-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('reports not_installed initially, downloads + verifies SHA-256 on demand, and deletes cleanly', async () => {
    const detBytes = Buffer.from('fake-det-onnx-model-bytes');
    const recBytes = Buffer.from('fake-rec-onnx-model-bytes');
    const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

    const specs: FaceModelSpec[] = [
      {
        fileName: 'det_500m.onnx',
        url: 'https://example.test/det_500m.onnx',
        expectedBytes: detBytes.length,
        sha256: sha(detBytes),
      },
      {
        fileName: 'w600k_mbf.onnx',
        url: 'https://example.test/w600k_mbf.onnx',
        expectedBytes: recBytes.length,
        sha256: sha(recBytes),
      },
    ];

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith('det_500m.onnx')) return makeResponse(detBytes);
      return makeResponse(recBytes);
    };

    const mgr = new FaceModelManager(tempDir, mockFetch, specs);
    expect(mgr.getStatus().status).toBe('not_installed');
    expect(mgr.areModelsInstalled()).toBe(false);

    const statuses: string[] = [];
    mgr.onStatusChange((s) => statuses.push(s.status));

    const result = await mgr.downloadModels();
    expect(result.status).toBe('installed');
    expect(mgr.areModelsInstalled()).toBe(true);
    expect(statuses).toContain('downloading');
    expect(statuses[statuses.length - 1]).toBe('installed');

    const { detModelPath, recModelPath } = mgr.getModelPaths();
    expect(fs.readFileSync(detModelPath)).toEqual(detBytes);
    expect(fs.readFileSync(recModelPath)).toEqual(recBytes);

    const afterDelete = await mgr.deleteModels();
    expect(afterDelete.status).toBe('not_installed');
    expect(fs.existsSync(detModelPath)).toBe(false);
  });

  it('rejects and cleans up .part files on SHA-256 checksum mismatch', async () => {
    const specs: FaceModelSpec[] = [
      {
        fileName: 'det_500m.onnx',
        url: 'https://example.test/det_500m.onnx',
        expectedBytes: 10,
        sha256: '0000000000000000000000000000000000000000000000000000000000000000',
      },
    ];

    const mgr = new FaceModelManager(
      tempDir,
      async () => makeResponse(Buffer.from('corrupted!')),
      specs
    );

    const res = await mgr.downloadModels();
    expect(res.status).toBe('error');
    expect(res.error).toContain('Checksum mismatch');
    expect(fs.existsSync(path.join(tempDir, 'det_500m.onnx'))).toBe(false);
    expect(fs.existsSync(path.join(tempDir, 'det_500m.onnx.part'))).toBe(false);
  });
});
