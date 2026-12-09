import {
  ArrowDownUp,
  Calendar,
  LayoutGrid,
  Pause,
  Play,
  RefreshCw,
  Search,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  MediaSortBy,
  ScanProgress,
  SortDirection,
  StorageDevice,
} from '../shared/types.ts';

interface ToolbarProps {
  activeDrive: StorageDevice | null;
  activeDriveId: string | 'all';
  totalCount: number;
  selectedFolder: string | null;
  search: string;
  onSearchChange: (val: string) => void;
  sortBy: MediaSortBy;
  onSortByChange: (val: MediaSortBy) => void;
  sortDir: SortDirection;
  onToggleSortDir: () => void;
  groupByTimeline: boolean;
  onToggleTimeline: () => void;
  tileSize: number;
  onTileSizeChange: (val: number) => void;
  deepScan: boolean;
  onToggleDeepScan: () => void;
  scanProgress?: ScanProgress;
  onStartScan: () => void;
  onPauseScan: () => void;
  onResumeScan: () => void;
  onCancelScan: () => void;
  onScanAllConnected: () => void;
}

export function Toolbar({
  activeDrive,
  activeDriveId,
  totalCount,
  selectedFolder,
  search,
  onSearchChange,
  sortBy,
  onSortByChange,
  sortDir,
  onToggleSortDir,
  groupByTimeline,
  onToggleTimeline,
  tileSize,
  onTileSizeChange,
  deepScan,
  onToggleDeepScan,
  scanProgress,
  onStartScan,
  onPauseScan,
  onResumeScan,
  onCancelScan,
  onScanAllConnected,
}: ToolbarProps) {
  const isScanning = scanProgress?.status === 'scanning';
  const isPaused = scanProgress?.status === 'paused';
  const isActiveScan = isScanning || isPaused;

  return (
    <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur px-4 py-2.5 space-y-2 shrink-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Title & Status */}
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-zinc-100 truncate">
            {activeDriveId === 'all' ? 'All Connected Drives' : activeDrive?.name ?? 'Storage'}
          </h2>
          {selectedFolder && (
            <span className="text-xs text-zinc-400 truncate max-w-[260px]" title={selectedFolder}>
              / {selectedFolder}
            </span>
          )}
          <span className="text-xs px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 tabular-nums">
            {totalCount.toLocaleString()} items
          </span>
          {activeDrive && !activeDrive.isConnected && (
            <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <WifiOff className="w-3 h-3" />
              Drive disconnected (showing cached index)
            </span>
          )}
        </div>

        {/* Scan & View Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search name, place, text, camera..."
              className="w-56 pl-8 pr-7 py-1.5 text-xs rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500/60"
            />
            {search && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Sort */}
          <div className="flex items-center rounded-lg bg-zinc-900 border border-zinc-800 overflow-hidden">
            <select
              value={sortBy}
              onChange={(e) => onSortByChange(e.target.value as MediaSortBy)}
              aria-label="Sort media by"
              className="bg-transparent text-xs text-zinc-200 px-2.5 py-1.5 focus:outline-none cursor-pointer"
            >
              <option value="takenAt" className="bg-zinc-900">Date Taken</option>
              <option value="modifiedAt" className="bg-zinc-900">Date Modified</option>
              <option value="name" className="bg-zinc-900">Name</option>
              <option value="size" className="bg-zinc-900">File Size</option>
            </select>
            <button
              type="button"
              onClick={onToggleSortDir}
              title={`Order: ${sortDir === 'desc' ? 'Descending' : 'Ascending'}`}
              className="px-2 py-1.5 border-l border-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              <ArrowDownUp className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Timeline vs Flat Grid */}
          <button
            type="button"
            onClick={onToggleTimeline}
            title={groupByTimeline ? 'Grouped by Timeline' : 'Flat Grid'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
              groupByTimeline
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            {groupByTimeline ? (
              <Calendar className="w-3.5 h-3.5" />
            ) : (
              <LayoutGrid className="w-3.5 h-3.5" />
            )}
            <span>{groupByTimeline ? 'Timeline' : 'Grid'}</span>
          </button>

          {/* Zoom Slider */}
          <div className="hidden md:flex items-center gap-1.5 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800">
            <span className="text-[10px] text-zinc-500">Size</span>
            <input
              type="range"
              min={120}
              max={280}
              step={20}
              value={tileSize}
              onChange={(e) => onTileSizeChange(Number(e.target.value))}
              aria-label="Thumbnail size"
              className="w-20 accent-sky-500 cursor-pointer"
            />
          </div>

          {/* Deep Scan Toggle */}
          <label
            title="Standard scan skips Windows/Program Files/AppData/System folders; Deep scan inspects non-OS user folders too"
            className="hidden sm:inline-flex items-center gap-1.5 text-xs text-zinc-400 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 cursor-pointer select-none"
          >
            <input
              type="checkbox"
              checked={deepScan}
              onChange={onToggleDeepScan}
              className="accent-sky-500 rounded cursor-pointer"
            />
            <span>Deep</span>
          </label>

          {/* Scan Action */}
          {activeDriveId === 'all' ? (
            <button
              type="button"
              onClick={onScanAllConnected}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Scan All Drives
            </button>
          ) : isActiveScan ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={isPaused ? onResumeScan : onPauseScan}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/20 text-amber-200 border border-amber-500/40 hover:bg-amber-500/30 cursor-pointer"
              >
                {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                {isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={onCancelScan}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 cursor-pointer"
              >
                <Square className="w-3 h-3" />
                Stop
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!activeDrive?.isConnected}
              onClick={onStartScan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 disabled:opacity-40 disabled:pointer-events-none text-white transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {activeDrive?.lastScannedAt ? 'Rescan Drive' : 'Scan Drive'}
            </button>
          )}
        </div>
      </div>

      {/* Live Scan Progress Bar */}
      {isActiveScan && scanProgress && (
        <div className="flex items-center gap-3 px-3 py-1.5 rounded-lg bg-sky-500/10 border border-sky-500/25 text-xs">
          <div className="flex items-center gap-2 shrink-0 text-sky-300 font-medium">
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isPaused ? 'Scan Paused' : 'Scanning'}</span>
          </div>
          <div className="text-zinc-300 tabular-nums shrink-0">
            {scanProgress.mediaFound.toLocaleString()} media •{' '}
            {scanProgress.scannedFiles.toLocaleString()} files •{' '}
            {scanProgress.scannedDirs.toLocaleString()} dirs
          </div>
          <div className="text-zinc-500 truncate flex-1 font-mono text-[11px]">
            {scanProgress.currentPath}
          </div>
        </div>
      )}
    </header>
  );
}
