import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Copy,
  ExternalLink,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  DuplicateGroup,
  DuplicateScanProgress,
  DuplicateScanResult,
  MediaItem,
} from '../shared/types.ts';
import { formatBytes, formatDateTime } from '../utils/format.ts';

type DuplicateTab = 'all' | 'exact' | 'similar';
type KeepRule = 'best' | 'oldest' | 'newest';

const GROUP_PAGE_SIZE = 20;
const CARDS_PER_GROUP_INITIAL = 12;

interface DuplicatesViewProps {
  activeDriveId: string | 'all';
  activeDriveName?: string;
  progress: DuplicateScanProgress;
  result: DuplicateScanResult;
  loadingGroups?: boolean;
  similarityThreshold: number;
  onSimilarityThresholdChange: (threshold: number) => void;
  onStartScan: (options: {
    driveId: string | 'all';
    includeSimilar: boolean;
    similarityThreshold: number;
  }) => void;
  onPauseScan: () => void;
  onResumeScan: () => void;
  onStopScan: () => void;
  onOpenMedia: (mediaId: number) => void;
  onRevealInFolder: (mediaId: number) => void;
  onMoveToTrash: (ids: number[]) => Promise<void>;
}

function chooseKeeperId(items: MediaItem[], rule: KeepRule): number {
  if (items.length === 0) return -1;
  const sorted = [...items].sort((a, b) => {
    if (rule === 'oldest') {
      return a.takenAt - b.takenAt || a.id - b.id;
    }
    if (rule === 'newest') {
      return b.takenAt - a.takenAt || b.id - a.id;
    }
    // 'best': highest resolution, then largest file size, then earliest takenAt
    const resA = (a.width ?? 0) * (a.height ?? 0);
    const resB = (b.width ?? 0) * (b.height ?? 0);
    if (resB !== resA) return resB - resA;
    if (b.sizeBytes !== a.sizeBytes) return b.sizeBytes - a.sizeBytes;
    return a.takenAt - b.takenAt || a.id - b.id;
  });
  return sorted[0].id;
}

function formatThresholdLabel(val: number): string {
  if (val <= 2) return `Strict (≤${val})`;
  if (val <= 6) return `Balanced (≤${val})`;
  return `Broad (≤${val})`;
}

export function DuplicatesView({
  activeDriveId,
  activeDriveName,
  progress,
  result,
  loadingGroups = false,
  similarityThreshold,
  onSimilarityThresholdChange,
  onStartScan,
  onPauseScan,
  onResumeScan,
  onStopScan,
  onOpenMedia,
  onRevealInFolder,
  onMoveToTrash,
}: DuplicatesViewProps) {
  const [tab, setTab] = useState<DuplicateTab>('all');
  const [scanAllDrives, setScanAllDrives] = useState(true);
  const [includeSimilar, setIncludeSimilar] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [visibleGroupLimit, setVisibleGroupLimit] = useState(GROUP_PAGE_SIZE);
  const [expandedGroupIds, setExpandedGroupIds] = useState<Set<string>>(() => new Set());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  const isScanning = progress.status === 'scanning';
  const isPaused = progress.status === 'paused';
  const isActive = isScanning || isPaused;

  const visibleGroups: DuplicateGroup[] = useMemo(() => {
    if (tab === 'exact') return result.exactGroups;
    if (tab === 'similar') return result.similarGroups;
    return [...result.exactGroups, ...result.similarGroups];
  }, [result.exactGroups, result.similarGroups, tab]);

  useEffect(() => {
    setVisibleGroupLimit(GROUP_PAGE_SIZE);
    setExpandedGroupIds(new Set());
  }, [tab, result]);

  const renderedGroups = useMemo(
    () => visibleGroups.slice(0, visibleGroupLimit),
    [visibleGroups, visibleGroupLimit]
  );
  const hasMoreGroups = visibleGroupLimit < visibleGroups.length;

  useEffect(() => {
    if (!hasMoreGroups || typeof IntersectionObserver === 'undefined') return;
    const target = loadMoreRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleGroupLimit((prev) =>
            Math.min(visibleGroups.length, prev + GROUP_PAGE_SIZE)
          );
        }
      },
      {
        root: scrollContainerRef.current,
        rootMargin: '400px 0px',
      }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMoreGroups, visibleGroups.length]);

  const keeperByGroupId = useMemo(() => {
    const map = new Map<string, number>();
    for (const grp of renderedGroups) {
      map.set(grp.id, chooseKeeperId(grp.items, 'best'));
    }
    return map;
  }, [renderedGroups]);

  const toggleExpandGroup = (groupId: string) => {
    setExpandedGroupIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const itemById = useMemo(() => {
    const map = new Map<number, MediaItem>();
    for (const grp of visibleGroups) {
      for (const m of grp.items) {
        map.set(m.id, m);
      }
    }
    return map;
  }, [visibleGroups]);

  const selectedReclaimBytes = useMemo(() => {
    let total = 0;
    for (const id of selectedIds) {
      total += itemById.get(id)?.sizeBytes ?? 0;
    }
    return total;
  }, [itemById, selectedIds]);

  const allItemsSelectedInAnyGroup = useMemo(
    () =>
      visibleGroups.some(
        (grp) => grp.items.length > 0 && grp.items.every((m) => selectedIds.has(m.id))
      ),
    [selectedIds, visibleGroups]
  );

  const handleAutoSelect = (rule: KeepRule) => {
    const next = new Set<number>();
    for (const grp of visibleGroups) {
      const keeperId = chooseKeeperId(grp.items, rule);
      for (const m of grp.items) {
        if (m.id !== keeperId) {
          next.add(m.id);
        }
      }
    }
    setSelectedIds(next);
  };

  const toggleItem = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmTrash = async () => {
    if (selectedIds.size === 0) return;
    setTrashing(true);
    try {
      const ids = [...selectedIds];
      await onMoveToTrash(ids);
      setSelectedIds(new Set());
      setConfirmTrash(false);
    } finally {
      setTrashing(false);
    }
  };

  const phaseLabel =
    progress.phase === 'exact-hashing'
      ? 'Hashing size collisions (SHA-256)...'
      : progress.phase === 'perceptual-hashing'
        ? 'Computing visual dHash...'
        : progress.phase === 'grouping'
          ? 'Clustering duplicate groups...'
          : 'Working...';

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-zinc-950">
      {/* Header */}
      <header className="px-5 py-4 border-b border-zinc-800/80 bg-zinc-950/90 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Copy className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Duplicate Utility</h2>
              <p className="text-xs text-zinc-400">
                {result.exactGroups.length} exact groups • {result.similarGroups.length}{' '}
                visually similar groups •{' '}
                <span className="text-amber-300 font-medium">
                  {formatBytes(result.totalReclaimableBytes)} reclaimable
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Scan Scope */}
            {activeDriveId !== 'all' && (
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scanAllDrives}
                  onChange={(e) => setScanAllDrives(e.target.checked)}
                  className="accent-sky-500 cursor-pointer"
                />
                <span>Compare across all drives ({activeDriveName ?? 'Drive'})</span>
              </label>
            )}

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSimilar}
                onChange={(e) => setIncludeSimilar(e.target.checked)}
                className="accent-sky-500 cursor-pointer"
              />
              <span>Visually similar</span>
            </label>

            {includeSimilar && (
              <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs">
                <span className="text-zinc-400">{formatThresholdLabel(similarityThreshold)}</span>
                <input
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  value={similarityThreshold}
                  onChange={(e) => onSimilarityThresholdChange(Number(e.target.value))}
                  aria-label="Visual similarity threshold"
                  className="w-20 accent-sky-500 cursor-pointer"
                />
              </div>
            )}

            {isActive ? (
              <div className="flex items-center gap-1.5">
                {isPaused ? (
                  <button
                    type="button"
                    onClick={onResumeScan}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Resume
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onPauseScan}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600/25 hover:bg-amber-600/35 text-amber-200 border border-amber-500/30 cursor-pointer"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause
                  </button>
                )}
                <button
                  type="button"
                  onClick={onStopScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/30 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() =>
                  onStartScan({
                    driveId: scanAllDrives ? 'all' : activeDriveId,
                    includeSimilar,
                    similarityThreshold,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Scan Duplicates
              </button>
            )}
          </div>
        </div>

        {/* Live Scan Progress */}
        {isActive && (
          <div className="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 text-zinc-200 font-medium">
                {isScanning && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />}
                {isPaused ? 'Duplicate scan paused' : phaseLabel}
              </span>
              <span className="text-zinc-400 tabular-nums">
                {progress.processed} / {progress.totalCandidates}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden">
              <div
                className="h-full bg-sky-500 transition-all"
                style={{
                  width: `${
                    progress.totalCandidates > 0
                      ? Math.min(
                          100,
                          Math.round((progress.processed / progress.totalCandidates) * 100)
                        )
                      : 0
                  }%`,
                }}
              />
            </div>
            {progress.currentPath && (
              <div className="text-[11px] text-zinc-500 truncate">{progress.currentPath}</div>
            )}
          </div>
        )}

        {/* Tabs & Smart Cleanup Actions */}
        {(result.exactGroups.length > 0 || result.similarGroups.length > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-xs">
              {(
                [
                  {
                    id: 'all',
                    label: `All (${result.exactGroups.length + result.similarGroups.length})`,
                  },
                  { id: 'exact', label: `Exact Copies (${result.exactGroups.length})` },
                  {
                    id: 'similar',
                    label: `Visually Similar (${result.similarGroups.length})`,
                  },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${
                    tab === item.id
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap text-xs">
              <button
                type="button"
                onClick={() => handleAutoSelect('best')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                Auto-Select (Keep Best)
              </button>
              <button
                type="button"
                onClick={() => handleAutoSelect('oldest')}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
              >
                Keep Oldest
              </button>
              <button
                type="button"
                onClick={() => handleAutoSelect('newest')}
                className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
              >
                Keep Newest
              </button>
              {selectedIds.size > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 border border-zinc-800 cursor-pointer"
                  >
                    Clear ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmTrash(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Move {selectedIds.size} to Trash ({formatBytes(selectedReclaimBytes)})
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Groups List */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto p-5 space-y-5">
        {allItemsSelectedInAnyGroup && (
          <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              Warning: every copy in at least one group is currently selected for Trash. Uncheck
              one copy if you want to keep an original.
            </span>
          </div>
        )}

        {loadingGroups && visibleGroups.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center p-8 gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
            <p className="text-xs text-zinc-400">Clustering duplicate groups...</p>
          </div>
        ) : visibleGroups.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center text-center p-8">
            <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mb-4">
              <Copy className="w-8 h-8 text-zinc-500" />
            </div>
            <h3 className="text-base font-semibold text-zinc-200 mb-1.5">
              {progress.status === 'completed'
                ? 'No Duplicates Found'
                : 'Ready to Find Duplicate Media'}
            </h3>
            <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
              Detects exact binary copies via size pre-filtering + SHA-256 AND visually similar
              recompressed or burst photos via 64-bit perceptual dHash. Deletions go safely to your
              OS Trash.
            </p>
          </div>
        ) : (
          <>
            {renderedGroups.map((group) => {
              const keeperId = keeperByGroupId.get(group.id) ?? -1;
              const isGroupExpanded = expandedGroupIds.has(group.id);
              const displayItems =
                isGroupExpanded || group.items.length <= CARDS_PER_GROUP_INITIAL
                  ? group.items
                  : group.items.slice(0, CARDS_PER_GROUP_INITIAL);
              const hiddenCardCount = group.items.length - displayItems.length;

              return (
                <section
                  key={group.id}
                  className="rounded-xl bg-zinc-900/70 border border-zinc-800 overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-zinc-900 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                          group.kind === 'exact'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {group.kind === 'exact'
                          ? 'Exact Copy (100%)'
                          : `Visually Similar (${group.similarityPct}%)`}
                      </span>
                      <span className="text-xs text-zinc-300 tabular-nums">
                        {group.items.length} files
                      </span>
                    </div>
                    <span className="text-xs text-zinc-400 tabular-nums">
                      {formatBytes(group.reclaimableBytes)} reclaimable
                    </span>
                  </div>

                  <div className="p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                    {displayItems.map((item) => {
                      const isChecked = selectedIds.has(item.id);
                      const isRecommendedKeep = item.id === keeperId;
                      return (
                        <div
                          key={item.id}
                          className={`rounded-lg border overflow-hidden flex flex-col transition-colors ${
                            isChecked
                              ? 'bg-rose-950/20 border-rose-500/60'
                              : isRecommendedKeep
                                ? 'bg-zinc-950 border-emerald-500/40'
                                : 'bg-zinc-950 border-zinc-800'
                          }`}
                        >
                          <div className="relative aspect-[4/3] bg-zinc-900 group">
                            <button
                              type="button"
                              onClick={() => onOpenMedia(item.id)}
                              className="w-full h-full cursor-pointer block overflow-hidden"
                              title="Preview in Lightbox"
                            >
                              <img
                                src={`thumb://item/${item.id}`}
                                alt={item.fileName}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                loading="lazy"
                                decoding="async"
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => toggleItem(item.id)}
                              aria-label={`Select duplicate ${item.fileName}`}
                              className={`absolute top-2 left-2 px-2 py-1 rounded-md text-[11px] font-medium inline-flex items-center gap-1 shadow cursor-pointer ${
                                isChecked
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-black/75 text-zinc-200 border border-zinc-700 hover:bg-black'
                              }`}
                            >
                              <CheckSquare className="w-3 h-3" />
                              {isChecked ? 'Selected for Trash' : 'Select'}
                            </button>

                            {isRecommendedKeep && !isChecked && (
                              <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-600/90 text-white shadow">
                                Best / Keep
                              </span>
                            )}
                          </div>

                          <div className="p-2.5 text-xs space-y-1 flex-1 flex flex-col justify-between">
                            <div className="space-y-0.5 min-w-0">
                              <div className="font-medium text-zinc-100 truncate" title={item.fileName}>
                                {item.fileName}
                              </div>
                              <div
                                className="text-[11px] text-zinc-400 truncate inline-flex items-center gap-1 w-full"
                                title={item.folderPath}
                              >
                                <FolderOpen className="w-3 h-3 shrink-0 text-zinc-500" />
                                <span className="truncate">{item.folderPath}</span>
                              </div>
                            </div>

                            <div className="pt-1.5 border-t border-zinc-800/80 flex items-center justify-between gap-2 text-[11px] text-zinc-400 tabular-nums">
                              <span>
                                {item.width && item.height ? `${item.width}×${item.height} • ` : ''}
                                {formatBytes(item.sizeBytes)}
                              </span>
                              <button
                                type="button"
                                onClick={() => onRevealInFolder(item.id)}
                                className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 cursor-pointer shrink-0"
                                title="Show file in Explorer / Finder"
                              >
                                <ExternalLink className="w-3 h-3" />
                                Reveal
                              </button>
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              {formatDateTime(item.takenAt)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {hiddenCardCount > 0 && (
                    <div className="px-4 py-2 border-t border-zinc-800/70 bg-zinc-950/60 flex justify-center">
                      <button
                        type="button"
                        onClick={() => toggleExpandGroup(group.id)}
                        className="text-xs text-sky-400 hover:text-sky-300 font-medium cursor-pointer"
                      >
                        Show all {group.items.length} files (+{hiddenCardCount} hidden)
                      </button>
                    </div>
                  )}
                </section>
              );
            })}

            {hasMoreGroups && (
              <div ref={loadMoreRef} className="py-3 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleGroupLimit((prev) =>
                      Math.min(visibleGroups.length, prev + GROUP_PAGE_SIZE)
                    )
                  }
                  className="px-4 py-2 rounded-lg text-xs font-medium bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-800 cursor-pointer"
                >
                  Show next {Math.min(GROUP_PAGE_SIZE, visibleGroups.length - visibleGroupLimit)}{' '}
                  groups ({visibleGroups.length - visibleGroupLimit} remaining)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Safe Trash Confirmation Overlay */}
      {confirmTrash && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center">
          <div className="w-96 rounded-xl bg-zinc-900 border border-zinc-700 p-5 shadow-2xl space-y-3">
            <h4 className="text-sm font-semibold text-zinc-100">
              Move {selectedIds.size} duplicate file(s) to Trash?
            </h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              This will move the selected copies ({formatBytes(selectedReclaimBytes)}) to your
              system Recycle Bin / Trash so they can still be restored if needed.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={trashing}
                onClick={() => setConfirmTrash(false)}
                className="px-3 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={trashing}
                onClick={() => void handleConfirmTrash()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                {trashing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
