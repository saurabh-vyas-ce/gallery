import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type {
  DriveChangeEvent,
  StorageDevice,
  StorageDeviceKind,
} from '../../src/shared/types.ts';
import type { IDatabaseAdapter } from './database.ts';

const execFileAsync = promisify(execFile);

export interface DetectedDriveRaw {
  id: string;
  name: string;
  mountPath: string;
  kind: StorageDeviceKind;
  busType?: string;
  fileSystem?: string;
  totalBytes: number;
  freeBytes: number;
  isSystemDrive?: boolean;
}

export interface WindowsDiskJsonRow {
  DeviceID: string;
  VolumeName?: string | null;
  FileSystem?: string | null;
  DriveType: number;
  Size?: number | null;
  FreeSpace?: number | null;
  VolumeSerialNumber?: string | null;
  BusType?: string | number | null;
  IsSystem?: boolean | null;
}

export interface LinuxLsblkDevice {
  name: string;
  mountpoint?: string | null;
  mountpoints?: Array<string | null>;
  label?: string | null;
  size?: number | string | null;
  fsavail?: number | string | null;
  fssize?: number | string | null;
  tran?: string | null;
  rm?: boolean | number | string | null;
  hotplug?: boolean | number | string | null;
  fstype?: string | null;
  uuid?: string | null;
  type?: string | null;
  children?: LinuxLsblkDevice[];
}

export interface MacVolumeInfo {
  mountPoint: string;
  volumeName?: string;
  uuid?: string;
  fileSystem?: string;
  protocol?: string;
  internal?: boolean;
  removable?: boolean;
  totalBytes: number;
  freeBytes: number;
}

function stableId(seed: string): string {
  return crypto.createHash('sha1').update(seed).digest('hex').slice(0, 16);
}

function normalizeWindowsBusType(busType: string | number | null | undefined): string | undefined {
  if (busType == null) return undefined;
  const map: Record<number, string> = {
    1: 'SCSI',
    2: 'ATAPI',
    3: 'ATA',
    4: '1394',
    5: 'SSA',
    6: 'Fibre',
    7: 'USB',
    8: 'RAID',
    9: 'iSCSI',
    10: 'SAS',
    11: 'SATA',
    12: 'SD',
    13: 'MMC',
    17: 'NVMe',
  };
  if (typeof busType === 'number') return map[busType] ?? String(busType);
  return busType.trim() || undefined;
}

export function parseWindowsDrivesJson(
  jsonText: string,
  systemDriveLetter = (process.env.SystemDrive || 'C:').toUpperCase()
): DetectedDriveRaw[] {
  const trimmed = jsonText.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as WindowsDiskJsonRow | WindowsDiskJsonRow[];
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const results: DetectedDriveRaw[] = [];

  for (const row of rows) {
    if (!row.DeviceID) continue;
    const driveLetter = row.DeviceID.toUpperCase();
    const mountPath = `${driveLetter}\\`;
    const busType = normalizeWindowsBusType(row.BusType);
    const driveType = Number(row.DriveType);

    // Skip CD-ROM/Optical (5) or RAM disk (6) unless mounted media exists
    if (driveType === 5 && !row.Size) continue;

    let kind: StorageDeviceKind = 'internal';
    if (driveType === 4) {
      kind = 'network';
    } else if (driveType === 2) {
      kind = busType === 'SD' || busType === 'MMC' ? 'removable' : 'removable';
    } else if (busType === 'USB' || busType === '1394') {
      kind = 'external';
    } else if (busType === 'SD' || busType === 'MMC') {
      kind = 'removable';
    }

    const label = row.VolumeName?.trim();
    const defaultLabel =
      kind === 'external'
        ? 'External Drive'
        : kind === 'removable'
          ? 'Removable Drive'
          : kind === 'network'
            ? 'Network Drive'
            : 'Local Disk';

    const name = label ? `${label} (${driveLetter})` : `${defaultLabel} (${driveLetter})`;
    const isSystemDrive = driveLetter === systemDriveLetter;

    const serial = row.VolumeSerialNumber?.trim();
    const id = serial
      ? `win-${serial.toLowerCase()}`
      : `win-${stableId(mountPath.toLowerCase())}`;

    results.push({
      id,
      name,
      mountPath,
      kind,
      busType,
      fileSystem: row.FileSystem ?? undefined,
      totalBytes: Number(row.Size ?? 0),
      freeBytes: Number(row.FreeSpace ?? 0),
      isSystemDrive,
    });
  }

  return results;
}

export function parseMacDiskUtilText(text: string, mountPoint: string): MacVolumeInfo {
  const getField = (keys: string[]): string | undefined => {
    for (const key of keys) {
      const regex = new RegExp(`^\\s*${key}:\\s*(.+)$`, 'mi');
      const match = text.match(regex);
      if (match?.[1]) return match[1].trim();
    }
    return undefined;
  };

  const parseBytesFromLine = (val?: string): number => {
    if (!val) return 0;
    const bytesMatch = val.match(/\((\d+)\s+Bytes\)/i);
    if (bytesMatch?.[1]) return Number(bytesMatch[1]);
    const rawNum = Number(val.replace(/[^\d]/g, ''));
    return Number.isFinite(rawNum) ? rawNum : 0;
  };

  const volumeName = getField(['Volume Name']) || path.basename(mountPoint) || 'Macintosh HD';
  const uuid = getField(['Volume UUID', 'Disk / Partition UUID']);
  const fileSystem = getField(['File System Personality', 'Type \\(Bundle\\)']);
  const protocol = getField(['Protocol']);
  const internalStr = getField(['Device Location', 'Internal']);
  const removableStr = getField(['Removable Media']);
  const totalBytes = parseBytesFromLine(
    getField(['Container Total Space', 'Volume Total Space', 'Disk Size'])
  );
  const freeBytes = parseBytesFromLine(
    getField(['Container Free Space', 'Volume Free Space', 'Volume Available Space'])
  );

  const internal =
    internalStr?.toLowerCase() === 'internal' || internalStr?.toLowerCase() === 'yes';
  const removable =
    removableStr?.toLowerCase() === 'removable' || removableStr?.toLowerCase() === 'yes';

  return {
    mountPoint,
    volumeName,
    uuid,
    fileSystem,
    protocol,
    internal,
    removable,
    totalBytes,
    freeBytes,
  };
}

export function classifyMacVolume(info: MacVolumeInfo): DetectedDriveRaw | null {
  const mp = info.mountPoint;
  if (
    mp.startsWith('/System/Volumes') &&
    mp !== '/System/Volumes/Data'
  ) {
    return null;
  }

  const isRoot = mp === '/' || mp === '/System/Volumes/Data';
  const proto = info.protocol?.toUpperCase() ?? '';
  let kind: StorageDeviceKind = 'internal';
  if (proto.includes('USB') || proto.includes('THUNDERBOLT')) {
    kind = info.removable ? 'removable' : 'external';
  } else if (info.removable) {
    kind = 'removable';
  } else if (info.internal === false) {
    kind = 'external';
  }

  const normalizedMount = isRoot ? '/' : mp;
  const id = info.uuid
    ? `mac-${info.uuid.toLowerCase()}`
    : `mac-${stableId(normalizedMount)}`;

  return {
    id,
    name: info.volumeName || (isRoot ? 'Macintosh HD' : path.basename(normalizedMount)),
    mountPath: normalizedMount,
    kind,
    busType: info.protocol,
    fileSystem: info.fileSystem,
    totalBytes: info.totalBytes,
    freeBytes: info.freeBytes,
    isSystemDrive: isRoot,
  };
}

export function parseLinuxLsblkJson(
  jsonText: string,
  statMap?: Record<string, { totalBytes: number; freeBytes: number }>
): DetectedDriveRaw[] {
  const trimmed = jsonText.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed) as { blockdevices?: LinuxLsblkDevice[] };
  const devices = parsed.blockdevices ?? [];
  const results: DetectedDriveRaw[] = [];
  const seenMounts = new Set<string>();

  const walk = (dev: LinuxLsblkDevice, parentTran?: string | null, parentHotplug?: boolean): void => {
    const tran = dev.tran ?? parentTran ?? null;
    const isHotplug =
      Boolean(dev.hotplug === true || dev.hotplug === 1 || dev.hotplug === '1') ||
      Boolean(parentHotplug);
    const isRemovable = Boolean(dev.rm === true || dev.rm === 1 || dev.rm === '1');

    const mountPoints = [
      ...(dev.mountpoint ? [dev.mountpoint] : []),
      ...(dev.mountpoints ?? []),
    ].filter((m): m is string => Boolean(m && m !== '[SWAP]'));

    for (const mp of mountPoints) {
      if (
        mp.startsWith('/boot') ||
        mp.startsWith('/snap') ||
        mp.startsWith('/sys') ||
        mp.startsWith('/proc') ||
        mp.startsWith('/dev') ||
        dev.type === 'loop' ||
        dev.fstype === 'squashfs'
      ) {
        continue;
      }
      if (seenMounts.has(mp)) continue;
      seenMounts.add(mp);

      const tranUpper = tran?.toUpperCase();
      let kind: StorageDeviceKind = 'internal';
      if (tranUpper === 'USB') {
        kind = isRemovable ? 'removable' : 'external';
      } else if (isHotplug || isRemovable) {
        kind = 'external';
      }

      const stats = statMap?.[mp];
      const totalBytes = stats?.totalBytes ?? Number(dev.fssize ?? dev.size ?? 0);
      const freeBytes = stats?.freeBytes ?? Number(dev.fsavail ?? 0);
      const label = dev.label?.trim();
      const name = label
        ? label
        : mp === '/'
          ? 'System Root (/)'
          : path.basename(mp) || dev.name;

      const id = dev.uuid ? `lin-${dev.uuid.toLowerCase()}` : `lin-${stableId(mp)}`;

      results.push({
        id,
        name,
        mountPath: mp,
        kind,
        busType: tranUpper,
        fileSystem: dev.fstype ?? undefined,
        totalBytes,
        freeBytes,
        isSystemDrive: mp === '/',
      });
    }

    if (dev.children) {
      for (const child of dev.children) {
        walk(child, tran, isHotplug);
      }
    }
  };

  for (const dev of devices) {
    walk(dev);
  }
  return results;
}

export function diffDrives(
  prev: StorageDevice[],
  next: StorageDevice[]
): { connected: StorageDevice[]; disconnected: StorageDevice[]; changed: boolean } {
  const prevConnectedMap = new Map(
    prev.filter((d) => d.isConnected).map((d) => [d.id, d])
  );
  const nextConnectedMap = new Map(
    next.filter((d) => d.isConnected).map((d) => [d.id, d])
  );

  const connected: StorageDevice[] = [];
  const disconnected: StorageDevice[] = [];

  for (const [id, dev] of nextConnectedMap.entries()) {
    if (!prevConnectedMap.has(id)) {
      connected.push(dev);
    }
  }
  for (const [id, dev] of prevConnectedMap.entries()) {
    if (!nextConnectedMap.has(id)) {
      disconnected.push(dev);
    }
  }

  return {
    connected,
    disconnected,
    changed: connected.length > 0 || disconnected.length > 0,
  };
}

async function detectWindowsDrives(): Promise<DetectedDriveRaw[]> {
  const psScript = `
$ProgressPreference = 'SilentlyContinue'
$disks = Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 2,3,4 }
$busByLetter = @{}
try {
  Get-Partition | Where-Object { $_.DriveLetter } | ForEach-Object {
    $letter = ($_.DriveLetter + ':')
    $d = Get-Disk -Number $_.DiskNumber -ErrorAction SilentlyContinue
    if ($d) { $busByLetter[$letter] = @{ BusType = $d.BusType.ToString(); IsSystem = [bool]$d.IsBoot } }
  }
} catch {}
$out = $disks | ForEach-Object {
  $info = $busByLetter[$_.DeviceID]
  [PSCustomObject]@{
    DeviceID = $_.DeviceID
    VolumeName = $_.VolumeName
    FileSystem = $_.FileSystem
    DriveType = [int]$_.DriveType
    Size = if ($_.Size) { [double]$_.Size } else { 0 }
    FreeSpace = if ($_.FreeSpace) { [double]$_.FreeSpace } else { 0 }
    VolumeSerialNumber = $_.VolumeSerialNumber
    BusType = if ($info) { $info.BusType } else { $null }
    IsSystem = if ($info) { $info.IsSystem } else { $false }
  }
}
$out | ConvertTo-Json -Compress
`;
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 }
  );
  return parseWindowsDrivesJson(stdout);
}

async function detectMacDrives(): Promise<DetectedDriveRaw[]> {
  const candidateMounts = new Set<string>(['/']);
  if (fs.existsSync('/Volumes')) {
    for (const entry of fs.readdirSync('/Volumes', { withFileTypes: true })) {
      if (entry.isDirectory() || entry.isSymbolicLink()) {
        candidateMounts.add(path.join('/Volumes', entry.name));
      }
    }
  }

  const results: DetectedDriveRaw[] = [];
  for (const mp of candidateMounts) {
    try {
      const { stdout } = await execFileAsync('diskutil', ['info', mp], { timeout: 5000 });
      const info = parseMacDiskUtilText(stdout, mp);
      const classified = classifyMacVolume(info);
      if (classified) {
        // Avoid duplicating root '/' if Volume Name matches Macintosh HD inside /Volumes
        if (!results.some((r) => r.id === classified.id)) {
          results.push(classified);
        }
      }
    } catch {
      // Ignore unmounted/special entries
    }
  }
  return results;
}

async function detectLinuxDrives(): Promise<DetectedDriveRaw[]> {
  const { stdout } = await execFileAsync(
    'lsblk',
    ['-J', '-b', '-o', 'NAME,MOUNTPOINT,LABEL,SIZE,TRAN,RM,HOTPLUG,FSTYPE,UUID,TYPE'],
    { timeout: 5000, maxBuffer: 1024 * 1024 }
  );
  const raw = parseLinuxLsblkJson(stdout);
  const statMap: Record<string, { totalBytes: number; freeBytes: number }> = {};

  await Promise.all(
    raw.map(async (drive) => {
      try {
        const stat = await fs.promises.statfs(drive.mountPath);
        statMap[drive.mountPath] = {
          totalBytes: Number(stat.blocks) * Number(stat.bsize),
          freeBytes: Number(stat.bavail) * Number(stat.bsize),
        };
      } catch {
        // Fallback to lsblk size
      }
    })
  );

  return parseLinuxLsblkJson(stdout, statMap);
}

export async function detectPlatformDrives(): Promise<DetectedDriveRaw[]> {
  if (process.platform === 'win32') return detectWindowsDrives();
  if (process.platform === 'darwin') return detectMacDrives();
  return detectLinuxDrives();
}

async function probeWindowsDriveLetters(): Promise<{
  letters: string;
  timedOut: boolean;
}> {
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
  let timedOut = false;
  const present = await Promise.all(
    letters.map(async (letter) => {
      try {
        await Promise.race([
          fs.promises.access(`${letter}:\\`),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('probe-timeout')), 1800)
          ),
        ]);
        return letter;
      } catch (err) {
        if (err instanceof Error && err.message === 'probe-timeout') {
          timedOut = true;
        }
        return '';
      }
    })
  );
  return { letters: present.join(''), timedOut };
}

export interface DriveDetectorOptions {
  detectDrivesFn?: () => Promise<DetectedDriveRaw[]>;
  isMountAccessibleFn?: (mountPath: string) => boolean;
}

export class DriveDetector {
  private currentDrives: StorageDevice[] = [];
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private watchers: fs.FSWatcher[] = [];
  private listeners = new Set<(event: DriveChangeEvent) => void>();
  private polling = false;
  private lastWindowsLettersSig: string | null = null;
  private lastFullRefreshAt = 0;
  private readonly detectDrivesFn: () => Promise<DetectedDriveRaw[]>;
  private readonly isMountAccessibleFn: (mountPath: string) => boolean;

  constructor(
    private readonly db: IDatabaseAdapter,
    options: DriveDetectorOptions = {}
  ) {
    this.detectDrivesFn = options.detectDrivesFn ?? detectPlatformDrives;
    this.isMountAccessibleFn =
      options.isMountAccessibleFn ?? ((mountPath: string) => fs.existsSync(mountPath));
  }

  async refreshCountsFromDb(): Promise<StorageDevice[]> {
    const counts = await this.db.getMediaCountsByDrive();
    const drives = await this.db.getDrives();
    const dbById = new Map(drives.map((d) => [d.id, d]));
    this.currentDrives = this.currentDrives.map((d) => ({
      ...d,
      mediaCount: counts[d.id] ?? 0,
      lastScannedAt: dbById.get(d.id)?.lastScannedAt ?? d.lastScannedAt,
    }));
    return this.currentDrives;
  }

  async refresh(): Promise<StorageDevice[]> {
    if (this.polling) return this.currentDrives;
    this.polling = true;
    try {
      this.lastFullRefreshAt = Date.now();
      let detected: DetectedDriveRaw[];
      try {
        detected = await this.detectDrivesFn();
      } catch {
        // Transient WMI/PowerShell/lsblk timeout under heavy CPU/disk scan load — never emit false disconnects
        if (this.currentDrives.length > 0) {
          return await this.refreshCountsFromDb();
        }
        detected = [];
      }

      if (
        detected.length === 0 &&
        this.currentDrives.some((d) => d.kind !== 'custom' && d.isConnected)
      ) {
        return await this.refreshCountsFromDb();
      }

      const dbDrives = await this.db.getDrives();
      if (process.platform === 'win32') {
        this.lastWindowsLettersSig = detected
          .map((d) => d.mountPath.charAt(0).toUpperCase())
          .sort()
          .join('');
      }

      const prevById = new Map(this.currentDrives.map((d) => [d.id, d]));
      const dbById = new Map(dbDrives.map((d) => [d.id, d]));
      const detectedIds = new Set<string>();
      const merged: StorageDevice[] = [];

      for (const raw of detected) {
        detectedIds.add(raw.id);
        const existing = dbById.get(raw.id);
        await this.db.upsertDrive({
          id: raw.id,
          name: raw.name,
          mountPath: raw.mountPath,
          kind: raw.kind,
          totalBytes: raw.totalBytes,
          freeBytes: raw.freeBytes,
          lastScannedAt: existing?.lastScannedAt,
          isCustom: false,
        });

        merged.push({
          id: raw.id,
          name: raw.name,
          mountPath: raw.mountPath,
          kind: raw.kind,
          busType: raw.busType,
          fileSystem: raw.fileSystem,
          totalBytes: raw.totalBytes,
          freeBytes: raw.freeBytes,
          isConnected: true,
          isSystemDrive: raw.isSystemDrive,
          lastScannedAt: existing?.lastScannedAt,
          mediaCount: existing?.mediaCount ?? 0,
        });
      }

      // Include custom folders & previously scanned external drives that are currently disconnected
      for (const saved of dbDrives) {
        if (detectedIds.has(saved.id)) continue;
        if (saved.isCustom) {
          const exists = this.isMountAccessibleFn(saved.mountPath);
          merged.push({
            id: saved.id,
            name: saved.name,
            mountPath: saved.mountPath,
            kind: 'custom',
            totalBytes: saved.totalBytes,
            freeBytes: saved.freeBytes,
            isConnected: exists,
            lastScannedAt: saved.lastScannedAt,
            mediaCount: saved.mediaCount,
          });
        } else {
          // Verify mount path directly so a partial WMI hiccup never flags a mounted drive disconnected
          const prevDrive = prevById.get(saved.id);
          if (prevDrive?.isConnected && this.isMountAccessibleFn(saved.mountPath)) {
            merged.push({
              ...prevDrive,
              isConnected: true,
              lastScannedAt: saved.lastScannedAt ?? prevDrive.lastScannedAt,
              mediaCount: saved.mediaCount,
            });
            continue;
          }
          if (saved.mediaCount > 0 || saved.lastScannedAt != null) {
            merged.push({
              id: saved.id,
              name: saved.name,
              mountPath: saved.mountPath,
              kind: saved.kind,
              totalBytes: saved.totalBytes,
              freeBytes: saved.freeBytes,
              isConnected: false,
              lastScannedAt: saved.lastScannedAt,
              mediaCount: saved.mediaCount,
            });
          }
        }
      }

      // Sort: connected first, then internal, external, removable, custom, offline
      const kindRank: Record<StorageDeviceKind, number> = {
        internal: 0,
        external: 1,
        removable: 2,
        network: 3,
        custom: 4,
      };
      merged.sort((a, b) => {
        if (a.isConnected !== b.isConnected) return a.isConnected ? -1 : 1;
        if (kindRank[a.kind] !== kindRank[b.kind]) {
          return kindRank[a.kind] - kindRank[b.kind];
        }
        return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      });

      const diff = diffDrives(this.currentDrives, merged);
      const isInitial = this.currentDrives.length === 0;
      this.currentDrives = merged;

      if (!isInitial && diff.changed) {
        const event: DriveChangeEvent = {
          connected: diff.connected,
          disconnected: diff.disconnected,
          drives: merged,
        };
        for (const listener of this.listeners) {
          listener(event);
        }
      }

      return merged;
    } finally {
      this.polling = false;
    }
  }

  getCachedDrives(): StorageDevice[] {
    return this.currentDrives;
  }

  async addCustomFolder(folderPath: string): Promise<StorageDevice> {
    const cleanPath = path.normalize(folderPath);
    const id = `custom-${stableId(cleanPath.toLowerCase())}`;
    const name = path.basename(cleanPath) || cleanPath;
    let totalBytes = 0;
    let freeBytes = 0;
    try {
      const stat = await fs.promises.statfs(cleanPath);
      totalBytes = Number(stat.blocks) * Number(stat.bsize);
      freeBytes = Number(stat.bavail) * Number(stat.bsize);
    } catch {
      // Optional
    }

    await this.db.upsertDrive({
      id,
      name,
      mountPath: cleanPath,
      kind: 'custom',
      totalBytes,
      freeBytes,
      isCustom: true,
    });
    await this.refresh();
    const found = this.currentDrives.find((d) => d.id === id);
    if (!found) {
      throw new Error('Failed to register custom folder');
    }
    return found;
  }

  async removeCustomFolder(driveId: string): Promise<void> {
    await this.db.deleteDrive(driveId);
    await this.refresh();
  }

  onChange(listener: (event: DriveChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  startMonitoring(intervalMs = 3000): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      if (this.polling) return;
      if (process.platform === 'win32') {
        void (async () => {
          const probe = await probeWindowsDriveLetters();
          if (probe.timedOut) return;
          const stale = Date.now() - this.lastFullRefreshAt > 60000;
          if (probe.letters !== this.lastWindowsLettersSig || stale) {
            await this.refresh();
          }
        })();
      } else {
        void this.refresh();
      }
    }, intervalMs);

    const watchDirs =
      process.platform === 'darwin'
        ? ['/Volumes']
        : process.platform === 'linux'
          ? ['/media', '/run/media', '/mnt']
          : [];

    for (const dir of watchDirs) {
      try {
        if (fs.existsSync(dir)) {
          const watcher = fs.watch(dir, () => {
            void this.refresh();
          });
          this.watchers.push(watcher);
        }
      } catch {
        // Ignore watch failures
      }
    }
  }

  stopMonitoring(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const watcher of this.watchers) {
      watcher.close();
    }
    this.watchers = [];
  }
}
