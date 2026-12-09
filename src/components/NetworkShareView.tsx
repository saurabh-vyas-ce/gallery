import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  FolderOpen,
  Laptop,
  Loader2,
  Share2,
  ShieldCheck,
  Users,
  Wifi,
} from 'lucide-react';
import type {
  LanIncomingOffer,
  LanPeerDevice,
  LanReceiveProgress,
  LanShareOptions,
  LanShareScope,
  LanShareSessionInfo,
  PersonProfile,
} from '../shared/types.ts';
import { formatBytes } from '../utils/format.ts';
import { LanSessionPanel } from './LanShareModal.tsx';

interface NetworkShareViewProps {
  activeDriveId: string | 'all';
  activeDriveName?: string;
  selectedFolder: string | null;
  people: PersonProfile[];
  session: LanShareSessionInfo;
  peers: LanPeerDevice[];
  incomingOffers: LanIncomingOffer[];
  receiveProgress: LanReceiveProgress;
  receiveDestDir: string;
  onStartShare: (options: LanShareOptions) => Promise<void>;
  onStopShare: () => Promise<void>;
  onRegenerateCode: () => Promise<void>;
  onSelectHost: (host: string) => Promise<void>;
  onUpdateUploadConfig: (config: {
    allowUpload?: boolean;
    uploadDir?: string;
  }) => Promise<void>;
  onPickUploadFolder: () => Promise<void>;
  onSendOfferToPeer: (peerInstanceId: string) => Promise<void>;
  onRespondToOffer: (offerId: string, accept: boolean, pickCustomDir?: boolean) => Promise<void>;
  onJoinByCode: (hostOrUrl: string, code: string) => Promise<void>;
  onChangeReceiveFolder: () => Promise<void>;
}

export function NetworkShareView({
  activeDriveId,
  activeDriveName,
  selectedFolder,
  people,
  session,
  peers,
  incomingOffers,
  receiveProgress,
  receiveDestDir,
  onStartShare,
  onStopShare,
  onRegenerateCode,
  onSelectHost,
  onUpdateUploadConfig,
  onPickUploadFolder,
  onSendOfferToPeer,
  onRespondToOffer,
  onJoinByCode,
  onChangeReceiveFolder,
}: NetworkShareViewProps) {
  const [tab, setTab] = useState<'send' | 'receive'>('send');
  const [scope, setScope] = useState<LanShareScope>(selectedFolder ? 'folder' : 'library');
  const [selectedPersonId, setSelectedPersonId] = useState<number>(
    () => people[0]?.id ?? 0
  );
  const [confirmFullLibrary, setConfirmFullLibrary] = useState(false);
  const [allowUpload, setAllowUpload] = useState(true);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  const [joinHostInput, setJoinHostInput] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const handleStartClick = async () => {
    setStartError(null);
    if (scope === 'library' && !confirmFullLibrary) {
      setStartError('Please confirm exposing the full library before starting.');
      return;
    }
    setStarting(true);
    try {
      await onStartShare({
        scope,
        driveId: activeDriveId,
        folderPath: selectedFolder ?? undefined,
        personId: scope === 'person' ? selectedPersonId : undefined,
        allowUpload,
      });
    } catch (err) {
      setStartError(err instanceof Error ? err.message : 'Unable to start share');
    } finally {
      setStarting(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoinBusy(true);
    try {
      await onJoinByCode(joinHostInput, joinCodeInput);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Failed connecting to device');
    } finally {
      setJoinBusy(false);
    }
  };

  const scopeDriveLabel =
    activeDriveId === 'all' ? 'All Drives' : activeDriveName ?? activeDriveId;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-zinc-950">
      {/* Header */}
      <header className="px-6 py-4 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
            <Share2 className="w-4 h-4 text-sky-400" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-zinc-100">
              Local Network Share (Wi-Fi / LAN)
            </h1>
            <p className="text-xs text-zinc-400">
              Share &amp; receive media offline using QR code, 6-digit code, or discovered devices
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setTab('send')}
            className={`px-3 py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
              tab === 'send'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Send / Host ({session.active ? 'Live' : 'Idle'})
          </button>
          <button
            type="button"
            onClick={() => setTab('receive')}
            className={`px-3 py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
              tab === 'receive'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Receive / Connect ({peers.filter((p) => p.activeShareCount > 0).length})
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-6 space-y-5">
        {/* Incoming Device Share Invites */}
        {incomingOffers.length > 0 && (
          <div className="space-y-2">
            {incomingOffers.map((offer) => (
              <div
                key={offer.offerId}
                className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-sky-500/10 border border-sky-500/35"
              >
                <div className="flex items-center gap-3">
                  <Wifi className="w-5 h-5 text-sky-400 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-zinc-100">
                      Incoming share from {offer.fromDeviceName} ({offer.fromHost})
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {offer.title} • {offer.itemCount} file(s)
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onRespondToOffer(offer.offerId, true, false)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                  >
                    Accept to Folder
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRespondToOffer(offer.offerId, true, true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    Choose Folder &amp; Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRespondToOffer(offer.offerId, false, false)}
                    className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800 cursor-pointer"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'send' ? (
          session.active ? (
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
          ) : (
            <div className="max-w-2xl rounded-2xl bg-zinc-900/70 border border-zinc-800 p-6 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Start Two-Way Local Network Share
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Choose what to expose on your local Wi-Fi. Other devices can scan a QR code,
                  enter a 6-digit code, or connect via peer discovery.
                </p>
              </div>

              <div className="space-y-2.5">
                <label className="text-xs font-medium text-zinc-300 block">
                  Share Scope
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setScope('folder');
                      setStartError(null);
                    }}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      scope === 'folder'
                        ? 'bg-sky-500/15 border-sky-500/50 text-zinc-100'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">Current Folder / Drive</div>
                    <div className="text-[11px] text-zinc-400 truncate mt-0.5">
                      {selectedFolder || scopeDriveLabel}
                    </div>
                  </button>

                  <button
                    type="button"
                    disabled={people.length === 0}
                    onClick={() => {
                      setScope('person');
                      setStartError(null);
                    }}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                      scope === 'person'
                        ? 'bg-sky-500/15 border-sky-500/50 text-zinc-100'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">Person Album</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      {people.length > 0 ? `${people.length} face profile(s)` : 'No face profiles'}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setScope('library');
                      setStartError(null);
                    }}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                      scope === 'library'
                        ? 'bg-amber-500/15 border-amber-500/50 text-zinc-100'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">Full Library</div>
                    <div className="text-[11px] text-zinc-400 mt-0.5">
                      Entire {scopeDriveLabel}
                    </div>
                  </button>
                </div>
              </div>

              {scope === 'person' && people.length > 0 && (
                <label className="block space-y-1">
                  <span className="text-xs text-zinc-300">Select Person Album</span>
                  <select
                    value={selectedPersonId}
                    onChange={(e) => setSelectedPersonId(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg text-xs bg-zinc-950 border border-zinc-800 text-zinc-200 cursor-pointer"
                  >
                    {people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.faceCount} faces)
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {scope === 'library' && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmFullLibrary}
                    onChange={(e) => {
                      setConfirmFullLibrary(e.target.checked);
                      setStartError(null);
                    }}
                    className="mt-0.5 accent-amber-500 cursor-pointer"
                  />
                  <span>
                    <AlertTriangle className="w-3.5 h-3.5 inline mr-1 -mt-0.5 text-amber-400" />
                    Confirm sharing the entire library ({scopeDriveLabel}) with anyone who pairs via
                    QR code or 6-digit PIN.
                  </span>
                </label>
              )}

              <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowUpload}
                  onChange={(e) => setAllowUpload(e.target.checked)}
                  className="accent-sky-500 cursor-pointer"
                />
                <span>Enable two-way transfer (let connected devices upload back to Inbox)</span>
              </label>

              {startError && <p className="text-xs text-rose-400">{startError}</p>}

              <div className="flex items-center justify-between pt-2">
                <span className="text-[11px] text-zinc-500 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  Protected by temporary 6-digit pairing PIN + rate limiting
                </span>
                <button
                  type="button"
                  disabled={starting}
                  onClick={() => void handleStartClick()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer disabled:opacity-60"
                >
                  {starting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Start Local Share
                </button>
              </div>
            </div>
          )
        ) : (
          <div className="max-w-3xl space-y-5">
            {/* Configurable Destination Folder Bar */}
            <div className="p-4 rounded-xl bg-zinc-900/75 border border-zinc-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-zinc-200">
                  Receive Destination Folder
                </div>
                <div
                  className="text-xs text-zinc-400 truncate mt-0.5"
                  title={receiveDestDir}
                >
                  {receiveDestDir || 'Default Pictures/Gallery Received'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void onChangeReceiveFolder()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 shrink-0 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                Change Destination Folder
              </button>
            </div>

            {/* Active Receive Progress */}
            {receiveProgress.status !== 'idle' && (
              <div className="p-4 rounded-xl bg-zinc-900/75 border border-zinc-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-200 inline-flex items-center gap-1.5">
                    {receiveProgress.status === 'downloading' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                    )}
                    {receiveProgress.status === 'downloading'
                      ? `Downloading ${receiveProgress.currentFile || '...'}`
                      : receiveProgress.status === 'completed'
                        ? `Saved ${receiveProgress.completedFiles} file(s) to ${receiveProgress.destDir}`
                        : `Download error: ${receiveProgress.error}`}
                  </span>
                  <span className="text-zinc-400 tabular-nums">
                    {receiveProgress.completedFiles} / {receiveProgress.totalFiles} •{' '}
                    {formatBytes(receiveProgress.downloadedBytes)}
                  </span>
                </div>
                {receiveProgress.totalFiles > 0 && (
                  <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        receiveProgress.status === 'error' ? 'bg-rose-500' : 'bg-sky-500'
                      }`}
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (receiveProgress.completedFiles / receiveProgress.totalFiles) *
                              100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Available Devices on Network */}
            <div className="p-4 rounded-xl bg-zinc-900/75 border border-zinc-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Laptop className="w-4 h-4 text-sky-400" />
                  Available Devices on Network
                </span>
                <span className="text-[11px] text-zinc-400 inline-flex items-center gap-1">
                  <Users className="w-3 h-3" />
                  {peers.length} device(s)
                </span>
              </div>

              {peers.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  No other Gallery devices detected on your LAN yet. Make sure both devices are on
                  the same Wi-Fi.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {peers.map((peer) => (
                    <div
                      key={peer.instanceId}
                      className="flex items-center justify-between gap-2 p-3 rounded-lg bg-zinc-950 border border-zinc-800"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-zinc-100 truncate">
                          {peer.deviceName}
                        </div>
                        <div className="text-[11px] text-zinc-400 truncate">
                          {peer.activeShareCount > 0
                            ? `Sharing ${peer.activeShareCount} item(s) on port ${peer.sharePort}`
                            : `${peer.host} • Idle`}
                        </div>
                      </div>
                      {peer.activeShareCount > 0 && peer.sharePort > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setJoinHostInput(`http://${peer.host}:${peer.sharePort}`)
                          }
                          className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-600 hover:bg-sky-500 text-white shrink-0 cursor-pointer"
                        >
                          Select Device
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Enter Simple Code Form */}
            <form
              onSubmit={(e) => void handleJoinSubmit(e)}
              className="p-5 rounded-xl bg-zinc-900/75 border border-zinc-800 space-y-3"
            >
              <h3 className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <ArrowDownToLine className="w-4 h-4 text-sky-400" />
                Connect by Simple Code or Share URL
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-[11px] text-zinc-400">
                    Host IP:Port or Scanned Share URL
                  </span>
                  <input
                    type="text"
                    required
                    value={joinHostInput}
                    onChange={(e) => setJoinHostInput(e.target.value)}
                    placeholder="http://192.168.1.42:54321"
                    className="w-full px-3 py-2 rounded-lg text-xs bg-zinc-950 border border-zinc-800 text-zinc-100 focus:outline-none focus:border-sky-500"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-zinc-400">6-Digit Simple Code</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={7}
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    placeholder="482917"
                    className="w-full px-3 py-2 rounded-lg text-xs bg-zinc-950 border border-zinc-800 text-zinc-100 tracking-widest focus:outline-none focus:border-sky-500"
                  />
                </label>
              </div>

              {joinError && <p className="text-xs text-rose-400">{joinError}</p>}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={joinBusy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer disabled:opacity-60"
                >
                  {joinBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Connect &amp; Download
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
