import { useState } from 'react';
import {
  Check,
  Copy,
  FolderOpen,
  Laptop,
  Loader2,
  QrCode,
  RefreshCw,
  Send,
  Share2,
  Square,
  Upload,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import type { LanPeerDevice, LanShareSessionInfo } from '../shared/types.ts';

interface LanSessionPanelProps {
  session: LanShareSessionInfo;
  peers: LanPeerDevice[];
  onRegenerateCode: () => Promise<void>;
  onSelectHost: (host: string) => Promise<void>;
  onUpdateUploadConfig: (config: {
    allowUpload?: boolean;
    uploadDir?: string;
  }) => Promise<void>;
  onPickUploadFolder: () => Promise<void>;
  onSendOfferToPeer: (peerInstanceId: string) => Promise<void>;
  onStopShare: () => Promise<void>;
}

function formatCodeSpaced(code: string): string {
  if (code.length !== 6) return code;
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/**
 * Reusable active LAN share control panel displaying the QR code, simple 6-digit
 * pairing code, two-way upload inbox settings, and discovered network devices.
 */
export function LanSessionPanel({
  session,
  peers,
  onRegenerateCode,
  onSelectHost,
  onUpdateUploadConfig,
  onPickUploadFolder,
  onSendOfferToPeer,
  onStopShare,
}: LanSessionPanelProps) {
  const [copiedKey, setCopiedKey] = useState<'url' | 'code' | null>(null);
  const [sendingPeerId, setSendingPeerId] = useState<string | null>(null);
  const [sentPeerIds, setSentPeerIds] = useState<Set<string>>(() => new Set());
  const [peerError, setPeerError] = useState<string | null>(null);

  const copyValue = async (key: 'url' | 'code', val: string) => {
    try {
      await navigator.clipboard?.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleSendToPeer = async (peerId: string) => {
    setPeerError(null);
    setSendingPeerId(peerId);
    try {
      await onSendOfferToPeer(peerId);
      setSentPeerIds((prev) => new Set(prev).add(peerId));
    } catch (err) {
      setPeerError(err instanceof Error ? err.message : 'Failed to notify device');
    } finally {
      setSendingPeerId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
        <div className="flex items-center gap-2.5">
          <Wifi className="w-4 h-4 text-emerald-400" />
          <div>
            <div className="text-xs font-semibold text-emerald-200">
              Sharing live on Local Network • {session.title}
            </div>
            <div className="text-[11px] text-zinc-400">
              {session.itemCount} item(s) • {session.connectedClients.length} connected •{' '}
              {session.receivedUploadsCount} received upload(s)
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void onStopShare()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/35 cursor-pointer"
        >
          <Square className="w-3 h-3" />
          Stop Sharing
        </button>
      </div>

      {/* Method 1 & 2: Scan QR Code OR Enter Simple Code */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* QR Code Card */}
        <div className="p-4 rounded-xl bg-zinc-900/75 border border-zinc-800 flex flex-col items-center text-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <QrCode className="w-4 h-4 text-sky-400" />
            <span>1. Scan QR Code</span>
          </div>
          {session.qrDataUrl ? (
            <div className="p-2.5 rounded-xl bg-white shadow-lg">
              <img
                src={session.qrDataUrl}
                alt="QR code to open shared Gallery on local network"
                className="w-44 h-44 block"
              />
            </div>
          ) : (
            <div className="w-44 h-44 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
            </div>
          )}
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Point any phone or tablet camera on the same Wi-Fi to open instantly.
          </p>

          {session.availableHosts.length > 1 && (
            <label className="w-full text-left space-y-1">
              <span className="text-[10px] uppercase tracking-wider text-zinc-500">
                Network Adapter
              </span>
              <select
                aria-label="Network interface"
                value={session.selectedHost}
                onChange={(e) => void onSelectHost(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-zinc-950 border border-zinc-800 text-zinc-200 cursor-pointer"
              >
                {session.availableHosts.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {/* Simple Pairing Code + Direct URL + Two-Way Upload Folder */}
        <div className="space-y-3 flex flex-col justify-between">
          <div className="p-4 rounded-xl bg-zinc-900/75 border border-zinc-800 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">
                2. Or Open URL &amp; Enter Simple Code
              </span>
              <button
                type="button"
                onClick={() => void onRegenerateCode()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-300 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                New Code
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800">
              <span className="text-2xl font-bold tracking-[0.25em] text-sky-300 tabular-nums select-all">
                {formatCodeSpaced(session.code)}
              </span>
              <button
                type="button"
                onClick={() => void copyValue('code', session.code)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                {copiedKey === 'code' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <code className="flex-1 px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 truncate select-all">
                {session.url}
              </code>
              <button
                type="button"
                onClick={() => void copyValue('url', session.url)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 shrink-0 cursor-pointer"
              >
                {copiedKey === 'url' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedKey === 'url' ? 'Copied URL' : 'Copy URL'}</span>
              </button>
            </div>
          </div>

          {/* Two-Way Upload Settings */}
          <div className="p-3.5 rounded-xl bg-zinc-900/75 border border-zinc-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={session.allowUpload}
                  onChange={(e) =>
                    void onUpdateUploadConfig({ allowUpload: e.target.checked })
                  }
                  className="accent-sky-500 cursor-pointer"
                />
                <Upload className="w-3.5 h-3.5 text-sky-400" />
                <span>Two-way transfer (allow device uploads)</span>
              </label>
            </div>

            {session.allowUpload && (
              <div className="flex items-center gap-2 pt-1">
                <div
                  className="flex-1 min-w-0 text-[11px] text-zinc-400 truncate bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5"
                  title={session.uploadDir}
                >
                  Save to: <span className="text-zinc-200">{session.uploadDir}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void onPickUploadFolder()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] bg-zinc-800 hover:bg-zinc-700 text-zinc-200 shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3 h-3" />
                  Change Folder
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Method 3: Select Available Device on Network */}
      <div className="p-4 rounded-xl bg-zinc-900/75 border border-zinc-800 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Laptop className="w-4 h-4 text-sky-400" />
            <span>3. Or Select an Available Device on Network</span>
          </span>
          <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
            <Users className="w-3 h-3" />
            {peers.length} detected
          </span>
        </div>

        {peerError && <p className="text-[11px] text-rose-400">{peerError}</p>}

        {peers.length === 0 ? (
          <p className="text-xs text-zinc-500 py-2">
            Searching local network for other devices running Gallery...
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {peers.map((peer) => {
              const isSending = sendingPeerId === peer.instanceId;
              const wasSent = sentPeerIds.has(peer.instanceId);
              return (
                <div
                  key={peer.instanceId}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-zinc-100 truncate">
                      {peer.deviceName}
                    </div>
                    <div className="text-[10px] text-zinc-500 truncate">
                      {peer.host} • {peer.platform}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void handleSendToPeer(peer.instanceId)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium shrink-0 cursor-pointer ${
                      wasSent
                        ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/35'
                        : 'bg-sky-600 hover:bg-sky-500 text-white'
                    }`}
                  >
                    {isSending ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : wasSent ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Send className="w-3 h-3" />
                    )}
                    <span>{wasSent ? 'Sent Invite' : 'Send to Device'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

interface LanShareModalProps {
  open: boolean;
  session: LanShareSessionInfo;
  peers: LanPeerDevice[];
  onClose: () => void;
  onRegenerateCode: () => Promise<void>;
  onSelectHost: (host: string) => Promise<void>;
  onUpdateUploadConfig: (config: {
    allowUpload?: boolean;
    uploadDir?: string;
  }) => Promise<void>;
  onPickUploadFolder: () => Promise<void>;
  onSendOfferToPeer: (peerInstanceId: string) => Promise<void>;
  onStopShare: () => Promise<void>;
}

export function LanShareModal({
  open,
  session,
  peers,
  onClose,
  onRegenerateCode,
  onSelectHost,
  onUpdateUploadConfig,
  onPickUploadFolder,
  onSendOfferToPeer,
  onStopShare,
}: LanShareModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Local Network Share"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-zinc-950 border border-zinc-800 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <Share2 className="w-4 h-4 text-sky-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Share on Local Network (Wi-Fi / LAN)
              </h2>
              <p className="text-xs text-zinc-400">
                Connect by scanning QR, entering the 6-digit code, or picking a network device.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share modal"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <LanSessionPanel
          session={session}
          peers={peers}
          onRegenerateCode={onRegenerateCode}
          onSelectHost={onSelectHost}
          onUpdateUploadConfig={onUpdateUploadConfig}
          onPickUploadFolder={onPickUploadFolder}
          onSendOfferToPeer={onSendOfferToPeer}
          onStopShare={onStopShare}
        />
      </div>
    </div>
  );
}
