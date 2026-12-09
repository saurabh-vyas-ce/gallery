import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import type { LanIncomingOffer, LanPeerDevice } from '../../src/shared/types.ts';
import { pickBestLanIpv4Addresses } from './lanShareUtils.ts';

export const LAN_DISCOVERY_PORT = 41234;
export const LAN_MULTICAST_GROUP = '239.255.42.99';
const BEACON_INTERVAL_MS = 3000;
const PEER_TTL_MS = 12000;

interface PresencePacket {
  type: 'presence';
  instanceId: string;
  deviceName: string;
  host: string;
  sharePort: number;
  activeShareCount: number;
  shareTitle?: string;
  platform: string;
}

interface ShareOfferPacket {
  type: 'share-offer';
  offerId: string;
  fromInstanceId: string;
  fromDeviceName: string;
  fromHost: string;
  sharePort: number;
  code: string;
  itemCount: number;
  title: string;
}

type DiscoveryPacket = PresencePacket | ShareOfferPacket;

/**
 * Zero-config LAN peer discovery and targeted share-offer signaling using UDP
 * multicast + broadcast heartbeats on local subnets.
 */
export class LanDiscoveryService extends EventEmitter {
  readonly instanceId = crypto.randomUUID();
  readonly deviceName = os.hostname() || 'Gallery Device';

  private socket: dgram.Socket | null = null;
  private beaconTimer: ReturnType<typeof setInterval> | null = null;
  private peers = new Map<string, LanPeerDevice>();
  private sharePort = 0;
  private activeShareCount = 0;
  private shareTitle: string | undefined = undefined;
  private readonly discoveryPort: number;

  constructor(options: { port?: number } = {}) {
    super();
    this.discoveryPort = options.port ?? LAN_DISCOVERY_PORT;
  }

  getPeers(): LanPeerDevice[] {
    this.pruneExpiredPeers(false);
    return Array.from(this.peers.values()).sort((a, b) =>
      a.deviceName.localeCompare(b.deviceName)
    );
  }

  updatePresenceState(state: {
    sharePort: number;
    activeShareCount: number;
    shareTitle?: string;
  }): void {
    this.sharePort = state.sharePort;
    this.activeShareCount = state.activeShareCount;
    this.shareTitle = state.shareTitle;
    this.sendBeacon();
  }

  async start(): Promise<void> {
    if (this.socket) return;

    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    this.socket = sock;

    sock.on('message', (msg, rinfo) => {
      this.handleMessage(msg, rinfo);
    });

    sock.on('error', () => {
      // Ignore transient network interface errors cleanly
    });

    await new Promise<void>((resolve) => {
      sock.once('listening', () => {
        try {
          sock.setBroadcast(true);
          sock.addMembership(LAN_MULTICAST_GROUP);
          sock.setMulticastTTL(1);
        } catch {
          // Multicast join can fail when offline; broadcast fallback remains active
        }
        resolve();
      });

      try {
        sock.bind(this.discoveryPort);
      } catch {
        resolve();
      }
    });

    this.sendBeacon();
    this.beaconTimer = setInterval(() => {
      this.sendBeacon();
      this.pruneExpiredPeers(true);
    }, BEACON_INTERVAL_MS);
    this.beaconTimer.unref?.();
  }

  stop(): void {
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // Ignore close errors
      }
      this.socket = null;
    }
    this.peers.clear();
  }

  sendOfferToPeer(
    peerInstanceId: string,
    offer: Omit<ShareOfferPacket, 'type' | 'fromInstanceId' | 'fromDeviceName'>
  ): boolean {
    const peer = this.peers.get(peerInstanceId);
    if (!peer || !this.socket) return false;

    const payload: ShareOfferPacket = {
      type: 'share-offer',
      fromInstanceId: this.instanceId,
      fromDeviceName: this.deviceName,
      ...offer,
    };
    const buf = Buffer.from(JSON.stringify(payload), 'utf8');
    this.socket.send(buf, this.discoveryPort, peer.host, () => {});
    return true;
  }

  private sendBeacon(): void {
    if (!this.socket) return;
    const host = pickBestLanIpv4Addresses()[0] ?? '127.0.0.1';
    const packet: PresencePacket = {
      type: 'presence',
      instanceId: this.instanceId,
      deviceName: this.deviceName,
      host,
      sharePort: this.sharePort,
      activeShareCount: this.activeShareCount,
      shareTitle: this.shareTitle,
      platform: process.platform,
    };
    const buf = Buffer.from(JSON.stringify(packet), 'utf8');

    try {
      this.socket.send(buf, this.discoveryPort, LAN_MULTICAST_GROUP);
    } catch {
      // Ignore send errors when offline
    }
    try {
      this.socket.send(buf, this.discoveryPort, '255.255.255.255');
    } catch {
      // Ignore broadcast errors when offline
    }
  }

  private handleMessage(msg: Buffer, rinfo: dgram.RemoteInfo): void {
    let parsed: DiscoveryPacket;
    try {
      parsed = JSON.parse(msg.toString('utf8')) as DiscoveryPacket;
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== 'object') return;
    if (parsed.type === 'presence') {
      if (!parsed.instanceId || parsed.instanceId === this.instanceId) return;
      const host =
        rinfo.address && !rinfo.address.startsWith('127.') ? rinfo.address : parsed.host;
      const existing = this.peers.get(parsed.instanceId);
      const next: LanPeerDevice = {
        instanceId: parsed.instanceId,
        deviceName: parsed.deviceName || host,
        host,
        sharePort: Number(parsed.sharePort) || 0,
        activeShareCount: Number(parsed.activeShareCount) || 0,
        shareTitle: parsed.shareTitle,
        platform: parsed.platform || 'unknown',
        lastSeenAt: Date.now(),
      };
      this.peers.set(parsed.instanceId, next);

      if (
        !existing ||
        existing.host !== next.host ||
        existing.sharePort !== next.sharePort ||
        existing.activeShareCount !== next.activeShareCount ||
        existing.deviceName !== next.deviceName
      ) {
        this.emit('peers-updated', this.getPeers());
      }
      return;
    }

    if (parsed.type === 'share-offer') {
      if (!parsed.offerId || parsed.fromInstanceId === this.instanceId) return;
      const fromHost =
        rinfo.address && !rinfo.address.startsWith('127.') ? rinfo.address : parsed.fromHost;
      const offer: LanIncomingOffer = {
        offerId: parsed.offerId,
        fromInstanceId: parsed.fromInstanceId,
        fromDeviceName: parsed.fromDeviceName || fromHost,
        fromHost,
        sharePort: Number(parsed.sharePort) || 0,
        code: parsed.code,
        itemCount: Number(parsed.itemCount) || 0,
        title: parsed.title || 'Shared Media',
        receivedAt: Date.now(),
      };
      this.emit('incoming-offer', offer);
    }
  }

  private pruneExpiredPeers(emitIfChanged: boolean): void {
    const cutoff = Date.now() - PEER_TTL_MS;
    let removed = false;
    for (const [id, peer] of this.peers.entries()) {
      if (peer.lastSeenAt < cutoff) {
        this.peers.delete(id);
        removed = true;
      }
    }
    if (removed && emitIfChanged) {
      this.emit('peers-updated', this.getPeers());
    }
  }
}
