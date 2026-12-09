import { describe, expect, it } from 'vitest';
import { BetterSqlite3DatabaseAdapter } from '../electron/services/betterSqliteDatabase.ts';
import {
  classifyMacVolume,
  diffDrives,
  DriveDetector,
  parseLinuxLsblkJson,
  parseMacDiskUtilText,
  parseWindowsDrivesJson,
} from '../electron/services/driveDetector.ts';
import type { StorageDevice } from '../src/shared/types.ts';

describe('driveDetector parsers', () => {
  it('parses Windows CIM JSON including internal NVMe, external USB HDD, and SD card', () => {
    const json = JSON.stringify([
      {
        DeviceID: 'C:',
        VolumeName: 'Windows',
        FileSystem: 'NTFS',
        DriveType: 3,
        Size: 512000000000,
        FreeSpace: 180000000000,
        VolumeSerialNumber: 'AA11BB22',
        BusType: 'NVMe',
        IsSystem: true,
      },
      {
        DeviceID: 'E:',
        VolumeName: 'My Passport',
        FileSystem: 'exFAT',
        DriveType: 3,
        Size: 2000000000000,
        FreeSpace: 950000000000,
        VolumeSerialNumber: 'CC33DD44',
        BusType: 'USB',
        IsSystem: false,
      },
      {
        DeviceID: 'F:',
        VolumeName: 'CAMERA_SD',
        FileSystem: 'FAT32',
        DriveType: 2,
        Size: 64000000000,
        FreeSpace: 12000000000,
        VolumeSerialNumber: 'EE55FF66',
        BusType: 'USB',
        IsSystem: false,
      },
    ]);

    const drives = parseWindowsDrivesJson(json, 'C:');
    expect(drives).toHaveLength(3);

    expect(drives[0]).toMatchObject({
      id: 'win-aa11bb22',
      name: 'Windows (C:)',
      mountPath: 'C:\\',
      kind: 'internal',
      isSystemDrive: true,
    });
    expect(drives[1]).toMatchObject({
      id: 'win-cc33dd44',
      name: 'My Passport (E:)',
      mountPath: 'E:\\',
      kind: 'external',
      busType: 'USB',
      isSystemDrive: false,
    });
    expect(drives[2]).toMatchObject({
      id: 'win-ee55ff66',
      name: 'CAMERA_SD (F:)',
      mountPath: 'F:\\',
      kind: 'removable',
    });
  });

  it('parses macOS diskutil info text for internal and external USB volumes', () => {
    const macExternalText = `
   Device Identifier:        disk4s1
   Volume Name:              T7 Shield
   Mount Point:              /Volumes/T7 Shield
   File System Personality:  APFS
   Protocol:                 USB
   Device Location:          External
   Removable Media:          No
   Volume UUID:              1234-ABCD-5678
   Container Total Space:    2000000000000 Bytes (2000000000000 Bytes)
   Container Free Space:     1100000000000 Bytes (1100000000000 Bytes)
`;
    const info = parseMacDiskUtilText(macExternalText, '/Volumes/T7 Shield');
    const classified = classifyMacVolume(info);

    expect(classified).toMatchObject({
      id: 'mac-1234-abcd-5678',
      name: 'T7 Shield',
      mountPath: '/Volumes/T7 Shield',
      kind: 'external',
      busType: 'USB',
      totalBytes: 2000000000000,
      freeBytes: 1100000000000,
    });
  });

  it('parses Linux lsblk JSON and skips loop/boot/squashfs mounts', () => {
    const lsblkJson = JSON.stringify({
      blockdevices: [
        {
          name: 'nvme0n1',
          tran: 'nvme',
          rm: false,
          hotplug: false,
          children: [
            { name: 'nvme0n1p1', mountpoint: '/boot/efi', fstype: 'vfat', size: 536870912 },
            { name: 'nvme0n1p2', mountpoint: '/', label: 'RootFS', fstype: 'ext4', size: 500000000000, uuid: 'root-uuid' },
          ],
        },
        {
          name: 'sda',
          tran: 'usb',
          rm: false,
          hotplug: true,
          children: [
            { name: 'sda1', mountpoint: '/media/user/BackupHDD', label: 'BackupHDD', fstype: 'exfat', size: 4000000000000, uuid: 'usb-uuid' },
          ],
        },
        {
          name: 'loop0',
          type: 'loop',
          fstype: 'squashfs',
          mountpoint: '/snap/core/1',
        },
      ],
    });

    const drives = parseLinuxLsblkJson(lsblkJson, {
      '/': { totalBytes: 500000000000, freeBytes: 200000000000 },
      '/media/user/BackupHDD': { totalBytes: 4000000000000, freeBytes: 2500000000000 },
    });

    expect(drives).toHaveLength(2);
    expect(drives[0]).toMatchObject({
      id: 'lin-root-uuid',
      mountPath: '/',
      kind: 'internal',
      isSystemDrive: true,
    });
    expect(drives[1]).toMatchObject({
      id: 'lin-usb-uuid',
      name: 'BackupHDD',
      mountPath: '/media/user/BackupHDD',
      kind: 'external',
      busType: 'USB',
    });
  });

  it('detects hot-plug connected and disconnected storage devices', () => {
    const internal: StorageDevice = {
      id: 'c',
      name: 'Local (C:)',
      mountPath: 'C:\\',
      kind: 'internal',
      totalBytes: 100,
      freeBytes: 50,
      isConnected: true,
      mediaCount: 10,
    };
    const externalOnline: StorageDevice = {
      id: 'e',
      name: 'Passport (E:)',
      mountPath: 'E:\\',
      kind: 'external',
      totalBytes: 200,
      freeBytes: 100,
      isConnected: true,
      mediaCount: 5,
    };
    const externalOffline: StorageDevice = { ...externalOnline, isConnected: false };

    const plugIn = diffDrives([internal], [internal, externalOnline]);
    expect(plugIn.changed).toBe(true);
    expect(plugIn.connected).toHaveLength(1);
    expect(plugIn.connected[0].id).toBe('e');
    expect(plugIn.disconnected).toHaveLength(0);

    const unplug = diffDrives([internal, externalOnline], [internal, externalOffline]);
    expect(unplug.changed).toBe(true);
    expect(unplug.connected).toHaveLength(0);
    expect(unplug.disconnected).toHaveLength(1);
    expect(unplug.disconnected[0].id).toBe('e');
  });

  it('does not emit false disconnect events when OS drive detection times out or returns empty under scan load', async () => {
    const db = new BetterSqlite3DatabaseAdapter(':memory:');
    await db.init();
    try {
      let mode: 'online' | 'timeout' | 'empty' | 'usb-unplugged' = 'online';
      let usbMounted = true;

      const detector = new DriveDetector(db, {
        detectDrivesFn: async () => {
          if (mode === 'timeout') throw new Error('powershell timeout');
          if (mode === 'empty') return [];
          const list = [
            {
              id: 'win-d',
              name: 'Data (D:)',
              mountPath: 'D:\\',
              kind: 'internal' as const,
              totalBytes: 2000,
              freeBytes: 500,
            },
          ];
          if (mode === 'online') {
            list.push({
              id: 'win-e',
              name: 'USB (E:)',
              mountPath: 'E:\\',
              kind: 'internal' as const,
              totalBytes: 1000,
              freeBytes: 300,
            });
          }
          return list;
        },
        isMountAccessibleFn: (mp) => (mp === 'E:\\' ? usbMounted : true),
      });

      const events: Array<{ connected: string[]; disconnected: string[] }> = [];
      detector.onChange((ev) => {
        events.push({
          connected: ev.connected.map((d) => d.id),
          disconnected: ev.disconnected.map((d) => d.id),
        });
      });

      const initial = await detector.refresh();
      expect(initial.every((d) => d.isConnected)).toBe(true);

      // Timeout & empty glitches while scanning must NOT mark drives offline or fire disconnect
      mode = 'timeout';
      const afterTimeout = await detector.refresh();
      expect(afterTimeout).toHaveLength(2);
      expect(afterTimeout.every((d) => d.isConnected)).toBe(true);

      mode = 'empty';
      const afterEmpty = await detector.refresh();
      expect(afterEmpty).toHaveLength(2);
      expect(afterEmpty.every((d) => d.isConnected)).toBe(true);
      expect(events).toHaveLength(0);

      // Mark win-e scanned so unplug keeps it as an offline cached entry
      await db.markDriveScanned('win-e', Date.now());

      // Genuine USB unplug (not in detected AND mount unreachable) fires disconnect once
      mode = 'usb-unplugged';
      usbMounted = false;
      const afterUnplug = await detector.refresh();
      expect(afterUnplug.find((d) => d.id === 'win-e')?.isConnected).toBe(false);
      expect(events).toEqual([{ connected: [], disconnected: ['win-e'] }]);
    } finally {
      await db.close();
    }
  });
});
