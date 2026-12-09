import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';

const VIRTUAL_ADAPTER_RE =
  /vethernet|wsl|virtualbox|vbox|vmware|docker|hyper-v|loopback|teredo|isatap|hamachi|zerotier|tailscale/i;

/**
 * Enumerates candidate LAN IPv4 addresses sorted so physical Wi-Fi / Ethernet
 * adapters appear before virtual interfaces and loopback/link-local addresses are excluded.
 */
export function pickBestLanIpv4Addresses(
  networkInterfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()
): string[] {
  const scored: Array<{ address: string; score: number }> = [];

  for (const [ifaceName, entries] of Object.entries(networkInterfaces)) {
    if (!entries) continue;
    const isVirtual = VIRTUAL_ADAPTER_RE.test(ifaceName);

    for (const info of entries) {
      const isV4 = info.family === 'IPv4' || (info.family as unknown) === 4;
      if (!isV4 || info.internal) continue;
      const addr = info.address;
      if (!addr || addr.startsWith('127.') || addr.startsWith('169.254.')) continue;

      let score = 0;
      if (!isVirtual) score += 100;
      if (addr.startsWith('192.168.')) score += 30;
      else if (addr.startsWith('10.')) score += 20;
      else if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) score += 10;

      if (/wi-?fi|wlan|ethernet|en0|eth0/i.test(ifaceName)) score += 15;

      scored.push({ address: addr, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.address.localeCompare(b.address));
  const unique: string[] = [];
  for (const item of scored) {
    if (!unique.includes(item.address)) {
      unique.push(item.address);
    }
  }
  return unique.length > 0 ? unique : ['127.0.0.1'];
}

export function generateSimplePairingCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function createSignedSessionToken(
  secret: string,
  sessionId: string,
  clientId: string
): string {
  const payload = `${sessionId}.${clientId}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifySignedSessionToken(
  secret: string,
  expectedSessionId: string,
  token: string | undefined | null
): { sessionId: string; clientId: string } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [sessionId, clientId, sig] = parts;
  if (!sessionId || !clientId || !sig || sessionId !== expectedSessionId) {
    return null;
  }
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${sessionId}.${clientId}`)
    .digest('hex');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
  return { sessionId, clientId };
}

export function timingSafeEqualCode(expected: string, actual: string): boolean {
  const cleanExpected = expected.replace(/\s+/g, '');
  const cleanActual = actual.replace(/\s+/g, '');
  const a = Buffer.from(cleanExpected, 'utf8');
  const b = Buffer.from(cleanActual, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function sanitizeUploadFilename(rawName: string): string {
  const base = path.basename(rawName || 'upload.bin').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  const trimmed = base.replace(/^\.+/, '').trim();
  return trimmed || `upload_${Date.now()}.bin`;
}

export function makeUniqueDestPath(destDir: string, filename: string): string {
  const safeName = sanitizeUploadFilename(filename);
  const ext = path.extname(safeName);
  const stem = ext ? safeName.slice(0, -ext.length) : safeName;
  let candidate = path.join(destDir, safeName);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(destDir, `${stem} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

export function parseJoinTarget(input: string): {
  baseUrl: string;
  embeddedCode?: string;
} {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Enter a host IP address or share URL.');
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  const parsed = new URL(withScheme);
  const embeddedCode =
    parsed.searchParams.get('c')?.replace(/\s+/g, '') ||
    parsed.searchParams.get('code')?.replace(/\s+/g, '') ||
    undefined;
  const baseUrl = `${parsed.protocol}//${parsed.host}`;
  return { baseUrl, embeddedCode };
}

// Precomputed IEEE 802.3 CRC32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function updateCrc32(crc: number, buf: Buffer): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipStreamEntry {
  name: string;
  filePath: string;
  mtimeMs?: number;
}

function toDosTimeDate(ms: number): { time: number; date: number } {
  const d = new Date(ms);
  const year = Math.max(1980, d.getFullYear()) - 1980;
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);
  const time = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const date = ((year & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { time, date };
}

/**
 * Streams a standard STORE (uncompressed) ZIP archive directly from files on disk
 * using bit-3 data descriptors so large photos/videos take O(1) memory.
 */
export function createZipStoreStream(entries: ZipStreamEntry[]): Readable {
  const out = new PassThrough();

  void (async () => {
    try {
      const centralHeaders: Buffer[] = [];
      let offset = 0;
      const usedNames = new Set<string>();

      for (const entry of entries) {
        if (!fs.existsSync(entry.filePath)) continue;
        const stat = await fs.promises.stat(entry.filePath).catch(() => null);
        if (!stat || !stat.isFile()) continue;

        // Avoid duplicate names inside the ZIP archive
        let cleanName = sanitizeUploadFilename(entry.name);
        if (usedNames.has(cleanName)) {
          const ext = path.extname(cleanName);
          const stem = ext ? cleanName.slice(0, -ext.length) : cleanName;
          let idx = 1;
          while (usedNames.has(`${stem} (${idx})${ext}`)) idx++;
          cleanName = `${stem} (${idx})${ext}`;
        }
        usedNames.add(cleanName);

        const nameBuf = Buffer.from(cleanName, 'utf8');
        const { time, date } = toDosTimeDate(entry.mtimeMs ?? stat.mtimeMs);

        // Local file header (bit 3 = data descriptor follows file data, bit 11 = UTF-8)
        const localHeader = Buffer.alloc(30);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4); // version needed 2.0
        localHeader.writeUInt16LE(0x0808, 6); // UTF-8 + data descriptor
        localHeader.writeUInt16LE(0, 8); // STORE (no compression)
        localHeader.writeUInt16LE(time, 10);
        localHeader.writeUInt16LE(date, 12);
        localHeader.writeUInt32LE(0, 14); // crc32 in descriptor
        localHeader.writeUInt32LE(0, 18); // compressed size in descriptor
        localHeader.writeUInt32LE(0, 22); // uncompressed size in descriptor
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);

        const localHeaderOffset = offset;
        out.write(localHeader);
        out.write(nameBuf);
        offset += localHeader.length + nameBuf.length;

        let crc = 0;
        let byteLen = 0;
        const fileStream = fs.createReadStream(entry.filePath, {
          highWaterMark: 256 * 1024,
        });
        for await (const chunk of fileStream) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          crc = updateCrc32(crc, buf);
          byteLen += buf.length;
          if (!out.write(buf)) {
            await new Promise<void>((resolve) => out.once('drain', resolve));
          }
        }
        offset += byteLen;

        // Data descriptor (16 bytes)
        const descriptor = Buffer.alloc(16);
        descriptor.writeUInt32LE(0x08074b50, 0);
        descriptor.writeUInt32LE(crc >>> 0, 4);
        descriptor.writeUInt32LE(byteLen >>> 0, 8);
        descriptor.writeUInt32LE(byteLen >>> 0, 12);
        out.write(descriptor);
        offset += descriptor.length;

        // Central directory record
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4); // version made by
        central.writeUInt16LE(20, 6); // version needed
        central.writeUInt16LE(0x0808, 8); // flags
        central.writeUInt16LE(0, 10); // STORE
        central.writeUInt16LE(time, 12);
        central.writeUInt16LE(date, 14);
        central.writeUInt32LE(crc >>> 0, 16);
        central.writeUInt32LE(byteLen >>> 0, 20);
        central.writeUInt32LE(byteLen >>> 0, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(localHeaderOffset >>> 0, 42);
        centralHeaders.push(central, nameBuf);
      }

      const cdOffset = offset;
      let cdSize = 0;
      for (const chunk of centralHeaders) {
        cdSize += chunk.length;
        out.write(chunk);
      }

      const entryCount = centralHeaders.length / 2;
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(0, 4);
      eocd.writeUInt16LE(0, 6);
      eocd.writeUInt16LE(entryCount, 8);
      eocd.writeUInt16LE(entryCount, 10);
      eocd.writeUInt32LE(cdSize >>> 0, 12);
      eocd.writeUInt32LE(cdOffset >>> 0, 16);
      eocd.writeUInt16LE(0, 20);
      out.write(eocd);
      out.end();
    } catch (err) {
      out.destroy(err instanceof Error ? err : new Error(String(err)));
    }
  })();

  return out;
}
