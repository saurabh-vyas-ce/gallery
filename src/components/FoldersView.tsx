import { useMemo, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  HardDrive,
  Search,
} from 'lucide-react';
import type {
  FolderCardInfo,
  FolderContentsResult,
  MediaItem,
  ScanProgress,
  StorageDevice,
} from '../shared/types.ts';
import { formatBytes } from '../utils/format.ts';
import { MediaGrid } from './MediaGrid.tsx';

interface FoldersViewProps {
  activeDrive: StorageDevice | null;
  activeDriveId: string | 'all';
  contents: FolderContentsResult;
  includeSubfolders: boolean;
  onToggleIncludeSubfolders: () => void;
  onNavigateFolder: (folderPath: string | null) => void;
  items: MediaItem[];
  loading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  tileSize: number;
  groupByTimeline: boolean;
  selectedIds: Set<number>;
  scanProgress?: ScanProgress;
  onStartScan: () => void;
  onOpenItem: (item: MediaItem) => void;
  onToggleSelect: (id: number) => void;
  onClearSelection: () => void;
  onShareSelected?: () => void;
  onTrashSelected: () => void;
  onToggleFavorite: (id: number) => void;
}

function MosaicTile({
  id,
  alt = '',
  className,
  fallbackIconClass = 'w-4 h-4 text-zinc-700',
}: {
  id: number;
  alt?: string;
  className: string;
  fallbackIconClass?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-zinc-900/90">
        <Folder className={fallbackIconClass} />
      </div>
    );
  }

  return (
    <img
      src={`thumb://item/${id}`}
      alt={alt}
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
    />
  );
}

function FolderThumbMosaic({ card }: { card: FolderCardInfo }) {
  const ids = card.coverMediaIds.slice(0, 4);
  if (ids.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-zinc-900">
        <Folder className="w-10 h-10 text-zinc-600" />
      </div>
    );
  }
  if (ids.length === 1) {
    return (
      <MosaicTile
        id={ids[0]}
        alt={card.name}
        fallbackIconClass="w-9 h-9 text-zinc-600"
        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
      />
    );
  }
  return (
    <div className="w-full h-full grid grid-cols-2 grid-rows-2 gap-0.5 bg-zinc-950">
      {[0, 1, 2, 3].map((idx) => {
        const id = ids[idx];
        return id != null ? (
          <MosaicTile
            key={`slot-${idx}-${id}`}
            id={id}
            className="w-full h-full object-cover"
          />
        ) : (
          <div key={`slot-${idx}`} className="w-full h-full bg-zinc-900/70" />
        );
      })}
    </div>
  );
}

export function FoldersView({
  activeDrive,
  activeDriveId,
  contents,
  includeSubfolders,
  onToggleIncludeSubfolders,
  onNavigateFolder,
  items,
  loading,
  hasMore,
  loadingMore,
  onLoadMore,
  tileSize,
  groupByTimeline,
  selectedIds,
  scanProgress,
  onStartScan,
  onOpenItem,
  onToggleSelect,
  onClearSelection,
  onShareSelected,
  onTrashSelected,
  onToggleFavorite,
}: FoldersViewProps) {
  const [folderFilter, setFolderFilter] = useState('');
  const [subfoldersExpanded, setSubfoldersExpanded] = useState(true);
  const [showAllSubfolders, setShowAllSubfolders] = useState(false);

  const visibleSubfolders = useMemo(() => {
    const q = folderFilter.trim().toLowerCase();
    if (!q) return contents.subfolders;
    return contents.subfolders.filter((f) => f.name.toLowerCase().includes(q));
  }, [contents.subfolders, folderFilter]);

  const canGoUp = contents.breadcrumbs.length > 1;
  const parentBreadcrumb = canGoUp
    ? contents.breadcrumbs[contents.breadcrumbs.length - 2]
    : null;

  const isRootOverview = contents.currentPath === null && items.length === 0;
  const hasCollapsedOverflow =
    !isRootOverview &&
    !showAllSubfolders &&
    folderFilter.trim() === '' &&
    visibleSubfolders.length > 6;
  const displayedSubfolders = hasCollapsedOverflow
    ? visibleSubfolders.slice(0, 6)
    : visibleSubfolders;

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-zinc-950">
      {/* Breadcrumb & Controls Header */}
      <header className="px-5 py-3 border-b border-zinc-800/80 bg-zinc-950/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
            <FolderOpen className="w-4 h-4 text-sky-400" />
          </div>

          {canGoUp && (
            <button
              type="button"
              onClick={() =>
                onNavigateFolder(parentBreadcrumb?.path ? parentBreadcrumb.path : null)
              }
              title="Go up one folder"
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 cursor-pointer shrink-0"
              aria-label="Up one folder"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Breadcrumbs */}
          <nav aria-label="Folder breadcrumbs" className="flex items-center gap-1 flex-wrap text-xs">
            {contents.breadcrumbs.map((crumb, idx) => {
              const isLast = idx === contents.breadcrumbs.length - 1;
              return (
                <div key={`${crumb.path}-${idx}`} className="flex items-center gap-1">
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-zinc-600 shrink-0" />}
                  <button
                    type="button"
                    onClick={() => onNavigateFolder(crumb.path ? crumb.path : null)}
                    disabled={isLast}
                    className={`px-2 py-1 rounded-md truncate max-w-[200px] transition-colors ${
                      isLast
                        ? 'text-zinc-100 font-semibold bg-zinc-800/70 cursor-default'
                        : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer'
                    }`}
                    title={crumb.path || crumb.name}
                  >
                    {idx === 0 && activeDriveId === 'all' && !crumb.path ? (
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="w-3 h-3 text-sky-400" />
                        {crumb.name}
                      </span>
                    ) : (
                      crumb.name
                    )}
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {contents.subfolders.length > 0 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={folderFilter}
                onChange={(e) => setFolderFilter(e.target.value)}
                placeholder="Filter folders..."
                className="w-44 pl-8 pr-3 py-1.5 text-xs rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500/60"
              />
            </div>
          )}

          {contents.currentPath !== null && (
            <label className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={onToggleIncludeSubfolders}
                className="accent-sky-500 rounded cursor-pointer"
              />
              <span>Include subfolders</span>
            </label>
          )}
        </div>
      </header>

      {/* Subfolders Strip / Full Card Grid */}
      {contents.subfolders.length > 0 && (
        <section
          className={
            isRootOverview
              ? 'flex-1 overflow-y-auto p-5'
              : 'border-b border-zinc-800/80 bg-zinc-950/60 px-5 py-3 shrink-0'
          }
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <button
              type="button"
              onClick={() => setSubfoldersExpanded((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {!isRootOverview && (
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${
                    subfoldersExpanded ? '' : '-rotate-90'
                  }`}
                />
              )}
              Folders ({visibleSubfolders.length})
            </button>

            {!isRootOverview &&
              subfoldersExpanded &&
              folderFilter.trim() === '' &&
              visibleSubfolders.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllSubfolders((v) => !v)}
                  className="text-[11px] font-medium text-sky-400 hover:text-sky-300 cursor-pointer"
                >
                  {showAllSubfolders
                    ? 'Show single row'
                    : `Show all ${visibleSubfolders.length} folders`}
                </button>
              )}
          </div>

          {(isRootOverview || subfoldersExpanded) && (
            <div
              className={`grid gap-3 ${
                isRootOverview
                  ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6'
                  : `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7 ${
                      showAllSubfolders ? 'max-h-80 overflow-y-auto pr-1 pb-1' : ''
                    }`
              }`}
            >
              {displayedSubfolders.map((folder) => (
                <button
                  key={folder.path}
                  type="button"
                  onClick={() => {
                    setFolderFilter('');
                    onNavigateFolder(folder.path);
                  }}
                  title={folder.path}
                  className="group rounded-xl bg-zinc-900/85 border border-zinc-800 hover:border-sky-500/60 overflow-hidden text-left flex flex-col transition-colors cursor-pointer"
                >
                  <div
                    className={`w-full overflow-hidden bg-zinc-900 ${
                      isRootOverview ? 'aspect-[4/3]' : 'aspect-[16/10]'
                    }`}
                  >
                    <FolderThumbMosaic card={folder} />
                  </div>
                  <div className="px-2.5 py-2 space-y-1 min-w-0">
                    <div className="text-xs font-medium text-zinc-100 truncate">
                      {folder.name}
                    </div>
                    <div className="text-[11px] text-zinc-400 flex items-center justify-between gap-2 tabular-nums">
                      <span className="truncate whitespace-nowrap">
                        {folder.totalCount.toLocaleString()} items
                      </span>
                      <span className="shrink-0 whitespace-nowrap text-zinc-500">
                        {formatBytes(folder.totalBytes)}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Direct Media Grid (or Empty State if Root without files) */}
      {!isRootOverview && (
        <MediaGrid
          items={items}
          loading={loading}
          hasMore={hasMore}
          loadingMore={loadingMore}
          onLoadMore={onLoadMore}
          groupByTimeline={groupByTimeline}
          tileSize={tileSize}
          selectedIds={selectedIds}
          activeDrive={activeDrive}
          activeDriveId={activeDriveId}
          scanProgress={scanProgress}
          hasActiveFilters={false}
          onClearFilters={() => onNavigateFolder(null)}
          onStartScan={onStartScan}
          onOpenItem={onOpenItem}
          onToggleSelect={onToggleSelect}
          onClearSelection={onClearSelection}
          onShareSelected={onShareSelected}
          onTrashSelected={onTrashSelected}
          onToggleFavorite={onToggleFavorite}
        />
      )}
    </div>
  );
}
