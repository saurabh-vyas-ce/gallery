import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createSignedSessionToken,
  createZipStoreStream,
  generateSimplePairingCode,
  makeUniqueDestPath,
  parseJoinTarget,
  pickBestLanIpv4Addresses,
  sanitizeUploadFilename,
  timingSafeEqualCode,
  verifySignedSessionToken,
} from '../electron/services/lanShareUtils.ts';

describe('lanShareUtils', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-lan-utils-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('prefers physical Wi-Fi/Ethernet LAN IPv4 addresses over virtual adapters and loopback', () => {
    const result = pickBestLanIpv4Addresses({
      Loopback: [
        {
          address: '127.0.0.1',
          netmask: '255.0.0.0',
          family: 'IPv4',
          mac: '00:00:00:00:00:00',
          internal: true,
          cidr: '127.0.0.1/8',
        },
      ],
      'vEthernet (WSL)': [
        {
          address: '172.24.160.1',
          netmask: '255.255.240.0',
          family: 'IPv4',
          mac: '00:15:5d:00:00:01',
          internal: false,
          cidr: '172.24.160.1/20',
        },
      ],
      'Wi-Fi': [
        {
          address: '192.168.1.42',
          netmask: '255.255.255.0',
          family: 'IPv4',
          mac: 'aa:bb:cc:dd:ee:ff',
          internal: false,
          cidr: '192.168.1.42/24',
        },
      ],
    });

    expect(result[0]).toBe('192.168.1.42');
    expect(result).toContain('172.24.160.1');
    expect(result).not.toContain('127.0.0.1');
  });

  it('generates valid 6-digit pairing codes and signs/verifies session tokens securely', () => {
    const code = generateSimplePairingCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(timingSafeEqualCode(code, `${code.slice(0, 3)} ${code.slice(3)}`)).toBe(true);
    expect(timingSafeEqualCode(code, '000000')).toBe(code === '000000');

    const token = createSignedSessionToken('secret-key', 'sess-1', 'client-a');
    expect(verifySignedSessionToken('secret-key', 'sess-1', token)).toEqual({
      sessionId: 'sess-1',
      clientId: 'client-a',
    });
    expect(verifySignedSessionToken('wrong-key', 'sess-1', token)).toBeNull();
    expect(verifySignedSessionToken('secret-key', 'sess-2', token)).toBeNull();
    expect(verifySignedSessionToken('secret-key', 'sess-1', `${token}tamper`)).toBeNull();
  });

  it('sanitizes upload names, prevents path traversal, and parses QR/URL join inputs', () => {
    expect(sanitizeUploadFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeUploadFilename('bad<name>?.jpg')).toBe('bad_name__.jpg');

    const first = makeUniqueDestPath(tmpDir, 'photo.jpg');
    fs.writeFileSync(first, '1');
    const second = makeUniqueDestPath(tmpDir, 'photo.jpg');
    expect(path.basename(second)).toBe('photo (1).jpg');

    expect(parseJoinTarget('http://192.168.1.5:54321/join?c=482917')).toEqual({
      baseUrl: 'http://192.168.1.5:54321',
      embeddedCode: '482917',
    });
    expect(parseJoinTarget('192.168.1.5:54321')).toEqual({
      baseUrl: 'http://192.168.1.5:54321',
      embeddedCode: undefined,
    });
  });

  it('streams a valid STORE ZIP archive with central directory and data descriptors', async () => {
    const fileA = path.join(tmpDir, 'a.txt');
    const fileB = path.join(tmpDir, 'b.txt');
    fs.writeFileSync(fileA, 'Hello LAN');
    fs.writeFileSync(fileB, 'Gallery ZIP');

    const stream = createZipStoreStream([
      { name: 'a.txt', filePath: fileA },
      { name: 'b.txt', filePath: fileB },
    ]);

    const chunks: Buffer[] = [];
    for await (const c of stream) {
      chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    }
    const zip = Buffer.concat(chunks);

    // Local header magic (PK\x03\x04) at byte 0 and EOCD magic (PK\x05\x06) at end
    expect(zip.readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.includes(Buffer.from('a.txt'))).toBe(true);
    expect(zip.includes(Buffer.from('b.txt'))).toBe(true);
    expect(zip.includes(Buffer.from('Hello LAN'))).toBe(true);
    expect(zip.readUInt32LE(zip.length - 22)).toBe(0x06054b50);
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2); // 2 entries
  });
});
