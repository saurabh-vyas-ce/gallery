import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OcrModelManager,
  type OcrModelSpec,
} from '../electron/services/ocrModelManager.ts';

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

function makeFakeGzipBytes(label: string): Buffer {
  // Valid gzip magic header (0x1f 0x8b) + payload for unit test
  return Buffer.concat([Buffer.from([0x1f, 0x8b, 0x08, 0x00]), Buffer.from(label)]);
}

describe('OcrModelManager', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-ocr-model-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('downloads gzip traineddata on demand, validates header, and supports deletion', async () => {
    const engBytes = makeFakeGzipBytes('eng-traineddata');
    const hinBytes = makeFakeGzipBytes('hin-traineddata');

    const specs: OcrModelSpec[] = [
      {
        lang: 'eng',
        fileName: 'eng.traineddata.gz',
        url: 'https://example.test/eng.traineddata.gz',
        expectedBytes: engBytes.length,
      },
      {
        lang: 'hin',
        fileName: 'hin.traineddata.gz',
        url: 'https://example.test/hin.traineddata.gz',
        expectedBytes: hinBytes.length,
      },
    ];

    const mgr = new OcrModelManager(
      tempDir,
      async (input) => {
        const u = String(input);
        return u.includes('eng') ? makeResponse(engBytes) : makeResponse(hinBytes);
      },
      specs
    );

    expect(mgr.getStatus().status).toBe('not_installed');
    expect(mgr.areModelsInstalled('eng+hin')).toBe(false);

    const statuses: string[] = [];
    mgr.onStatusChange((s) => statuses.push(s.status));

    const installed = await mgr.downloadModels();
    expect(installed.status).toBe('installed');
    expect(mgr.areModelsInstalled('eng+hin')).toBe(true);
    expect(mgr.areModelsInstalled('eng')).toBe(true);
    expect(statuses).toContain('downloading');
    expect(fs.readFileSync(path.join(tempDir, 'eng.traineddata.gz'))).toEqual(engBytes);

    const afterDelete = await mgr.deleteModels();
    expect(afterDelete.status).toBe('not_installed');
    expect(fs.existsSync(path.join(tempDir, 'eng.traineddata.gz'))).toBe(false);
  });

  it('rejects non-gzip responses and cleans up partial files', async () => {
    const specs: OcrModelSpec[] = [
      {
        lang: 'eng',
        fileName: 'eng.traineddata.gz',
        url: 'https://example.test/eng.traineddata.gz',
        expectedBytes: 32,
      },
    ];

    const mgr = new OcrModelManager(
      tempDir,
      async () => makeResponse(Buffer.from('<html>404 not gzip</html>')),
      specs
    );

    const res = await mgr.downloadModels();
    expect(res.status).toBe('error');
    expect(res.error).toContain('valid gzip');
    expect(fs.existsSync(path.join(tempDir, 'eng.traineddata.gz'))).toBe(false);
    expect(fs.existsSync(path.join(tempDir, 'eng.traineddata.gz.part'))).toBe(false);
  });
});
