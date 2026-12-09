import fs from 'node:fs';
import path from 'node:path';

export type CachedTileStyle = 'osm' | 'google-roadmap' | 'google-hybrid';

export interface MapTileServiceOptions {
  fetchFn?: typeof fetch;
  userAgent?: string;
}

const TILE_UPSTREAM_TEMPLATE: Record<CachedTileStyle, string> = {
  osm: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  'google-roadmap':
    'https://mt1.google.com/vt/lyrs=m&hl=en&gl=IN&x={x}&y={y}&z={z}',
  'google-hybrid':
    'https://mt1.google.com/vt/lyrs=y&hl=en&gl=IN&x={x}&y={y}&z={z}',
};

function isSupportedTileStyle(style: string): style is CachedTileStyle {
  return (
    style === 'osm' ||
    style === 'google-roadmap' ||
    style === 'google-hybrid'
  );
}

/**
 * Serves raster map tiles from a persistent disk cache and optionally fetches
 * uncached OpenStreetMap tiles (free, no API key required) using a compliant
 * desktop User-Agent when internet access is available.
 */
export class MapTileService {
  private readonly fetchFn: typeof fetch;
  private readonly userAgent: string;
  private readonly inFlight = new Map<string, Promise<Buffer | null>>();

  constructor(
    private readonly cacheDir: string,
    options: MapTileServiceOptions = {}
  ) {
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.userAgent =
      options.userAgent ?? 'FastLocalGallery/1.0 (local desktop photo library)';
  }

  private getTilePath(style: CachedTileStyle, z: number, x: number, y: number): string {
    return path.join(this.cacheDir, style, String(z), String(x), `${y}.png`);
  }

  async getTile(
    style: string,
    z: number,
    x: number,
    y: number
  ): Promise<Buffer | null> {
    if (!isSupportedTileStyle(style)) return null;
    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 0 ||
      z > 19 ||
      x < 0 ||
      y < 0
    ) {
      return null;
    }
    const maxIndex = 1 << z;
    if (x >= maxIndex || y >= maxIndex) return null;

    const tilePath = this.getTilePath(style, z, x, y);
    try {
      const cached = await fs.promises.readFile(tilePath);
      if (cached.length > 0) return cached;
    } catch {
      // Cache miss — fall through to optional fetch
    }

    const key = `${style}/${z}/${x}/${y}`;
    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const promise = this.fetchAndCacheTile(style, z, x, y, tilePath).finally(() => {
      this.inFlight.delete(key);
    });
    this.inFlight.set(key, promise);
    return promise;
  }

  private async fetchAndCacheTile(
    style: CachedTileStyle,
    z: number,
    x: number,
    y: number,
    tilePath: string
  ): Promise<Buffer | null> {
    const url = TILE_UPSTREAM_TEMPLATE[style]
      .replace('{z}', String(z))
      .replace('{x}', String(x))
      .replace('{y}', String(y));

    try {
      const response = await this.fetchFn(url, {
        headers: {
          Accept: 'image/png,image/*;q=0.8',
          'User-Agent': this.userAgent,
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return null;
      const contentType = response.headers.get('content-type') ?? '';
      if (!contentType.startsWith('image/')) return null;

      const arrayBuf = await response.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (buf.length === 0) return null;

      await fs.promises.mkdir(path.dirname(tilePath), { recursive: true });
      const tmpPath = `${tilePath}.tmp-${process.pid}`;
      await fs.promises.writeFile(tmpPath, buf);
      await fs.promises.rename(tmpPath, tilePath);
      return buf;
    } catch {
      // Offline or blocked — return null cleanly so offline vector base map remains visible
      return null;
    }
  }
}
