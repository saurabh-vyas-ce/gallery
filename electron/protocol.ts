import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import type { IDatabaseAdapter } from './services/database.ts';
import type { MapTileService } from './services/mapTileService.ts';
import type { ThumbnailService } from './services/thumbnailService.ts';

const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function parseMediaIdFromUrl(urlStr: string): number | null {
  try {
    const parsed = new URL(urlStr);
    const rawId = parsed.pathname.replace(/^\/+/, '');
    const id = Number(rawId);
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

function serveFileWithRange(filePath: string, request: Request): Response {
  const stat = fs.statSync(filePath);
  const totalSize = stat.size;
  const contentType = getMimeType(filePath);
  const rangeHeader = request.headers.get('range');

  if (rangeHeader) {
    const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Math.min(Number(match[2]), totalSize - 1) : totalSize - 1;
      if (start >= totalSize || start > end) {
        return new Response(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalSize}` },
        });
      }
      const chunkSize = end - start + 1;
      const stream = fs.createReadStream(filePath, { start, end });
      return new Response(Readable.toWeb(stream) as ReadableStream, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(chunkSize),
          'Content-Type': contentType,
        },
      });
    }
  }

  const stream = fs.createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(totalSize),
      'Content-Type': contentType,
    },
  });
}

export function registerPrivilegedSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
    {
      scheme: 'thumb',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
    {
      scheme: 'face-crop',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
      },
    },
    {
      scheme: 'map-tile',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
      },
    },
  ]);
}

export function registerProtocolHandlers(
  db: IDatabaseAdapter,
  thumbnails: ThumbnailService,
  mapTiles?: MapTileService
): void {
  protocol.handle('media', async (request) => {
    const id = parseMediaIdFromUrl(request.url);
    if (!id) return new Response('Invalid media ID', { status: 400 });

    const item = await db.getMediaById(id);
    if (!item || !fs.existsSync(item.filePath)) {
      return new Response('Media file not found or drive disconnected', { status: 404 });
    }

    return serveFileWithRange(item.filePath, request);
  });

  protocol.handle('thumb', async (request) => {
    const id = parseMediaIdFromUrl(request.url);
    if (!id) return new Response('Invalid thumbnail ID', { status: 400 });

    const item = await db.getMediaById(id);
    if (!item) return new Response('Not found', { status: 404 });

    const thumbPath = await thumbnails.getOrCreateThumbnail(item);
    if (!thumbPath || !fs.existsSync(thumbPath)) {
      return new Response('Thumbnail unavailable', { status: 404 });
    }

    const ext = path.extname(thumbPath).toLowerCase();
    const contentType = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : getMimeType(thumbPath);
    const stat = await fs.promises.stat(thumbPath);
    const stream = fs.createReadStream(thumbPath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(stat.size),
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  protocol.handle('face-crop', async (request) => {
    const id = parseMediaIdFromUrl(request.url);
    if (!id) return new Response('Invalid detection ID', { status: 400 });

    const cropPath = await db.getFaceCropPath(id);
    if (!cropPath || !fs.existsSync(cropPath)) {
      return new Response('Face crop not found', { status: 404 });
    }

    const stat = await fs.promises.stat(cropPath);
    const stream = fs.createReadStream(cropPath);
    return new Response(Readable.toWeb(stream) as ReadableStream, {
      status: 200,
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(stat.size),
        'Cache-Control': 'public, max-age=86400',
      },
    });
  });

  protocol.handle('map-tile', async (request) => {
    if (!mapTiles) return new Response(null, { status: 404 });
    try {
      const parsed = new URL(request.url);
      const style = parsed.hostname;
      const segments = parsed.pathname
        .replace(/^\/+/, '')
        .replace(/\.png$/i, '')
        .split('/');
      if (segments.length !== 3) {
        return new Response(null, { status: 400 });
      }
      const z = Number(segments[0]);
      const x = Number(segments[1]);
      const y = Number(segments[2]);
      const buf = await mapTiles.getTile(style, z, x, y);
      if (!buf) {
        return new Response(null, { status: 404 });
      }
      const isJpeg = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': isJpeg ? 'image/jpeg' : 'image/png',
          'Content-Length': String(buf.length),
          'Cache-Control': 'public, max-age=604800',
        },
      });
    } catch {
      return new Response(null, { status: 400 });
    }
  });
}
