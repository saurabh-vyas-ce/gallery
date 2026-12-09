import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  FolderOpen,
  Gift,
  HardDrive,
  Loader2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  SquareCheck,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  formatOcrTagLabel,
  GREETING_SUBTYPE_TAGS,
  OCR_CATEGORY_LABELS,
} from '../shared/ocrUtils.ts';
import type {
  MediaItem,
  OcrAccuracyPreset,
  OcrCategoryCounts,
  OcrLanguageMode,
  OcrModelStatus,
  OcrScanOptions,
  OcrScanProgress,
} from '../shared/types.ts';

const OCR_TUNING_PRESETS: Record<
  OcrAccuracyPreset,
  {
    label: string;
    desc: string;
    concurrency: number;
    maxEdgePx: number;
    preferCachedThumbnails: boolean;
    minConfidence: number;
    enhanceContrast: boolean;
    psmMode: '3' | '6' | '11';
  }
> = {
  fast: {
    label: 'Fast Speed',
    desc: '6 parallel workers, cached thumbs & 880px scale (~3-4x faster)',
    concurrency: 6,
    maxEdgePx: 880,
    preferCachedThumbnails: true,
    minConfidence: 58,
    enhanceContrast: false,
    psmMode: '6',
  },
  balanced: {
    label: 'Balanced',
    desc: '4 parallel workers, 1150px scale & strict noise filtering',
    concurrency: 4,
    maxEdgePx: 1150,
    preferCachedThumbnails: false,
    minConfidence: 52,
    enhanceContrast: false,
    psmMode: '3',
  },
  accurate: {
    label: 'High Accuracy',
    desc: '1800px Docs/Hindi scale, sharpen + low-confidence retry',
    concurrency: 2,
    maxEdgePx: 1800,
    preferCachedThumbnails: false,
    minConfidence: 42,
    enhanceContrast: true,
    psmMode: '3',
  },
};
import { formatBytes, formatDateTime } from '../utils/format.ts';

interface OcrViewProps {
  activeDriveId: string | 'all';
  activeDriveName?: string;
  modelStatus: OcrModelStatus;
  scanProgress: OcrScanProgress;
  counts: OcrCategoryCounts;
  refreshToken: number;
  onDownloadModels: () => void;
  onCancelModelDownload: () => void;
  onDeleteModels: () => void;
  onStartScan: (options: OcrScanOptions) => void;
  onPauseScan: () => void;
  onResumeScan: () => void;
  onStopScan: () => void;
  onMinimizeToTray: () => void;
  onOpenMedia: (mediaId: number) => void;
  onRevealInFolder: (mediaId: number) => void;
  onMoveToTrash: (ids: number[]) => Promise<void>;
}

/* Stripped multi-category tabs for now — focused on Greetings scanning only:
type CategoryTab = 'all_text' | OcrCategory;
const CATEGORY_TABS = ...
*/

export function OcrView({
  activeDriveId,
  activeDriveName,
  modelStatus,
  scanProgress,
  counts,
  refreshToken,
  onDownloadModels,
  onCancelModelDownload,
  onDeleteModels,
  onStartScan,
  onPauseScan,
  onResumeScan,
  onStopScan,
  onMinimizeToTray,
  onOpenMedia,
  onRevealInFolder,
  onMoveToTrash,
}: OcrViewProps) {
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [languageMode, setLanguageMode] = useState<OcrLanguageMode>('eng+hin');
  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [items, setItems] = useState<MediaItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [showTuning, setShowTuning] = useState(false);
  const [accuracyPreset, setAccuracyPreset] = useState<OcrAccuracyPreset>('balanced');
  const [concurrency, setConcurrency] = useState<number>(
    OCR_TUNING_PRESETS.balanced.concurrency
  );
  const [maxEdgePx, setMaxEdgePx] = useState<number>(
    OCR_TUNING_PRESETS.balanced.maxEdgePx
  );
  const [preferCachedThumbnails, setPreferCachedThumbnails] = useState<boolean>(
    OCR_TUNING_PRESETS.balanced.preferCachedThumbnails
  );
  const [minConfidence, setMinConfidence] = useState<number>(
    OCR_TUNING_PRESETS.balanced.minConfidence
  );
  const [enhanceContrast, setEnhanceContrast] = useState<boolean>(
    OCR_TUNING_PRESETS.balanced.enhanceContrast
  );
  const [psmMode, setPsmMode] = useState<'3' | '6' | '11'>(
    OCR_TUNING_PRESETS.balanced.psmMode
  );

  const applyPreset = (preset: OcrAccuracyPreset) => {
    const cfg = OCR_TUNING_PRESETS[preset];
    setAccuracyPreset(preset);
    setConcurrency(cfg.concurrency);
    setMaxEdgePx(cfg.maxEdgePx);
    setPreferCachedThumbnails(cfg.preferCachedThumbnails);
    setMinConfidence(cfg.minConfidence);
    setEnhanceContrast(cfg.enhanceContrast);
    setPsmMode(cfg.psmMode);
  };

  const buildScanOptions = (rescanAll: boolean): OcrScanOptions => ({
    driveId: activeDriveId,
    languages: languageMode,
    rescanAll,
    accuracyPreset,
    concurrency,
    maxEdgePx,
    preferCachedThumbnails,
    minConfidence,
    enhanceContrast,
    psmMode,
  });

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchText.trim()), 200);
    return () => clearTimeout(timer);
  }, [searchText]);

  useEffect(() => {
    if (!showTuning) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowTuning(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showTuning]);

  const loadItems = useCallback(async () => {
    const mediaApi = window.galleryAPI?.media;
    if (!mediaApi) return;
    setLoading(true);
    try {
      const res = await mediaApi.query({
        driveId: activeDriveId,
        mediaType: 'image',
        ocrCategory: 'greeting',
        ocrTag: selectedTag ?? undefined,
        search: debouncedSearch || undefined,
        sortBy: 'takenAt',
        sortDir: 'desc',
        limit: 200,
        offset: 0,
      });
      setItems(res.items);
      setTotalCount(res.totalCount);
    } finally {
      setLoading(false);
    }
  }, [activeDriveId, selectedTag, debouncedSearch]);

  useEffect(() => {
    void loadItems();
  }, [loadItems, refreshToken]);

  const isScanning = scanProgress.status === 'scanning';
  const isPaused = scanProgress.status === 'paused';
  const isActiveScan = isScanning || isPaused;
  const modelsInstalled = modelStatus.status === 'installed';
  const isDownloadingModels = modelStatus.status === 'downloading';

  const scanPct =
    scanProgress.totalMedia > 0
      ? Math.round((scanProgress.scannedMedia / scanProgress.totalMedia) * 100)
      : 0;
  const modelPct =
    modelStatus.totalBytes > 0
      ? Math.min(100, Math.round((modelStatus.downloadedBytes / modelStatus.totalBytes) * 100))
      : 0;

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleTrashSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await onMoveToTrash(ids);
    setSelectedIds(new Set());
    setConfirmTrash(false);
    void loadItems();
  };

  const scopeLabel =
    activeDriveId === 'all' ? 'All Drives' : activeDriveName ?? activeDriveId;

  const allSelected = useMemo(
    () => items.length > 0 && items.every((it) => selectedIds.has(it.id)),
    [items, selectedIds]
  );

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-zinc-950">
      {/* Header */}
      <header className="px-6 py-4 border-b border-zinc-800/80 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100 flex items-center gap-2">
            <Gift className="w-5 h-5 text-amber-400" />
            Greetings (OCR)
          </h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Offline classification for greetings media (Birthday, Festivals &amp; Daily Wishes • {scopeLabel}) •{' '}
            <span className="text-zinc-200 tabular-nums">{counts.categories.greeting}</span> found
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Tuning panel toggle */}
          <button
            type="button"
            onClick={() => setShowTuning((v) => !v)}
            aria-expanded={showTuning}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
              showTuning
                ? 'bg-sky-500/20 text-sky-200 border-sky-500/40 font-medium'
                : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:bg-zinc-800'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
            <span>Speed &amp; Accuracy ({OCR_TUNING_PRESETS[accuracyPreset].label})</span>
          </button>

          {/* Language mode */}
          <select
            value={languageMode}
            disabled={isActiveScan}
            onChange={(e) => setLanguageMode(e.target.value as OcrLanguageMode)}
            aria-label="OCR language mode"
            className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-900 border border-zinc-800 text-zinc-200 focus:outline-none focus:border-sky-500/60 disabled:opacity-50 cursor-pointer"
          >
            <option value="eng+hin">English + Hindi</option>
            <option value="eng">English Only (faster)</option>
          </select>

          {/* Tray minimize button */}
          <button
            type="button"
            onClick={onMinimizeToTray}
            title="Minimize to system tray so OCR runs quietly in the background"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 text-sky-400" />
            <span>Run in Tray</span>
          </button>

          {/* Scan controls */}
          {modelsInstalled && !isActiveScan && (
            <>
              <button
                type="button"
                onClick={() => onStartScan(buildScanOptions(false))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Scan Unscanned</span>
              </button>
              <button
                type="button"
                title="Clears previous OCR results and runs a fresh scan"
                onClick={() => onStartScan(buildScanOptions(true))}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reset &amp; Rescan</span>
              </button>
            </>
          )}

          {isActiveScan && (
            <>
              {isPaused ? (
                <button
                  type="button"
                  onClick={onResumeScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>Resume OCR</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPauseScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause</span>
                </button>
              )}
              <button
                type="button"
                onClick={onStopScan}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 cursor-pointer"
              >
                <Square className="w-3 h-3" />
                <span>Stop</span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* OCR Speed Boost & Accuracy Tuning Popup Modal */}
      {showTuning && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="OCR Speed Boost and Accuracy Tuning"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowTuning(false);
          }}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-zinc-800/80 pb-4">
              <div>
                <h2 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
                  <Zap className="w-4 h-4 text-amber-400" />
                  OCR Speed Boost &amp; Accuracy Tuning
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Choose a preset or tune worker concurrency, resolution scale, contrast retry, and confidence cutoff.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTuning(false)}
                aria-label="Close OCR tuning settings"
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['fast', 'balanced', 'accurate'] as const).map((presetKey) => {
                const cfg = OCR_TUNING_PRESETS[presetKey];
                const active = accuracyPreset === presetKey;
                return (
                  <button
                    key={presetKey}
                    type="button"
                    disabled={isActiveScan}
                    title={cfg.desc}
                    onClick={() => applyPreset(presetKey)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] border transition-colors cursor-pointer disabled:opacity-50 ${
                      active
                        ? 'bg-sky-500/20 text-sky-200 border-sky-500/40 font-medium'
                        : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:bg-zinc-800'
                    }`}
                  >
                    {cfg.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              {/* Parallel Workers */}
              <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/90 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="ocr-workers" className="font-semibold text-zinc-100">
                    Parallel Workers
                  </label>
                  <span className="tabular-nums text-sky-300 font-semibold">
                    {concurrency}x
                  </span>
                </div>
                <input
                  id="ocr-workers"
                  type="range"
                  min={1}
                  max={8}
                  step={1}
                  disabled={isActiveScan}
                  value={concurrency}
                  onChange={(e) => setConcurrency(Number(e.target.value))}
                  className="min-w-0 w-full accent-sky-500 cursor-pointer"
                />
                <p className="text-[11px] text-zinc-400">
                  More threads boost throughput (~3–6x faster on multi-core CPUs).
                </p>
              </div>

              {/* Min Confidence Filter */}
              <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/90 p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="ocr-min-conf" className="font-semibold text-zinc-100">
                    Min Confidence
                  </label>
                  <span className="tabular-nums text-emerald-300 font-semibold">
                    {minConfidence}%
                  </span>
                </div>
                <input
                  id="ocr-min-conf"
                  type="range"
                  min={0}
                  max={75}
                  step={5}
                  disabled={isActiveScan}
                  value={minConfidence}
                  onChange={(e) => setMinConfidence(Number(e.target.value))}
                  className="min-w-0 w-full accent-emerald-500 cursor-pointer"
                />
                <p className="text-[11px] text-zinc-400">
                  Filters low-confidence texture hallucinations on nature photos.
                </p>
              </div>

              {/* Image Resolution & PSM */}
              <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/90 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ocr-edge-px" className="font-semibold text-zinc-100">
                    Max Resolution
                  </label>
                  <select
                    id="ocr-edge-px"
                    value={maxEdgePx}
                    disabled={isActiveScan}
                    onChange={(e) => setMaxEdgePx(Number(e.target.value))}
                    className="px-2 py-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-200 text-xs"
                  >
                    <option value={880}>880px (Fastest)</option>
                    <option value={1150}>1150px (Balanced)</option>
                    <option value={1800}>1800px (Crisp Docs)</option>
                  </select>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="ocr-psm-mode" className="font-semibold text-zinc-100">
                    Layout Mode
                  </label>
                  <select
                    id="ocr-psm-mode"
                    value={psmMode}
                    disabled={isActiveScan}
                    onChange={(e) => setPsmMode(e.target.value as '3' | '6' | '11')}
                    className="px-2 py-1 rounded bg-zinc-950 border border-zinc-800 text-zinc-200 text-xs"
                  >
                    <option value="3">Auto Layout</option>
                    <option value="6">Card / Block (Fast)</option>
                    <option value="11">Sparse Text</option>
                  </select>
                </div>
              </div>

              {/* Toggles */}
              <div className="rounded-xl bg-zinc-900/50 border border-zinc-800/90 p-3.5 space-y-2.5 flex flex-col justify-center">
                <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={preferCachedThumbnails}
                    disabled={isActiveScan}
                    onChange={(e) => setPreferCachedThumbnails(e.target.checked)}
                    className="accent-sky-500 cursor-pointer"
                  />
                  <span>Use Cached Thumbs (USB boost)</span>
                </label>
                <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enhanceContrast}
                    disabled={isActiveScan}
                    onChange={(e) => setEnhanceContrast(e.target.checked)}
                    className="accent-sky-500 cursor-pointer"
                  />
                  <span>Sharpen + Low-Conf Retry</span>
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-800/80 text-xs">
              <button
                type="button"
                disabled={isActiveScan}
                onClick={() => applyPreset('balanced')}
                className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer disabled:opacity-50"
              >
                Reset Balanced
              </button>
              <button
                type="button"
                onClick={() => setShowTuning(false)}
                className="px-4 py-1.5 rounded-lg font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Model download / status banner */}
      {!modelsInstalled ? (
        <div className="mx-6 mt-4 p-4 rounded-xl bg-zinc-900/80 border border-zinc-800 flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-sm font-medium text-zinc-100">
              Download Offline OCR Language Models (~2.9 MB)
            </h2>
            <p className="text-xs text-zinc-400">
              Downloads Tesseract <code className="text-zinc-300">eng.traineddata.gz</code> and{' '}
              <code className="text-zinc-300">hin.traineddata.gz</code> once into your local app data folder.
              All document, greeting, receipt, and ticket recognition runs 100% locally offline.
            </p>
            {modelStatus.status === 'error' && modelStatus.error && (
              <p className="text-xs text-rose-400">{modelStatus.error}</p>
            )}
            {isDownloadingModels && (
              <div className="pt-2 space-y-1">
                <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden w-72">
                  <div
                    className="h-full bg-sky-500 transition-all"
                    style={{ width: `${modelPct}%` }}
                  />
                </div>
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  Downloading {modelPct}% ({formatBytes(modelStatus.downloadedBytes)} /{' '}
                  {formatBytes(modelStatus.totalBytes)})
                </p>
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isDownloadingModels ? (
              <button
                type="button"
                onClick={onCancelModelDownload}
                className="px-3 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={onDownloadModels}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download OCR Models</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="mx-6 mt-3 px-3 py-1.5 rounded-lg bg-zinc-900/50 border border-zinc-800/70 flex items-center justify-between gap-3 text-[11px] text-zinc-400 shrink-0">
          <span>
            Offline Tesseract models installed (English + Hindi •{' '}
            {formatBytes(modelStatus.totalBytes)})
          </span>
          <button
            type="button"
            disabled={isActiveScan}
            onClick={onDeleteModels}
            className="text-zinc-500 hover:text-rose-400 disabled:opacity-40 cursor-pointer"
          >
            Remove models
          </button>
        </div>
      )}

      {/* Active background scan banner */}
      {isActiveScan && (
        <div className="mx-6 mt-3 p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 shrink-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-2 font-medium text-sky-200">
              {isScanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
              ) : (
                <Pause className="w-3.5 h-3.5 text-amber-400" />
              )}
              {isPaused ? 'Greetings Scan Paused' : 'Scanning photos for greetings in background worker'} •{' '}
              <span className="tabular-nums">
                {scanProgress.scannedMedia} / {scanProgress.totalMedia} ({scanPct}%)
              </span>
            </span>
            <span className="text-[11px] text-zinc-300 tabular-nums">
              {scanProgress.greetingsFound} greetings found
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-zinc-900 overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-all"
              style={{ width: `${scanPct}%` }}
            />
          </div>
          {scanProgress.currentPath && (
            <p className="text-[11px] text-zinc-400 truncate font-mono">
              {scanProgress.currentPath}
            </p>
          )}
        </div>
      )}

      {/* Greetings sub-type filter chips & Search */}
      <div className="px-6 pt-4 pb-3 border-b border-zinc-800/80 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setSelectedTag(null);
              setSelectedIds(new Set());
            }}
            className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer ${
              selectedTag === null
                ? 'bg-zinc-100 text-zinc-950 border-zinc-100 font-medium'
                : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
            }`}
          >
            All Greetings ({counts.categories.greeting})
          </button>
          {GREETING_SUBTYPE_TAGS.map((tag) => {
            const active = selectedTag === tag.id;
            const tagCount = counts.tags[tag.id] ?? 0;
            return (
              <button
                key={tag.id}
                type="button"
                onClick={() => {
                  setSelectedTag(active ? null : tag.id);
                  setSelectedIds(new Set());
                }}
                className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer ${
                  active
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 font-medium'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                }`}
              >
                {tag.label} ({tagCount})
              </button>
            );
          })}
        </div>

        {/* Search + Bulk actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-80 max-w-full">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter greetings by file name or tag (birthday, festival, wishes)..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500/60"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                aria-label="Clear OCR search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs">
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (allSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(new Set(items.map((it) => it.id)));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
              >
                {allSelected ? (
                  <SquareCheck className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-zinc-500" />
                )}
                <span>{allSelected ? 'Deselect All' : `Select All (${items.length})`}</span>
              </button>
            )}

            {selectedIds.size > 0 && (
              <button
                type="button"
                onClick={() => setConfirmTrash(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-medium cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Move {selectedIds.size} to Trash</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Results area */}
      <div className="flex-1 overflow-y-auto p-6">
        {loading && items.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-xs text-zinc-400 gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
            <span>Loading recognized items...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="max-w-lg mx-auto my-12 p-6 rounded-xl bg-zinc-900/50 border border-zinc-800/80 text-center space-y-2">
            <Gift className="w-8 h-8 text-zinc-600 mx-auto" />
            <h3 className="text-sm font-medium text-zinc-200">
              No greetings media detected yet
            </h3>
            <p className="text-xs text-zinc-400">
              {modelsInstalled
                ? 'Run "Scan Unscanned" above (or minimize to system tray) to find birthday, festival, and daily-wish greetings.'
                : 'Download the offline English + Hindi OCR models above to start scanning for greetings media.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {totalCount > items.length && (
              <p className="text-[11px] text-zinc-500">
                Showing {items.length} of {totalCount} matching items
              </p>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
              {items.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const categoryLabel = item.ocrCategory
                  ? OCR_CATEGORY_LABELS[item.ocrCategory]
                  : 'Classified';
                return (
                  <article
                    key={item.id}
                    className={`rounded-xl border bg-zinc-900/60 overflow-hidden flex flex-col transition-colors ${
                      isSelected
                        ? 'border-sky-500/70 ring-1 ring-sky-500/40'
                        : 'border-zinc-800/80 hover:border-zinc-700'
                    }`}
                  >
                    <div className="p-3 flex gap-3">
                      <div className="relative w-24 h-24 rounded-lg overflow-hidden bg-zinc-950 shrink-0 border border-zinc-800">
                        <button
                          type="button"
                          onClick={() => onOpenMedia(item.id)}
                          className="w-full h-full cursor-pointer block"
                          title="Open in Lightbox"
                        >
                          <img
                            src={`thumb://item/${item.id}`}
                            alt={item.fileName}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleSelect(item.id)}
                          aria-label={`Select ${item.fileName}`}
                          className={`absolute top-1.5 left-1.5 w-5 h-5 rounded flex items-center justify-center border cursor-pointer ${
                            isSelected
                              ? 'bg-sky-500 border-sky-400 text-white'
                              : 'bg-black/65 border-zinc-600 text-zinc-300 hover:border-zinc-400'
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                        </button>
                      </div>

                      <div className="min-w-0 flex-1 flex flex-col justify-between">
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenMedia(item.id)}
                              className="text-xs font-medium text-zinc-100 hover:text-sky-300 truncate text-left cursor-pointer"
                            >
                              {item.fileName}
                            </button>
                          </div>
                          <p className="text-[11px] text-zinc-500 mt-0.5 flex items-center gap-1 truncate">
                            <HardDrive className="w-3 h-3 shrink-0" />
                            <span>{formatDateTime(item.takenAt || item.modifiedAt)}</span>
                          </p>
                          <div className="flex flex-wrap items-center gap-1 mt-1.5">
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/25">
                              {categoryLabel}
                            </span>
                            {(item.ocrTags ?? []).map((tag) => (
                              <span
                                key={tag}
                                className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300"
                              >
                                {formatOcrTagLabel(tag)}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 mt-2">
                          <button
                            type="button"
                            onClick={() => onRevealInFolder(item.id)}
                            title="Reveal in folder"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-[11px] cursor-pointer"
                          >
                            <FolderOpen className="w-3 h-3" />
                            <span>Reveal</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Confirm Trash Modal */}
      {confirmTrash && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center">
          <div className="w-96 rounded-xl bg-zinc-900 border border-zinc-700 p-5 shadow-2xl space-y-3">
            <h3 className="text-sm font-semibold text-zinc-100">
              Move {selectedIds.size} selected photo(s) to Trash?
            </h3>
            <p className="text-xs text-zinc-400">
              Selected images will be moved safely to your system Recycle Bin / Trash.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmTrash(false)}
                className="px-3 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleTrashSelected()}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
