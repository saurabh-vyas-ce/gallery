import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import QRCode from 'qrcode';
import type {
  LanClientSummary,
  LanIncomingOffer,
  LanPeerDevice,
  LanReceiveProgress,
  LanShareOptions,
  LanShareScope,
  LanShareSessionInfo,
  MediaItem,
} from '../../src/shared/types.ts';
import type { IDatabaseAdapter } from './database.ts';
import type { LanDiscoveryService } from './lanDiscoveryService.ts';
import {
  createSignedSessionToken,
  createZipStoreStream,
  generateSimplePairingCode,
  makeUniqueDestPath,
  parseCookies,
  parseJoinTarget,
  pickBestLanIpv4Addresses,
  sanitizeUploadFilename,
  timingSafeEqualCode,
  verifySignedSessionToken,
} from './lanShareUtils.ts';
import { renderJoinHtml, renderWebGalleryHtml } from './lanWebApp.ts';
import type { ThumbnailService } from './thumbnailService.ts';

const COOKIE_NAME = 'gallery_lan_session';
const MAX_AUTH_FAILURES = 5;
const AUTH_LOCKOUT_MS = 60_000;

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
  return MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

interface AuthAttemptState {
  failures: number;
  lockedUntil: number;
}

interface RemoteSharedItem {
  id: number;
  fileName: string;
  mediaType: 'image' | 'video';
  sizeBytes: number;
}

export interface LanShareServiceOptions {
  bindHost?: string;
  port?: number;
}

/**
 * Manages two-way Local Network (LAN) sharing via embedded HTTP server,
 * QR code + 6-digit pairing authentication, streaming file/ZIP downloads,
 * phone/browser uploads, and peer-to-peer Gallery desktop transfers.
 */
export class LanShareService extends EventEmitter {
  private server: http.Server | null = null;
  private active = false;
  private sessionId = '';
  private sessionSecret = '';
  private code = '';
  private title = '';
  private scope: LanShareScope = 'selection';
  private allowUpload = true;
  private uploadDir: string;
  private defaultReceiveDir: string;
  private receivedUploadsCount = 0;
  private availableHosts: string[] = [];
  private selectedHost = '127.0.0.1';
  private port = 0;
  private qrDataUrl = '';
  private startedAt = 0;

  private sharedItems: MediaItem[] = [];
  private sharedById = new Map<number, MediaItem>();
  private clients = new Map<string, LanClientSummary>();
  private authAttempts = new Map<string, AuthAttemptState>();
  private pendingOffers = new Map<string, LanIncomingOffer>();

  private receiveProgress: LanReceiveProgress;

  private readonly bindHost: string;
  private readonly preferredPort: number;

  constructor(
    private readonly db: IDatabaseAdapter,
    private readonly thumbnails: ThumbnailService,
    defaultReceiveDir: string,
    private readonly discovery?: LanDiscoveryService,
    options: LanShareServiceOptions = {}
  ) {
    super();
    this.defaultReceiveDir = defaultReceiveDir;
    this.uploadDir = path.join(defaultReceiveDir, 'Web Uploads');
    this.bindHost = options.bindHost ?? '0.0.0.0';
    this.preferredPort = options.port ?? 0;
    this.receiveProgress = {
      status: 'idle',
      totalFiles: 0,
      completedFiles: 0,
      totalBytes: 0,
      downloadedBytes: 0,
      currentFile: '',
      destDir: defaultReceiveDir,
    };

    if (this.discovery) {
      this.discovery.on('peers-updated', (peers: LanPeerDevice[]) => {
        this.emit('peers-updated', peers);
      });
      this.discovery.on('incoming-offer', (offer: LanIncomingOffer) => {
        this.pendingOffers.set(offer.offerId, offer);
        this.emit('incoming-offer', offer);
      });
    }
  }

  getReceiveSettings(): { defaultDestDir: string } {
    return { defaultDestDir: this.defaultReceiveDir };
  }

  setReceiveFolder(dir: string): { defaultDestDir: string } {
    const trimmed = dir.trim();
    if (!trimmed) {
      throw new Error('Destination folder cannot be empty.');
    }
    this.defaultReceiveDir = trimmed;
    if (!this.active) {
      this.uploadDir = path.join(trimmed, 'Web Uploads');
    }
    this.receiveProgress = { ...this.receiveProgress, destDir: trimmed };
    this.emit('receive-progress', { ...this.receiveProgress });
    return { defaultDestDir: this.defaultReceiveDir };
  }

  getReceiveProgress(): LanReceiveProgress {
    return { ...this.receiveProgress };
  }

  getPeers(): LanPeerDevice[] {
    return this.discovery?.getPeers() ?? [];
  }

  getSessionInfo(): LanShareSessionInfo {
    const baseUrl = this.active ? `http://${this.selectedHost}:${this.port}` : '';
    const joinUrl = this.active ? `${baseUrl}/join?c=${this.code}` : '';
    return {
      active: this.active,
      sessionId: this.sessionId,
      title: this.title,
      code: this.code,
      url: baseUrl,
      joinUrl,
      qrDataUrl: this.qrDataUrl,
      availableHosts: [...this.availableHosts],
      selectedHost: this.selectedHost,
      port: this.port,
      scope: this.scope,
      itemCount: this.sharedItems.length,
      allowUpload: this.allowUpload,
      uploadDir: this.uploadDir,
      receivedUploadsCount: this.receivedUploadsCount,
      connectedClients: Array.from(this.clients.values()),
      startedAt: this.startedAt,
    };
  }

  async startShare(options: LanShareOptions): Promise<LanShareSessionInfo> {
    const items = await this.resolveSharedItems(options);
    if (items.length === 0 && options.allowUpload === false) {
      throw new Error('No media items match this share selection.');
    }

    await this.ensureServerListening();

    this.availableHosts =
      this.bindHost !== '0.0.0.0' && this.bindHost !== '::'
        ? [this.bindHost]
        : pickBestLanIpv4Addresses();
    this.selectedHost =
      options.preferredHost && this.availableHosts.includes(options.preferredHost)
        ? options.preferredHost
        : this.availableHosts[0] ?? '127.0.0.1';

    this.active = true;
    this.sessionId = crypto.randomUUID();
    this.sessionSecret = crypto.randomBytes(32).toString('hex');
    this.code = generateSimplePairingCode();
    this.scope = options.scope;
    this.title = options.title?.trim() || this.buildDefaultTitle(options.scope, items.length);
    this.allowUpload = options.allowUpload !== false;
    this.uploadDir =
      options.uploadDir?.trim() || path.join(this.defaultReceiveDir, 'Web Uploads');
    this.receivedUploadsCount = 0;
    this.startedAt = Date.now();
    this.sharedItems = items;
    this.sharedById = new Map(items.map((it) => [it.id, it]));
    this.clients.clear();
    this.authAttempts.clear();

    await this.refreshQrCode();
    this.discovery?.updatePresenceState({
      sharePort: this.port,
      activeShareCount: items.length,
      shareTitle: this.title,
    });

    const info = this.getSessionInfo();
    this.emit('session-updated', info);
    return info;
  }

  async stopShare(): Promise<LanShareSessionInfo> {
    this.active = false;
    this.sessionId = '';
    this.sessionSecret = '';
    this.code = '';
    this.qrDataUrl = '';
    this.sharedItems = [];
    this.sharedById.clear();
    this.clients.clear();
    this.authAttempts.clear();

    this.discovery?.updatePresenceState({
      sharePort: 0,
      activeShareCount: 0,
      shareTitle: undefined,
    });

    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.port = 0;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    const info = this.getSessionInfo();
    this.emit('session-updated', info);
    return info;
  }

  async regenerateCode(): Promise<LanShareSessionInfo> {
    if (!this.active) return this.getSessionInfo();
    this.code = generateSimplePairingCode();
    this.sessionId = crypto.randomUUID();
    this.sessionSecret = crypto.randomBytes(32).toString('hex');
    this.clients.clear();
    this.authAttempts.clear();
    await this.refreshQrCode();
    const info = this.getSessionInfo();
    this.emit('session-updated', info);
    return info;
  }

  async setHost(host: string): Promise<LanShareSessionInfo> {
    if (!this.active) return this.getSessionInfo();
    if (!this.availableHosts.includes(host)) {
      this.availableHosts.push(host);
    }
    this.selectedHost = host;
    await this.refreshQrCode();
    const info = this.getSessionInfo();
    this.emit('session-updated', info);
    return info;
  }

  setUploadConfig(config: {
    allowUpload?: boolean;
    uploadDir?: string;
  }): LanShareSessionInfo {
    if (typeof config.allowUpload === 'boolean') {
      this.allowUpload = config.allowUpload;
    }
    if (config.uploadDir?.trim()) {
      this.uploadDir = config.uploadDir.trim();
    }
    const info = this.getSessionInfo();
    this.emit('session-updated', info);
    return info;
  }

  sendOfferToPeer(peerInstanceId: string): void {
    if (!this.active || !this.discovery) {
      throw new Error('Start a share session first before sending to a device.');
    }
    const ok = this.discovery.sendOfferToPeer(peerInstanceId, {
      offerId: crypto.randomUUID(),
      fromHost: this.selectedHost,
      sharePort: this.port,
      code: this.code,
      itemCount: this.sharedItems.length,
      title: this.title,
    });
    if (!ok) {
      throw new Error('Selected device is no longer available on the network.');
    }
  }

  async respondToOffer(
    offerId: string,
    accept: boolean,
    destDirOverride?: string
  ): Promise<void> {
    const offer = this.pendingOffers.get(offerId);
    this.pendingOffers.delete(offerId);
    if (!accept || !offer) return;

    const targetDir =
      destDirOverride?.trim() ||
      path.join(this.defaultReceiveDir, sanitizeUploadFilename(offer.fromDeviceName));
    await this.joinByCode(
      `http://${offer.fromHost}:${offer.sharePort}`,
      offer.code,
      targetDir
    );
  }

  async joinByCode(
    hostOrUrl: string,
    codeInput: string,
    destDirOverride?: string
  ): Promise<LanReceiveProgress> {
    const { baseUrl, embeddedCode } = parseJoinTarget(hostOrUrl);
    const cleanCode = (codeInput || embeddedCode || '').replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      throw new Error('Enter a valid 6-digit pairing code.');
    }

    const authRes = await fetch(`${baseUrl}/api/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: cleanCode }),
    });
    if (!authRes.ok) {
      const errBody = (await authRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `Pairing failed (${authRes.status})`);
    }

    const setCookieHeader = authRes.headers.get('set-cookie') ?? '';
    const cookiePair = setCookieHeader.split(';')[0]?.trim();
    if (!cookiePair) {
      throw new Error('Host did not issue a session cookie.');
    }

    const itemsRes = await fetch(`${baseUrl}/api/items?offset=0&limit=50000`, {
      headers: { Cookie: cookiePair },
    });
    if (!itemsRes.ok) {
      throw new Error(`Failed to fetch shared items list (${itemsRes.status})`);
    }

    const payload = (await itemsRes.json()) as {
      items?: RemoteSharedItem[];
      title?: string;
    };
    const items = payload.items ?? [];
    const targetDir =
      destDirOverride?.trim() ||
      path.join(
        this.defaultReceiveDir,
        sanitizeUploadFilename(payload.title || new URL(baseUrl).hostname)
      );

    fs.mkdirSync(targetDir, { recursive: true });
    const totalBytes = items.reduce((sum, it) => sum + (it.sizeBytes || 0), 0);

    this.receiveProgress = {
      status: 'downloading',
      totalFiles: items.length,
      completedFiles: 0,
      totalBytes,
      downloadedBytes: 0,
      currentFile: '',
      destDir: targetDir,
    };
    this.emit('receive-progress', { ...this.receiveProgress });

    try {
      for (const item of items) {
        this.receiveProgress.currentFile = item.fileName;
        this.emit('receive-progress', { ...this.receiveProgress });

        const mediaRes = await fetch(`${baseUrl}/api/media/${item.id}?download=1`, {
          headers: { Cookie: cookiePair },
        });
        if (!mediaRes.ok || !mediaRes.body) {
          throw new Error(`Failed downloading "${item.fileName}" (${mediaRes.status})`);
        }

        const destPath = makeUniqueDestPath(targetDir, item.fileName);
        const writer = fs.createWriteStream(destPath);
        let receivedBytes = 0;

        const reader = mediaRes.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          receivedBytes += buf.length;
          this.receiveProgress.downloadedBytes += buf.length;
          if (!writer.write(buf)) {
            await new Promise<void>((resolve) => writer.once('drain', resolve));
          }
        }
        await new Promise<void>((resolve, reject) => {
          writer.on('error', reject);
          writer.end(() => resolve());
        });

        // If sender reported 0 size, count actual bytes
        if (!item.sizeBytes && receivedBytes > 0) {
          this.receiveProgress.totalBytes += receivedBytes;
        }
        this.receiveProgress.completedFiles += 1;
        this.emit('receive-progress', { ...this.receiveProgress });
      }

      this.receiveProgress.status = 'completed';
      this.receiveProgress.currentFile = '';
      this.emit('receive-progress', { ...this.receiveProgress });
      this.emit('media-received', { count: items.length, destDir: targetDir });
      return this.getReceiveProgress();
    } catch (error) {
      this.receiveProgress.status = 'error';
      this.receiveProgress.error =
        error instanceof Error ? error.message : String(error);
      this.emit('receive-progress', { ...this.receiveProgress });
      throw error;
    }
  }

  private async ensureServerListening(): Promise<void> {
    if (this.server && this.port > 0) return;

    const srv = http.createServer((req, res) => {
      void this.handleHttpRequest(req, res).catch(() => {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
        }
        if (!res.writableEnded) {
          res.end(JSON.stringify({ error: 'Internal share server error' }));
        }
      });
    });

    await new Promise<void>((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(this.preferredPort, this.bindHost, () => {
        srv.removeListener('error', reject);
        resolve();
      });
    });

    const addr = srv.address();
    if (!addr || typeof addr === 'string') {
      srv.close();
      throw new Error('Failed to resolve bound LAN HTTP port.');
    }
    this.server = srv;
    this.port = addr.port;
  }

  private async refreshQrCode(): Promise<void> {
    if (!this.active) {
      this.qrDataUrl = '';
      return;
    }
    const joinUrl = `http://${this.selectedHost}:${this.port}/join?c=${this.code}`;
    this.qrDataUrl = await QRCode.toDataURL(joinUrl, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#09090b',
        light: '#ffffff',
      },
    });
  }

  private async resolveSharedItems(options: LanShareOptions): Promise<MediaItem[]> {
    if (options.scope === 'selection') {
      const uniqueIds = Array.from(new Set(options.mediaIds ?? [])).filter(
        (id) => Number.isInteger(id) && id > 0
      );
      const found: MediaItem[] = [];
      for (const id of uniqueIds) {
        const item = await this.db.getMediaById(id);
        if (item) found.push(item);
      }
      return found;
    }

    if (options.scope === 'folder') {
      const res = await this.db.queryMedia({
        driveId: options.driveId ?? 'all',
        folderPath: options.folderPath,
        folderRecursive: true,
        sortBy: 'takenAt',
        sortDir: 'desc',
        limit: 50000,
        offset: 0,
      });
      return res.items;
    }

    if (options.scope === 'person') {
      const res = await this.db.queryMedia({
        driveId: 'all',
        personId: options.personId,
        sortBy: 'takenAt',
        sortDir: 'desc',
        limit: 50000,
        offset: 0,
      });
      return res.items;
    }

    // 'library' scope
    const res = await this.db.queryMedia({
      driveId: options.driveId ?? 'all',
      sortBy: 'takenAt',
      sortDir: 'desc',
      limit: 50000,
      offset: 0,
    });
    return res.items;
  }

  private buildDefaultTitle(scope: LanShareScope, count: number): string {
    if (scope === 'selection') return `${count} Selected Item${count === 1 ? '' : 's'}`;
    if (scope === 'folder') return 'Shared Folder';
    if (scope === 'person') return 'Person Album';
    return 'Full Library';
  }

  private getClientIp(req: IncomingMessage): string {
    return req.socket.remoteAddress || 'unknown';
  }

  private authenticateRequest(req: IncomingMessage): { clientId: string } | null {
    if (!this.active || !this.sessionSecret) return null;
    const cookies = parseCookies(req.headers.cookie);
    const verified = verifySignedSessionToken(
      this.sessionSecret,
      this.sessionId,
      cookies[COOKIE_NAME]
    );
    if (!verified) return null;
    return { clientId: verified.clientId };
  }

  private issueAuthSession(req: IncomingMessage, res: ServerResponse): void {
    const clientId = crypto.randomUUID();
    const token = createSignedSessionToken(
      this.sessionSecret,
      this.sessionId,
      clientId
    );
    const ip = this.getClientIp(req).replace(/^::ffff:/, '');
    const ua = String(req.headers['user-agent'] || 'Device').slice(0, 80);

    this.clients.set(clientId, {
      id: clientId,
      ip,
      userAgent: ua,
      connectedAt: Date.now(),
    });
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax`
    );
    this.emit('session-updated', this.getSessionInfo());
  }

  private checkRateLimit(ip: string): { allowed: boolean; retryAfterSec?: number } {
    const entry = this.authAttempts.get(ip);
    const now = Date.now();
    if (!entry) return { allowed: true };
    if (entry.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000),
      };
    }
    return { allowed: true };
  }

  private recordAuthFailure(ip: string): void {
    const entry = this.authAttempts.get(ip) ?? { failures: 0, lockedUntil: 0 };
    entry.failures += 1;
    if (entry.failures >= MAX_AUTH_FAILURES) {
      entry.lockedUntil = Date.now() + AUTH_LOCKOUT_MS;
      entry.failures = 0;
    }
    this.authAttempts.set(ip, entry);
  }

  private async handleHttpRequest(
    req: IncomingMessage,
    res: ServerResponse
  ): Promise<void> {
    if (!this.active) {
      res.writeHead(410, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Share session has ended.');
      return;
    }

    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = reqUrl.pathname;
    const method = (req.method || 'GET').toUpperCase();
    const ip = this.getClientIp(req);

    // 1. Landing / Code entry
    if (method === 'GET' && pathname === '/') {
      if (this.authenticateRequest(req)) {
        res.writeHead(302, { Location: '/gallery' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderJoinHtml({
          title: this.title,
          deviceName: os.hostname() || 'Gallery PC',
        })
      );
      return;
    }

    // 2. QR One-Tap Auto-Join (`/join?c=XXXXXX`)
    if (method === 'GET' && pathname === '/join') {
      const rate = this.checkRateLimit(ip);
      if (!rate.allowed) {
        res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderJoinHtml({
            title: this.title,
            deviceName: os.hostname() || 'Gallery PC',
            errorMessage: `Too many failed attempts. Retry in ${rate.retryAfterSec}s.`,
          })
        );
        return;
      }
      const supplied = reqUrl.searchParams.get('c') ?? '';
      if (!timingSafeEqualCode(this.code, supplied)) {
        this.recordAuthFailure(ip);
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderJoinHtml({
            title: this.title,
            deviceName: os.hostname() || 'Gallery PC',
            errorMessage: 'This QR code is expired or invalid. Enter the current 6-digit code.',
          })
        );
        return;
      }

      this.authAttempts.delete(ip);
      this.issueAuthSession(req, res);
      res.writeHead(302, { Location: '/gallery' });
      res.end();
      return;
    }

    // 3. JSON Code Authentication (`POST /api/auth`)
    if (method === 'POST' && pathname === '/api/auth') {
      const rate = this.checkRateLimit(ip);
      if (!rate.allowed) {
        res.writeHead(429, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: `Too many wrong attempts. Try again in ${rate.retryAfterSec}s.`,
          })
        );
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buf.length;
        if (total > 8192) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Payload too large' }));
          return;
        }
        chunks.push(buf);
      }

      let supplied = '';
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          code?: unknown;
        };
        supplied = typeof body.code === 'string' ? body.code : '';
      } catch {
        // invalid json handled below
      }

      if (!timingSafeEqualCode(this.code, supplied)) {
        this.recordAuthFailure(ip);
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid 6-digit code.' }));
        return;
      }

      this.authAttempts.delete(ip);
      this.issueAuthSession(req, res);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // All remaining routes require an authenticated session
    if (!this.authenticateRequest(req)) {
      if (pathname === '/gallery') {
        res.writeHead(302, { Location: '/' });
        res.end();
        return;
      }
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Authentication required' }));
      return;
    }

    if (method === 'GET' && pathname === '/gallery') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderWebGalleryHtml({
          title: this.title,
          deviceName: os.hostname() || 'Gallery PC',
          itemCount: this.sharedItems.length,
          allowUpload: this.allowUpload,
        })
      );
      return;
    }

    if (method === 'GET' && pathname === '/api/items') {
      const offset = Math.max(0, Number(reqUrl.searchParams.get('offset') ?? 0) || 0);
      const limit = Math.min(
        50000,
        Math.max(1, Number(reqUrl.searchParams.get('limit') ?? 80) || 80)
      );
      const page = this.sharedItems.slice(offset, offset + limit).map((it) => ({
        id: it.id,
        fileName: it.fileName,
        mediaType: it.mediaType,
        sizeBytes: it.sizeBytes,
        width: it.width,
        height: it.height,
        takenAt: it.takenAt,
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          title: this.title,
          totalCount: this.sharedItems.length,
          allowUpload: this.allowUpload,
          items: page,
        })
      );
      return;
    }

    if (method === 'GET' && pathname.startsWith('/api/thumb/')) {
      const id = Number(pathname.slice('/api/thumb/'.length));
      const item = this.sharedById.get(id);
      if (!item) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const thumbPath = await this.thumbnails.getOrCreateThumbnail(item);
      if (!thumbPath || !fs.existsSync(thumbPath)) {
        res.writeHead(404);
        res.end('Thumbnail unavailable');
        return;
      }
      const stat = await fs.promises.stat(thumbPath);
      res.writeHead(200, {
        'Content-Type': getMimeType(thumbPath),
        'Content-Length': String(stat.size),
        'Cache-Control': 'private, max-age=3600',
      });
      fs.createReadStream(thumbPath).pipe(res);
      return;
    }

    if (method === 'GET' && pathname.startsWith('/api/media/')) {
      const id = Number(pathname.slice('/api/media/'.length));
      const item = this.sharedById.get(id);
      if (!item || !fs.existsSync(item.filePath)) {
        res.writeHead(404);
        res.end('File unavailable');
        return;
      }
      const stat = await fs.promises.stat(item.filePath);
      const contentType = getMimeType(item.filePath);
      const isDownload = reqUrl.searchParams.get('download') === '1';
      const baseHeaders: Record<string, string> = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
      };
      if (isDownload) {
        const safe = sanitizeUploadFilename(item.fileName);
        baseHeaders['Content-Disposition'] = `attachment; filename="${safe}"`;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const end = match[2]
            ? Math.min(Number(match[2]), stat.size - 1)
            : stat.size - 1;
          if (start >= stat.size || start > end) {
            res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
            res.end();
            return;
          }
          const chunkSize = end - start + 1;
          res.writeHead(206, {
            ...baseHeaders,
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Content-Length': String(chunkSize),
          });
          fs.createReadStream(item.filePath, { start, end }).pipe(res);
          return;
        }
      }

      res.writeHead(200, {
        ...baseHeaders,
        'Content-Length': String(stat.size),
      });
      fs.createReadStream(item.filePath).pipe(res);
      return;
    }

    if (method === 'GET' && pathname === '/api/download-zip') {
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="gallery-share-${this.code}.zip"`,
      });
      const zipStream = createZipStoreStream(
        this.sharedItems.map((it) => ({
          name: it.fileName,
          filePath: it.filePath,
          mtimeMs: it.modifiedAt,
        }))
      );
      zipStream.pipe(res);
      return;
    }

    if (method === 'POST' && pathname === '/api/upload') {
      if (!this.allowUpload) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Uploads are disabled for this session.' }));
        return;
      }
      const rawName =
        reqUrl.searchParams.get('filename') ||
        String(req.headers['x-file-name'] || '') ||
        `upload_${Date.now()}.bin`;
      fs.mkdirSync(this.uploadDir, { recursive: true });
      const destPath = makeUniqueDestPath(this.uploadDir, rawName);
      const tmpPath = `${destPath}.part`;

      try {
        await pipeline(req, fs.createWriteStream(tmpPath));
        await fs.promises.rename(tmpPath, destPath);
        this.receivedUploadsCount += 1;
        this.emit('session-updated', this.getSessionInfo());
        this.emit('media-uploaded', { count: 1, uploadDir: this.uploadDir });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, savedAs: path.basename(destPath) }));
      } catch {
        await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
        }
        if (!res.writableEnded) {
          res.end(JSON.stringify({ error: 'Upload interrupted' }));
        }
      }
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  }
}
