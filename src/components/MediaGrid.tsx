import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { HardDrive, RefreshCw, SearchX, Share2, Trash2, X } from 'lucide-react';
import type { MediaItem, ScanProgress, StorageDevice } from '../shared/types.ts';
import { formatDateHeader, getDayBucketKey } from '../utils/format.ts';
import { MediaTile } from './MediaTile.tsx';

interface MediaGridProps {
  items: MediaItem[];
  loading: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  groupByTimeline: boolean;
  tileSize: number;
  selectedIds: Set<number>;
  activeDrive: StorageDevice | null;
  activeDriveId: string | 'all';
  scanProgress?: ScanProgress;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onStartScan: () => void;
  onOpenItem: (item: MediaItem) => void;
  onToggleSelect: (id: number) => void;
  onClearSelection: () => void;
  onShareSelected?: () => void;
  onTrashSelected: () => void;
  onToggleFavorite: (id: number) => void;
}

type GridRow =
  | { type: 'header'; key: string; label: string; count: number }
  | { type: 'items'; key: string; items: MediaItem[] };

export function buildGridRows(
  items: MediaItem[],
  columns: number,
  groupByTimeline: boolean
): GridRow[] {
  const safeCols = Math.max(1, columns);
  const rows: GridRow[] = [];

  if (!groupByTimeline) {
    for (let i = 0; i < items.length; i += safeCols) {
      const slice = items.slice(i, i + safeCols);
      rows.push({
        type: 'items',
        key: `flat-${i}`,
        items: slice,
      });
    }
    return rows;
  }

  let currentBucketKey = '';
  let currentGroup: MediaItem[] = [];

  const flushGroup = () => {
    if (currentGroup.length === 0) return;
    const first = currentGroup[0];
    rows.push({
      type: 'header',
      key: `hdr-${currentBucketKey}`,
      label: formatDateHeader(first.takenAt),
      count: currentGroup.length,
    });
    for (let i = 0; i < currentGroup.length; i += safeCols) {
      rows.push({
        type: 'items',
        key: `grp-${currentBucketKey}-${i}`,
        items: currentGroup.slice(i, i + safeCols),
      });
    }
    currentGroup = [];
  };

  for (const item of items) {
    const bucket = getDayBucketKey(item.takenAt);
    if (bucket !== currentBucketKey) {
      flushGroup();
      currentBucketKey = bucket;
    }
    currentGroup.push(item);
  }
  flushGroup();

  return rows;
}

export function MediaGrid({
  items,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
  groupByTimeline,
  tileSize,
  selectedIds,
  activeDrive,
  activeDriveId,
  scanProgress,
  hasActiveFilters,
  onClearFilters,
  onStartScan,
  onOpenItem,
  onToggleSelect,
  onClearSelection,
  onShareSelected,
  onTrashSelected,
  onToggleFavorite,
}: MediaGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(960);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => setContainerWidth(el.clientWidth);
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const gap = 10;
  const horizontalPadding = 32;
  const usableWidth = Math.max(tileSize, containerWidth - horizontalPadding);
  const columns = Math.max(1, Math.floor((usableWidth + gap) / (tileSize + gap)));
  const computedTileSize = Math.floor(
    (usableWidth - gap * (columns - 1)) / columns
  );

  const rows = useMemo(
    () => buildGridRows(items, columns, groupByTimeline),
    [items, columns, groupByTimeline]
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (index) =>
      rows[index]?.type === 'header' ? 40 : computedTileSize + gap,
    overscan: 6,
  });

  const virtualItems = virtualizer.getVirtualItems();
  useEffect(() => {
    if (!hasMore || loadingMore || !onLoadMore || virtualItems.length === 0) return;
    const last = virtualItems[virtualItems.length - 1];
    if (last && last.index >= rows.length - 4) {
      onLoadMore();
    }
  }, [hasMore, loadingMore, onLoadMore, rows.length, virtualItems]);

  if (!loading && items.length === 0) {
    const isScanning = scanProgress?.status === 'scanning';
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
        {hasActiveFilters ? (
          <>
            <SearchX className="w-12 h-12 text-zinc-600 mb-3" />
            <h3 className="text-base font-semibold text-zinc-200">
              No matching media found
            </h3>
            <p className="text-xs text-zinc-500 mt-1 max-w-sm">
              Try clearing your search or folder filter, or switch to another storage device.
            </p>
            <button
              type="button"
              onClick={onClearFilters}
              className="mt-4 px-4 py-2 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100 cursor-pointer"
            >
              Clear Filters
            </button>
          </>
        ) : (
          <>
            <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mb-4">
              <HardDrive className="w-7 h-7 text-sky-400" />
            </div>
            <h3 className="text-base font-semibold text-zinc-100">
              {activeDriveId === 'all'
                ? 'No media indexed yet'
                : `${activeDrive?.name ?? 'This drive'} has not been scanned yet`}
            </h3>
            <p className="text-xs text-zinc-400 mt-1.5 max-w-md">
              {activeDriveId === 'all'
                ? 'Select a storage device from the sidebar or start a scan to discover photos and videos across your drives.'
                : 'Scan this storage device to index all photos and videos into your local gallery.'}
            </p>
            {activeDriveId !== 'all' && activeDrive?.isConnected && !isScanning && (
              <button
                type="button"
                onClick={onStartScan}
                className="mt-5 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                Scan {activeDrive.name}
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="relative flex-1 flex flex-col min-h-0">
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3">
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualItems.map((vRow) => {
            const row = rows[vRow.index];
            if (!row) return null;

            return (
              <div
                key={row.key}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${vRow.size}px`,
                  transform: `translateY(${vRow.start}px)`,
                }}
              >
                {row.type === 'header' ? (
                  <div className="h-full flex items-center gap-2 pt-2 pb-1">
                    <h3 className="text-xs font-semibold text-zinc-200 tracking-wide">
                      {row.label}
                    </h3>
                    <span className="text-[11px] text-zinc-500 tabular-nums">
                      ({row.count})
                    </span>
                  </div>
                ) : (
                  <div className="flex" style={{ gap: `${gap}px` }}>
                    {row.items.map((item) => (
                      <MediaTile
                        key={item.id}
                        item={item}
                        size={computedTileSize}
                        selected={selectedIds.has(item.id)}
                        onOpen={onOpenItem}
                        onToggleSelect={onToggleSelect}
                        onToggleFavorite={onToggleFavorite}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Multi-selection Action Bar */}
      {selectedIds.size > 0 && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-3 px-4 py-2.5 rounded-full bg-zinc-900/95 border border-zinc-700 shadow-2xl backdrop-blur-md">
          <span className="text-xs font-medium text-zinc-100 tabular-nums">
            {selectedIds.size} selected
          </span>
          <div className="h-4 w-px bg-zinc-700" />
          {onShareSelected && (
            <>
              <button
                type="button"
                onClick={onShareSelected}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
              <div className="h-4 w-px bg-zinc-700" />
            </>
          )}
          <button
            type="button"
            onClick={onTrashSelected}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Move to Trash
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            title="Clear selection"
            className="p-1 rounded-full text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
