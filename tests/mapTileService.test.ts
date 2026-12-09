import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MapTileService } from '../electron/services/mapTileService.ts';

describe('MapTileService', () => {
  let cacheDir: string;

  beforeEach(() => {
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-tiles-'));
  });

  afterEach(() => {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });

  it('fetches OSM tile once without API key and serves subsequent reads from disk cache offline', async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const fetchMock = vi.fn(async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/png' }),
        arrayBuffer: async () => fakePng,
      } as unknown as Response;
    });

    const service = new MapTileService(cacheDir, { fetchFn: fetchMock });

    const first = await service.getTile('osm', 4, 8, 5);
    expect(first).not.toBeNull();
    expect(Buffer.compare(first!, fakePng)).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second request uses disk cache even if network fails
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    const second = await service.getTile('osm', 4, 8, 5);
    expect(second).not.toBeNull();
    expect(Buffer.compare(second!, fakePng)).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null gracefully when offline on uncached tile or invalid coordinates', async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error('ENETUNREACH');
    });
    const service = new MapTileService(cacheDir, { fetchFn: fetchMock });

    expect(await service.getTile('osm', 4, 1, 1)).toBeNull();
    expect(await service.getTile('osm', -1, 0, 0)).toBeNull();
    expect(await service.getTile('osm', 2, 99, 0)).toBeNull();
    expect(await service.getTile('unknown', 2, 1, 1)).toBeNull();
  });

  it('fetches Google Maps India edition (gl=IN) roadmap and hybrid tiles and caches them on disk', async () => {
    const fakeImg = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/png' }),
        arrayBuffer: async () => fakeImg,
      } as unknown as Response;
    });

    const service = new MapTileService(cacheDir, { fetchFn: fetchMock });

    const roadmap = await service.getTile('google-roadmap', 4, 11, 6);
    expect(roadmap).not.toBeNull();
    expect(requestedUrls[0]).toContain('gl=IN');
    expect(requestedUrls[0]).toContain('lyrs=m');

    const hybrid = await service.getTile('google-hybrid', 4, 11, 6);
    expect(hybrid).not.toBeNull();
    expect(requestedUrls[1]).toContain('gl=IN');
    expect(requestedUrls[1]).toContain('lyrs=y');
  });
});
