import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Film,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe2,
  HardDrive,
  Heart,
  Image as ImageIcon,
  Layers,
  Loader2,
  MemoryStick,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  ScanFace,
  Share2,
  Trash2,
  Usb,
  Users,
  WifiOff,
} from 'lucide-react';
import type {
  FaceScanProgress,
  FolderNode,
  OcrScanProgress,
  PersonProfile,
  ScanProgress,
  StorageDevice,
} from '../shared/types.ts';
import { formatBytes } from '../utils/format.ts';

export type LibraryNav =
  | 'all'
  | 'photos'
  | 'videos'
  | 'favorites'
  | 'people'
  | 'map'
  | 'folders'
  | 'duplicates'
  | 'ocr'
  | 'share';

interface SidebarProps {
  drives: StorageDevice[];
  activeDriveId: string | 'all';
  onSelectDrive: (driveId: string | 'all') => void;
  onAddCustomFolder: () => void;
  onRemoveCustomFolder: (driveId: string) => void;
  activeNav: LibraryNav;
  onSelectNav: (nav: LibraryNav) => void;
  folders: FolderNode[];
  selectedFolder: string | null;
  onSelectFolder: (folderPath: string | null) => void;
  scanProgressByDrive: Record<string, ScanProgress>;
  people?: PersonProfile[];
  selectedPersonId?: number | null;
  selectedPersonIds?: number[];
  onSelectPerson?: (personId: number | null) => void;
  faceScanProgress?: FaceScanProgress;
  ocrScanProgress?: OcrScanProgress;
  ocrTotalWithText?: number;
  lanSharingActive?: boolean;
  lanPendingOffersCount?: number;
}

function DriveIcon({ kind, busType }: { kind: StorageDevice['kind']; busType?: string }) {
  if (kind === 'external') return <Usb className="w-4 h-4 text-sky-400 shrink-0" />;
  if (kind === 'removable') {
    return busType === 'SD' || busType === 'MMC' ? (
      <MemoryStick className="w-4 h-4 text-amber-400 shrink-0" />
    ) : (
      <Usb className="w-4 h-4 text-amber-400 shrink-0" />
    );
  }
  if (kind === 'network') return <Network className="w-4 h-4 text-violet-400 shrink-0" />;
  if (kind === 'custom') return <Folder className="w-4 h-4 text-emerald-400 shrink-0" />;
  return <HardDrive className="w-4 h-4 text-zinc-300 shrink-0" />;
}

function FolderTreeItem({
  node,
  depth,
  selectedFolder,
  onSelectFolder,
}: {
  node: FolderNode;
  depth: number;
  selectedFolder: string | null;
  onSelectFolder: (folderPath: string | null) => void;
}) {
  const [expanded, setExpanded] = useState(depth < 1);
  const hasChildren = node.children.length > 0;
  const isSelected = selectedFolder === node.path;

  return (
    <div>
      <button
        type="button"
        onClick={() => onSelectFolder(isSelected ? null : node.path)}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        className={`w-full flex items-center gap-1.5 pr-2 py-1.5 text-left text-xs rounded-md transition-colors ${isSelected
            ? 'bg-sky-500/20 text-sky-200 font-medium'
            : 'text-zinc-300 hover:bg-zinc-800/70'
          }`}
      >
        <span
          role="button"
          tabIndex={-1}
          onClick={(e) => {
            if (!hasChildren) return;
            e.stopPropagation();
            setExpanded((v) => !v);
          }}
          className={`p-0.5 rounded hover:bg-zinc-700/60 ${hasChildren ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
        >
          {expanded ? (
            <ChevronDown className="w-3 h-3 text-zinc-400" />
          ) : (
            <ChevronRight className="w-3 h-3 text-zinc-400" />
          )}
        </span>
        {isSelected ? (
          <FolderOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        ) : (
          <Folder className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
        )}
        <span className="truncate flex-1" title={node.path}>
          {node.name}
        </span>
        {node.count > 0 && (
          <span className="text-[10px] text-zinc-500 tabular-nums shrink-0">
            {node.count}
          </span>
        )}
      </button>

      {expanded && hasChildren && (
        <div className="mt-0.5">
          {node.children.map((child) => (
            <FolderTreeItem
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedFolder={selectedFolder}
              onSelectFolder={onSelectFolder}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const LIBRARY_NAV_ITEMS: Array<{
  id: LibraryNav;
  label: string;
  icon: typeof Layers;
}> = [
  { id: 'all', label: 'All Media', icon: Layers },
  { id: 'photos', label: 'Photos', icon: ImageIcon },
  { id: 'videos', label: 'Videos', icon: Film },
  { id: 'favorites', label: 'Favorites', icon: Heart },
  { id: 'folders', label: 'Folders', icon: FolderOpen },
  { id: 'people', label: 'People & Faces', icon: Users },
  { id: 'ocr', label: 'Greetings', icon: FileText },
  { id: 'map', label: 'Map & Places', icon: Globe2 },
  { id: 'duplicates', label: 'Duplicates', icon: Copy },
  { id: 'share', label: 'Network Share', icon: Share2 },
];

const SIDEBAR_COLLAPSED_KEY = 'gallery:sidebar-collapsed';

function readInitialCollapsed(): boolean {
  try {
    return window.localStorage?.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function Sidebar({
  drives,
  activeDriveId,
  onSelectDrive,
  onAddCustomFolder,
  onRemoveCustomFolder,
  activeNav,
  onSelectNav,
  folders,
  selectedFolder,
  onSelectFolder,
  scanProgressByDrive,
  people = [],
  selectedPersonId = null,
  selectedPersonIds,
  onSelectPerson,
  faceScanProgress,
  ocrScanProgress,
  ocrTotalWithText = 0,
  lanSharingActive = false,
  lanPendingOffersCount = 0,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<boolean>(readInitialCollapsed);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const totalMediaAllDrives = drives.reduce((sum, d) => sum + d.mediaCount, 0);
  const namedPeople = people.filter((p) => p.isNamed);
  const effectivePersonIds =
    selectedPersonIds ?? (selectedPersonId != null ? [selectedPersonId] : []);
  const faceScanning =
    faceScanProgress?.status === 'scanning' ||
    faceScanProgress?.status === 'paused';
  const ocrScanning =
    ocrScanProgress?.status === 'scanning' ||
    ocrScanProgress?.status === 'paused';

  if (collapsed) {
    return (
      <aside
        aria-label="Sidebar collapsed"
        className="w-14 shrink-0 border-r border-zinc-800/80 bg-zinc-950 flex flex-col items-center h-full select-none transition-[width] duration-200"
      >
        <div className="w-full py-2.5 px-2 border-b border-zinc-800/80 flex justify-center">
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 w-full overflow-y-auto py-3 px-1.5 flex flex-col items-center gap-4">
          {/* Compact Storage Devices Rail */}
          <div className="flex flex-col items-center gap-1 w-full">
            <button
              type="button"
              onClick={() => onSelectDrive('all')}
              title={`All Drives (${totalMediaAllDrives.toLocaleString()})`}
              aria-label="All Drives"
              className={`w-10 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                activeDriveId === 'all'
                  ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100'
              }`}
            >
              <Layers className="w-4 h-4 text-sky-400" />
            </button>

            {drives.map((drive) => {
              const isSelected = activeDriveId === drive.id;
              const progress = scanProgressByDrive[drive.id];
              const isScanning =
                progress?.status === 'scanning' || progress?.status === 'paused';
              return (
                <button
                  key={drive.id}
                  type="button"
                  onClick={() => onSelectDrive(drive.id)}
                  title={`${drive.name} (${drive.mountPath}) • ${drive.mediaCount.toLocaleString()}`}
                  aria-label={drive.name}
                  className={`relative w-10 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-zinc-800/90 ring-1 ring-sky-500/50 text-zinc-100'
                      : 'text-zinc-400 hover:bg-zinc-900'
                  }`}
                >
                  <DriveIcon kind={drive.kind} busType={drive.busType} />
                  {isScanning && (
                    <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                  )}
                </button>
              );
            })}

            <button
              type="button"
              onClick={onAddCustomFolder}
              title="Add custom folder"
              aria-label="Add custom folder"
              className="w-10 h-8 rounded-lg flex items-center justify-center text-sky-400 hover:bg-zinc-900 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
          </div>

          <div className="w-6 h-px bg-zinc-800 shrink-0" />

          {/* Compact Library Rail */}
          <div className="flex flex-col items-center gap-1 w-full">
            {LIBRARY_NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active =
                activeNav === id &&
                (id === 'folders' || selectedFolder === null) &&
                effectivePersonIds.length === 0;
              const isScanningBadge =
                (id === 'people' && faceScanning) ||
                (id === 'ocr' && ocrScanning) ||
                (id === 'share' && (lanSharingActive || lanPendingOffersCount > 0));
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSelectNav(id);
                    onSelectFolder(null);
                    onSelectPerson?.(null);
                  }}
                  title={label}
                  aria-label={label}
                  className={`relative w-10 h-9 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                    active
                      ? 'bg-zinc-800 text-zinc-100'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${
                      id === 'favorites' && active
                        ? 'text-rose-400 fill-rose-400'
                        : id === 'people' && active
                          ? 'text-sky-400'
                          : ''
                    }`}
                  />
                  {isScanningBadge && (
                    <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Sidebar expanded"
      className="w-72 shrink-0 border-r border-zinc-800/80 bg-zinc-950 flex flex-col h-full select-none transition-[width] duration-200"
    >
      <div className="px-3 py-2 border-b border-zinc-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-md bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-sm">
            <ImageIcon className="w-3.5 h-3.5 text-white" />
          </div>
          <span className="text-xs font-semibold tracking-tight text-zinc-200">
            Gallery
          </span>
        </div>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
        >
          <PanelLeftClose className="w-4 h-4" />
        </button>
      </div>
      {/* <div className="px-4 py-3.5 border-b border-zinc-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center shadow-sm">
            <ImageIcon className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-semibold tracking-tight text-zinc-100 leading-none">
              Gallery
            </h1>
            <p className="text-[10px] text-zinc-500 mt-0.5">Multi-Drive Media</p>
          </div>
        </div>
      </div> */}

      <div className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {/* Storage Devices Switcher */}
        <section>
          <div className="px-2 mb-2 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Storage Devices
            </h2>
            <button
              type="button"
              onClick={onAddCustomFolder}
              title="Add custom folder"
              className="text-[11px] text-sky-400 hover:text-sky-300 flex items-center gap-1 font-medium cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              Add Folder
            </button>
          </div>

          <div className="space-y-1">
            <button
              type="button"
              onClick={() => onSelectDrive('all')}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${activeDriveId === 'all'
                  ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
                  : 'text-zinc-300 hover:bg-zinc-900'
                }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Layers className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="font-medium truncate">All Drives</span>
              </span>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {totalMediaAllDrives.toLocaleString()}
              </span>
            </button>

            {drives.map((drive) => {
              const isSelected = activeDriveId === drive.id;
              const progress = scanProgressByDrive[drive.id];
              const isScanning =
                progress?.status === 'scanning' || progress?.status === 'paused';
              const usedBytes = Math.max(0, drive.totalBytes - drive.freeBytes);
              const usedPct =
                drive.totalBytes > 0
                  ? Math.min(100, Math.round((usedBytes / drive.totalBytes) * 100))
                  : 0;

              return (
                <div
                  key={drive.id}
                  className={`group relative rounded-lg transition-colors ${isSelected
                      ? 'bg-zinc-800/90 ring-1 ring-sky-500/50'
                      : 'hover:bg-zinc-900/90'
                    }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectDrive(drive.id)}
                    className="w-full text-left px-2.5 py-2 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <DriveIcon kind={drive.kind} busType={drive.busType} />
                        <span
                          className={`text-xs font-medium truncate ${drive.isConnected ? 'text-zinc-100' : 'text-zinc-500'
                            }`}
                          title={`${drive.name} (${drive.mountPath})`}
                        >
                          {drive.name}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isScanning && (
                          <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                        )}
                        {!drive.isConnected && (
                          <span
                            title="Disconnected"
                            className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400"
                          >
                            <WifiOff className="w-2.5 h-2.5" />
                            Offline
                          </span>
                        )}
                        <span className="text-[11px] text-zinc-400 tabular-nums">
                          {drive.mediaCount.toLocaleString()}
                        </span>
                      </div>
                    </div>

                    <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-500">
                      <span className="truncate max-w-[140px]" title={drive.mountPath}>
                        {drive.mountPath}
                      </span>
                      <span className="uppercase tracking-wide">
                        {drive.kind === 'external'
                          ? drive.busType || 'External'
                          : drive.kind === 'removable'
                            ? 'Removable'
                            : drive.kind === 'custom'
                              ? 'Folder'
                              : drive.busType || 'Internal'}
                      </span>
                    </div>

                    {drive.totalBytes > 0 && (
                      <div className="mt-1.5">
                        <div className="h-1 w-full rounded-full bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${usedPct > 90
                                ? 'bg-rose-500'
                                : drive.kind === 'external'
                                  ? 'bg-sky-500'
                                  : 'bg-zinc-400'
                              }`}
                            style={{ width: `${usedPct}%` }}
                          />
                        </div>
                        <div className="mt-0.5 text-[10px] text-zinc-500 flex justify-between tabular-nums">
                          <span>{formatBytes(drive.freeBytes)} free</span>
                          <span>{formatBytes(drive.totalBytes)}</span>
                        </div>
                      </div>
                    )}
                  </button>

                  {drive.kind === 'custom' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveCustomFolder(drive.id);
                      }}
                      title="Remove custom folder from library"
                      className="opacity-0 group-hover:opacity-100 absolute right-1.5 top-1.5 p-1 rounded bg-zinc-900/90 text-zinc-400 hover:text-rose-400 transition-opacity cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Library Filters */}
        <section>
          <h2 className="px-2 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Library
          </h2>
          <div className="space-y-0.5">
            {LIBRARY_NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active =
                activeNav === id &&
                (id === 'folders' || selectedFolder === null) &&
                effectivePersonIds.length === 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    onSelectNav(id);
                    onSelectFolder(null);
                    onSelectPerson?.(null);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${active
                      ? 'bg-zinc-800 text-zinc-100 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900'
                    }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-3.5 h-3.5 shrink-0 ${id === 'favorites' && active
                          ? 'text-rose-400 fill-rose-400'
                          : id === 'people' && active
                            ? 'text-sky-400'
                            : ''
                        }`}
                    />
                    <span className="truncate">{label}</span>
                  </span>
                  {id === 'people' && (
                    <span className="flex items-center gap-1 shrink-0">
                      {faceScanning && (
                        <Loader2 className="w-3 h-3 text-sky-400 animate-spin" />
                      )}
                      {people.length > 0 && (
                        <span className="text-[10px] text-zinc-500 tabular-nums">
                          {people.length}
                        </span>
                      )}
                    </span>
                  )}
                  {id === 'ocr' && (
                    <span className="flex items-center gap-1 shrink-0">
                      {ocrScanning && (
                        <Loader2 className="w-3 h-3 text-sky-400 animate-spin" />
                      )}
                      {ocrTotalWithText > 0 && (
                        <span className="text-[10px] text-zinc-500 tabular-nums">
                          {ocrTotalWithText}
                        </span>
                      )}
                    </span>
                  )}
                  {id === 'share' && (lanSharingActive || lanPendingOffersCount > 0) && (
                    <span className="flex items-center gap-1 shrink-0">
                      {lanSharingActive && (
                        <span
                          className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"
                          title="Sharing active"
                        />
                      )}
                      {lanPendingOffersCount > 0 && (
                        <span className="text-[10px] px-1.5 rounded-full bg-sky-500 text-white font-semibold tabular-nums">
                          {lanPendingOffersCount}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Saved Face Albums Quick Switcher */}
        {namedPeople.length > 0 && (
          <section>
            <div className="px-2 mb-1.5 flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                Face Albums
              </h2>
              <button
                type="button"
                onClick={() => {
                  onSelectNav('people');
                  onSelectFolder(null);
                  onSelectPerson?.(null);
                }}
                className="text-[10px] text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                Manage
              </button>
            </div>
            <div className="space-y-0.5">
              {namedPeople.slice(0, 12).map((p) => {
                const isSelected = effectivePersonIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectNav('people');
                      onSelectFolder(null);
                      onSelectPerson?.(p.id);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${isSelected
                        ? 'bg-sky-500/20 text-sky-200 font-medium'
                        : 'text-zinc-300 hover:bg-zinc-900'
                      }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {p.coverDetectionId != null ? (
                        <img
                          src={`face-crop://item/${p.coverDetectionId}`}
                          alt={p.name}
                          className="w-4 h-4 rounded-full object-cover shrink-0 ring-1 ring-zinc-700"
                        />
                      ) : (
                        <ScanFace className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      )}
                      <span className="truncate">{p.name}</span>
                    </span>
                    <span className="text-[10px] text-zinc-500 tabular-nums shrink-0">
                      {p.faceCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Folders Tree */}
        <section>
          <div className="px-2 mb-1.5 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Folders
            </h2>
            {selectedFolder && (
              <button
                type="button"
                onClick={() => onSelectFolder(null)}
                className="text-[10px] text-sky-400 hover:text-sky-300 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          {folders.length === 0 ? (
            <p className="px-2 text-[11px] text-zinc-600">
              No scanned folders yet.
            </p>
          ) : (
            <div className="space-y-0.5">
              {folders.map((node) => (
                <FolderTreeItem
                  key={node.path}
                  node={node}
                  depth={0}
                  selectedFolder={selectedFolder}
                  onSelectFolder={onSelectFolder}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
