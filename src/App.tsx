import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Globe2, HardDrive, Loader2, Usb, User, UserPlus, Users, X } from 'lucide-react';
import type {
  DuplicateScanProgress,
  DuplicateScanResult,
  FaceModelStatus,
  FaceRecognitionSettings,
  FaceScanProgress,
  FolderContentsResult,
  FolderNode,
  GeoMediaPoint,
  GeocodeProgress,
  LanIncomingOffer,
  LanPeerDevice,
  LanReceiveProgress,
  LanShareSessionInfo,
  MediaItem,
  MediaSortBy,
  OcrCategoryCounts,
  OcrModelStatus,
  OcrScanProgress,
  PersonProfile,
  PlacesSummaryResult,
  SaveFaceProfileInput,
  ScanProgress,
  SortDirection,
  StorageDevice,
} from './shared/types.ts';
import { DuplicatesView } from './components/DuplicatesView.tsx';
import { FoldersView } from './components/FoldersView.tsx';
import { LanShareModal } from './components/LanShareModal.tsx';
import { Lightbox } from './components/Lightbox.tsx';
import type { MapFocusLocation } from './components/MapPlacesView.tsx';
import { MediaGrid } from './components/MediaGrid.tsx';
import { NetworkShareView } from './components/NetworkShareView.tsx';
import { OcrView } from './components/OcrView.tsx';
import { PeopleView } from './components/PeopleView.tsx';
import { createEmptyOcrCounts } from './shared/ocrUtils.ts';
import { type LibraryNav, Sidebar } from './components/Sidebar.tsx';
import { Toolbar } from './components/Toolbar.tsx';
import { VideoThumbWorker, type VideoMetaUpdate } from './components/VideoThumbWorker.tsx';

const MapPlacesView = lazy(() =>
  import('./components/MapPlacesView.tsx').then((m) => ({
    default: m.MapPlacesView,
  }))
);

const PAGE_SIZE = 300;

interface ToastBanner {
  id: number;
  title: string;
  subtitle?: string;
  driveId?: string;
}

export function App() {
  const [drives, setDrives] = useState<StorageDevice[]>([]);
  const [activeDriveId, setActiveDriveId] = useState<string | 'all'>('all');
  const [activeNav, setActiveNav] = useState<LibraryNav>('all');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [sortBy, setSortBy] = useState<MediaSortBy>('takenAt');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [groupByTimeline, setGroupByTimeline] = useState(true);
  const [tileSize, setTileSize] = useState(180);
  const [deepScan, setDeepScan] = useState(false);

  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [folders, setFolders] = useState<FolderNode[]>([]);
  const [scanProgressByDrive, setScanProgressByDrive] = useState<
    Record<string, ScanProgress>
  >({});

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [lightboxItemId, setLightboxItemId] = useState<number | null>(null);
  const [standaloneLightboxItem, setStandaloneLightboxItem] = useState<MediaItem | null>(null);
  const [toasts, setToasts] = useState<ToastBanner[]>([]);
  const [confirmBatchTrash, setConfirmBatchTrash] = useState(false);

  const [geoPoints, setGeoPoints] = useState<GeoMediaPoint[]>([]);
  const [placesSummary, setPlacesSummary] = useState<PlacesSummaryResult>({
    totalGeotagged: 0,
    pendingEnrichment: 0,
    countries: [],
    cities: [],
  });
  const [geocodeProgress, setGeocodeProgress] = useState<GeocodeProgress>({
    status: 'idle',
    totalPending: 0,
    processed: 0,
    cachedHits: 0,
    apiRequests: 0,
    currentPlace: '',
  });
  const [selectedPlaceFilter, setSelectedPlaceFilter] = useState<{
    country?: string;
    city?: string;
  } | null>(null);
  const [mapFocusLocation, setMapFocusLocation] = useState<MapFocusLocation | null>(null);

  const [people, setPeople] = useState<PersonProfile[]>([]);
  const [selectedPersonIds, setSelectedPersonIds] = useState<number[]>([]);
  const [personMatchMode, setPersonMatchMode] = useState<'all' | 'any'>('all');
  const [faceScanProgress, setFaceScanProgress] = useState<FaceScanProgress>({
    status: 'idle',
    totalMedia: 0,
    scannedMedia: 0,
    facesDetected: 0,
    namedMatches: 0,
    unnamedClusters: 0,
    currentPath: '',
  });
  const [faceModelStatus, setFaceModelStatus] = useState<FaceModelStatus>({
    status: 'not_installed',
    downloadedBytes: 0,
    totalBytes: 16140916,
    modelsDir: '',
  });
  const [faceSettings, setFaceSettings] = useState<FaceRecognitionSettings>({
    minDetectionScore: 0.5,
    maxRecognitionDistance: 0.58,
    minRecognizedFaces: 1,
  });
  const [albumNameInput, setAlbumNameInput] = useState('');
  const [editingAlbumName, setEditingAlbumName] = useState(false);

  const [folderContents, setFolderContents] = useState<FolderContentsResult>({
    currentPath: null,
    breadcrumbs: [{ name: 'All Drives', path: '' }],
    subfolders: [],
  });
  const [includeSubfolders, setIncludeSubfolders] = useState(false);

  const [duplicateProgress, setDuplicateProgress] = useState<DuplicateScanProgress>({
    status: 'idle',
    phase: 'idle',
    totalCandidates: 0,
    processed: 0,
    exactGroupsFound: 0,
    similarGroupsFound: 0,
    currentPath: '',
  });
  const [duplicateResult, setDuplicateResult] = useState<DuplicateScanResult>({
    exactGroups: [],
    similarGroups: [],
    totalReclaimableBytes: 0,
  });
  const [duplicateThreshold, setDuplicateThreshold] = useState(6);
  const [duplicatesLoading, setDuplicatesLoading] = useState(false);

  const [ocrScanProgress, setOcrScanProgress] = useState<OcrScanProgress>({
    status: 'idle',
    totalMedia: 0,
    scannedMedia: 0,
    textFound: 0,
    documentsFound: 0,
    greetingsFound: 0,
    currentPath: '',
  });
  const [ocrModelStatus, setOcrModelStatus] = useState<OcrModelStatus>({
    status: 'not_installed',
    downloadedBytes: 0,
    totalBytes: 1984273 + 922758,
    modelsDir: '',
  });
  const [ocrCounts, setOcrCounts] = useState<OcrCategoryCounts>(() =>
    createEmptyOcrCounts()
  );

  const [lanShareModalOpen, setLanShareModalOpen] = useState(false);
  const [lanSession, setLanSession] = useState<LanShareSessionInfo>({
    active: false,
    sessionId: '',
    title: '',
    code: '',
    url: '',
    joinUrl: '',
    qrDataUrl: '',
    availableHosts: [],
    selectedHost: '',
    port: 0,
    scope: 'selection',
    itemCount: 0,
    allowUpload: true,
    uploadDir: '',
    receivedUploadsCount: 0,
    connectedClients: [],
    startedAt: 0,
  });
  const [lanPeers, setLanPeers] = useState<LanPeerDevice[]>([]);
  const [lanIncomingOffers, setLanIncomingOffers] = useState<LanIncomingOffer[]>([]);
  const [lanReceiveProgress, setLanReceiveProgress] = useState<LanReceiveProgress>({
    status: 'idle',
    totalFiles: 0,
    completedFiles: 0,
    totalBytes: 0,
    downloadedBytes: 0,
    currentFile: '',
    destDir: '',
  });
  const [lanReceiveDir, setLanReceiveDir] = useState('');
  const [ocrRefreshToken, setOcrRefreshToken] = useState(0);

  const loadingMoreRef = useRef(false);
  const queryGenerationRef = useRef(0);

  const api = window.galleryAPI;

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 200);
    return () => clearTimeout(timer);
  }, [search]);

  const pushToast = useCallback((toast: Omit<ToastBanner, 'id'>) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 8000);
  }, []);

  const activeDrive = useMemo(
    () => (activeDriveId === 'all' ? null : drives.find((d) => d.id === activeDriveId) ?? null),
    [drives, activeDriveId]
  );

  const effectiveFolderPath = useMemo(() => {
    if (selectedFolder) return selectedFolder;
    if (activeNav === 'folders' && activeDrive) return activeDrive.mountPath;
    return undefined;
  }, [activeDrive, activeNav, selectedFolder]);

  const currentQueryFilter = useMemo(
    () => ({
      driveId: activeDriveId,
      mediaType:
        activeNav === 'photos'
          ? ('image' as const)
          : activeNav === 'videos'
            ? ('video' as const)
            : ('all' as const),
      favoritesOnly: activeNav === 'favorites',
      folderPath: effectiveFolderPath,
      folderRecursive: activeNav === 'folders' ? includeSubfolders : true,
      personIds: selectedPersonIds.length > 0 ? selectedPersonIds : undefined,
      personMatchMode,
      country: selectedPlaceFilter?.country,
      city: selectedPlaceFilter?.city,
      search: debouncedSearch || undefined,
      sortBy,
      sortDir,
    }),
    [
      activeDriveId,
      activeNav,
      effectiveFolderPath,
      includeSubfolders,
      selectedPersonIds,
      personMatchMode,
      selectedPlaceFilter,
      debouncedSearch,
      sortBy,
      sortDir,
    ]
  );

  const loadGeoData = useCallback(async () => {
    if (!api?.geo) return;
    const [pts, summary] = await Promise.all([
      api.geo.getPoints(activeDriveId),
      api.geo.getPlaces(activeDriveId),
    ]);
    setGeoPoints(pts);
    setPlacesSummary(summary);
  }, [api, activeDriveId]);

  const loadFolderContents = useCallback(async () => {
    if (!api?.folders) return;
    const res = await api.folders.getContents(activeDriveId, selectedFolder);
    setFolderContents(res);
  }, [api, activeDriveId, selectedFolder]);

  const loadDuplicatesData = useCallback(async () => {
    if (!api?.duplicates) return;
    setDuplicatesLoading(true);
    try {
      const res = await api.duplicates.getGroups('all', duplicateThreshold);
      setDuplicateResult(res);
    } finally {
      setDuplicatesLoading(false);
    }
  }, [api, duplicateThreshold]);

  const loadOcrCounts = useCallback(async () => {
    if (!api?.ocr) return;
    const res = await api.ocr.getCounts(activeDriveId);
    setOcrCounts(res);
  }, [api, activeDriveId]);

  const loadLibrary = useCallback(async () => {
    if (!api) {
      setLoading(false);
      return;
    }
    if (
      (activeNav === 'people' && selectedPersonIds.length === 0) ||
      activeNav === 'map' ||
      activeNav === 'duplicates' ||
      activeNav === 'ocr' ||
      activeNav === 'share'
    ) {
      setLoading(false);
      return;
    }
    if (activeNav === 'folders' && activeDriveId === 'all' && !selectedFolder) {
      setMediaItems([]);
      setTotalCount(0);
      setLoading(false);
      return;
    }
    const gen = ++queryGenerationRef.current;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    try {
      const [mediaRes, folderTree] = await Promise.all([
        api.media.query({
          ...currentQueryFilter,
          limit: PAGE_SIZE,
          offset: 0,
        }),
        api.media.getFolders(activeDriveId),
      ]);
      if (gen !== queryGenerationRef.current) return;
      setMediaItems(mediaRes.items);
      setTotalCount(mediaRes.totalCount);
      setFolders(folderTree);
    } finally {
      if (gen === queryGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [api, activeDriveId, activeNav, selectedFolder, selectedPersonIds, personMatchMode, currentQueryFilter]);

  const loadMore = useCallback(async () => {
    if (!api || loadingMoreRef.current) return;
    if (mediaItems.length >= totalCount) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    const gen = queryGenerationRef.current;
    try {
      const res = await api.media.query({
        ...currentQueryFilter,
        limit: PAGE_SIZE,
        offset: mediaItems.length,
      });
      if (gen !== queryGenerationRef.current) return;
      setMediaItems((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        const nextItems = res.items.filter((m) => !seen.has(m.id));
        return nextItems.length > 0 ? [...prev, ...nextItems] : prev;
      });
      setTotalCount(res.totalCount);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [api, currentQueryFilter, mediaItems.length, totalCount]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  useEffect(() => {
    void loadGeoData();
  }, [loadGeoData]);

  useEffect(() => {
    void loadFolderContents();
  }, [loadFolderContents]);

  useEffect(() => {
    if (activeNav === 'duplicates') {
      void loadDuplicatesData();
    } else {
      setDuplicateResult((prev) =>
        prev.exactGroups.length === 0 && prev.similarGroups.length === 0
          ? prev
          : { exactGroups: [], similarGroups: [], totalReclaimableBytes: 0 }
      );
    }
  }, [activeNav, loadDuplicatesData]);

  useEffect(() => {
    void loadOcrCounts();
  }, [loadOcrCounts]);

  const loadGeoDataRef = useRef(loadGeoData);
  loadGeoDataRef.current = loadGeoData;
  const loadFolderContentsRef = useRef(loadFolderContents);
  loadFolderContentsRef.current = loadFolderContents;
  const loadDuplicatesDataRef = useRef(loadDuplicatesData);
  loadDuplicatesDataRef.current = loadDuplicatesData;
  const loadOcrCountsRef = useRef(loadOcrCounts);
  loadOcrCountsRef.current = loadOcrCounts;
  const loadLibraryRef = useRef(loadLibrary);
  loadLibraryRef.current = loadLibrary;
  const mediaCountRef = useRef(0);
  mediaCountRef.current = mediaItems.length;

  const selectedPersonIdsRef = useRef<number[]>([]);
  selectedPersonIdsRef.current = selectedPersonIds;
  const activeNavRef = useRef(activeNav);
  activeNavRef.current = activeNav;

  // Initial drive + progress fetch and event subscriptions (subscribed once)
  useEffect(() => {
    if (!api) return;

    void api.drives.list().then((initialDrives) => {
      setDrives(initialDrives);
    });
    void api.scanner.getProgress().then((prog) => {
      setScanProgressByDrive(prog);
    });
    if (api.faces) {
      void api.faces.listPeople().then(setPeople);
      void api.faces.getProgress().then(setFaceScanProgress);
      void api.faces.getModelStatus().then(setFaceModelStatus);
      void api.faces.getSettings?.().then((s) => {
        if (s) setFaceSettings(s);
      });
    }
    if (api.geo) {
      void api.geo.getProgress().then(setGeocodeProgress);
    }
    if (api.duplicates) {
      void api.duplicates.getProgress().then(setDuplicateProgress);
    }
    if (api.ocr) {
      void api.ocr.getProgress().then(setOcrScanProgress);
      void api.ocr.getModelStatus().then(setOcrModelStatus);
    }
    if (api.lanShare) {
      void api.lanShare.getSession().then((s) => {
        if (s) setLanSession(s);
      });
      void api.lanShare.listPeers().then((list) => {
        if (list) setLanPeers(list);
      });
      void api.lanShare.getReceiveSettings().then((cfg) => {
        if (cfg?.defaultDestDir) setLanReceiveDir(cfg.defaultDestDir);
      });
    }

    const unsubDrives = api.drives.onChanged((event) => {
      setDrives(event.drives);
      for (const dev of event.connected) {
        pushToast({
          title: `Drive connected: ${dev.name}`,
          subtitle: `${dev.mountPath} is ready to browse or scan`,
          driveId: dev.id,
        });
      }
      for (const dev of event.disconnected) {
        pushToast({
          title: `Drive disconnected: ${dev.name}`,
          subtitle: `${dev.mountPath} was safely removed`,
        });
      }
    });

    const unsubProgress = api.scanner.onProgress((progress) => {
      setScanProgressByDrive((prev) => ({
        ...prev,
        [progress.driveId]: progress,
      }));

      if (progress.status === 'completed' || progress.status === 'cancelled') {
        void loadLibraryRef.current();
        void loadFolderContentsRef.current();
        void loadGeoDataRef.current();
        void api.drives.list().then(setDrives);
      } else if (
        progress.status === 'scanning' &&
        mediaCountRef.current === 0 &&
        progress.newOrUpdated > 0
      ) {
        // Populate the first page once initial items arrive on an empty drive
        void loadLibraryRef.current();
      }
    });

    const unsubFaceProgress = api.faces?.onProgress((progress) => {
      setFaceScanProgress(progress);
      if (progress.status === 'completed' || progress.status === 'stopped') {
        if (selectedPersonIdsRef.current.length > 0) {
          void loadLibraryRef.current();
        }
      }
    });

    const unsubPeople = api.faces?.onPeopleUpdated((updatedPeople) => {
      setPeople(updatedPeople);
      if (selectedPersonIdsRef.current.length > 0) {
        void loadLibraryRef.current();
      }
    });

    const unsubModelStatus = api.faces?.onModelStatus((status) => {
      setFaceModelStatus(status);
    });

    const unsubGeoProgress = api.geo?.onProgress((progress) => {
      setGeocodeProgress(progress);
    });

    const unsubGeoUpdated = api.geo?.onUpdated(() => {
      void loadGeoDataRef.current();
      void loadLibraryRef.current();
    });

    const unsubDupProgress = api.duplicates?.onProgress((progress) => {
      setDuplicateProgress(progress);
    });

    const unsubDupUpdated = api.duplicates?.onUpdated(() => {
      if (activeNavRef.current === 'duplicates') {
        void loadDuplicatesDataRef.current();
      }
    });

    const unsubOcrProgress = api.ocr?.onProgress((progress) => {
      setOcrScanProgress(progress);
    });

    const unsubOcrModelStatus = api.ocr?.onModelStatus((status) => {
      setOcrModelStatus(status);
    });

    const unsubOcrUpdated = api.ocr?.onUpdated(() => {
      void loadOcrCountsRef.current();
      setOcrRefreshToken((t) => t + 1);
    });

    const unsubLanSession = api.lanShare?.onSessionUpdated((info) => {
      setLanSession(info);
    });
    const unsubLanPeers = api.lanShare?.onPeersUpdated((list) => {
      setLanPeers(list);
    });
    const unsubLanOffer = api.lanShare?.onIncomingOffer((offer) => {
      setLanIncomingOffers((prev) => {
        if (prev.some((o) => o.offerId === offer.offerId)) return prev;
        return [offer, ...prev];
      });
      pushToast({
        title: `Share invite from ${offer.fromDeviceName}`,
        subtitle: `${offer.itemCount} item(s) • Open Network Share to accept`,
      });
    });
    const unsubLanReceive = api.lanShare?.onReceiveProgress((prog) => {
      setLanReceiveProgress(prog);
      if (prog.status === 'completed') {
        pushToast({
          title: `Received ${prog.completedFiles} file(s)`,
          subtitle: `Saved to ${prog.destDir}`,
        });
      }
    });
    const unsubLanUpload = api.lanShare?.onMediaUploaded((info) => {
      pushToast({
        title: `Received upload via Wi-Fi`,
        subtitle: `Saved to ${info.uploadDir}`,
      });
    });

    return () => {
      unsubDrives();
      unsubProgress();
      unsubFaceProgress?.();
      unsubPeople?.();
      unsubModelStatus?.();
      unsubGeoProgress?.();
      unsubGeoUpdated?.();
      unsubDupProgress?.();
      unsubDupUpdated?.();
      unsubOcrProgress?.();
      unsubOcrModelStatus?.();
      unsubOcrUpdated?.();
      unsubLanSession?.();
      unsubLanPeers?.();
      unsubLanOffer?.();
      unsubLanReceive?.();
      unsubLanUpload?.();
    };
  }, [api, pushToast]);

  const handleSelectDrive = useCallback((driveId: string | 'all') => {
    setActiveDriveId(driveId);
    setSelectedFolder(null);
    setSelectedPlaceFilter(null);
    setSelectedIds(new Set());
    setLightboxItemId(null);
    setStandaloneLightboxItem(null);
  }, []);

  const handleStartScan = useCallback(
    async (driveId?: string) => {
      if (!api) return;
      const targetId = driveId ?? (activeDriveId !== 'all' ? activeDriveId : null);
      if (!targetId) return;
      await api.scanner.start(targetId, { deepScan });
    },
    [api, activeDriveId, deepScan]
  );

  const handleScanAllConnected = useCallback(async () => {
    if (!api) return;
    const connected = drives.filter((d) => d.isConnected);
    for (const dev of connected) {
      await api.scanner.start(dev.id, { deepScan });
    }
  }, [api, drives, deepScan]);

  const handleAddCustomFolder = useCallback(async () => {
    if (!api) return;
    const added = await api.drives.addCustomFolder();
    if (added) {
      const updated = await api.drives.list();
      setDrives(updated);
      setActiveDriveId(added.id);
      setSelectedFolder(null);
      await api.scanner.start(added.id, { deepScan });
    }
  }, [api, deepScan]);

  const handleRemoveCustomFolder = useCallback(
    async (driveId: string) => {
      if (!api) return;
      await api.drives.removeCustomFolder(driveId);
      const updated = await api.drives.list();
      setDrives(updated);
      if (activeDriveId === driveId) {
        setActiveDriveId('all');
        setSelectedFolder(null);
      }
      void loadLibrary();
    },
    [api, activeDriveId, loadLibrary]
  );

  const handleToggleFavorite = useCallback(
    async (id: number) => {
      if (!api) return;
      const updated = await api.media.toggleFavorite(id);
      if (!updated) return;
      setMediaItems((prev) => {
        if (activeNav === 'favorites' && !updated.isFavorite) {
          return prev.filter((m) => m.id !== id);
        }
        return prev.map((m) => (m.id === id ? updated : m));
      });
    },
    [api, activeNav]
  );

  const handleToggleSelect = useCallback((id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleTrashIds = useCallback(
    async (ids: number[]) => {
      if (!api || ids.length === 0) return;
      const res = await api.media.moveToTrash(ids);
      if (res.trashedIds.length > 0) {
        const trashedSet = new Set(res.trashedIds);
        setMediaItems((prev) => prev.filter((m) => !trashedSet.has(m.id)));
        setTotalCount((c) => Math.max(0, c - res.trashedIds.length));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const tid of res.trashedIds) next.delete(tid);
          return next;
        });
        if (lightboxItemId != null && trashedSet.has(lightboxItemId)) {
          const idx = mediaItems.findIndex((m) => m.id === lightboxItemId);
          const fallback =
            mediaItems[idx + 1]?.id ?? mediaItems[idx - 1]?.id ?? null;
          setLightboxItemId(
            fallback != null && !trashedSet.has(fallback) ? fallback : null
          );
        }
      }
      if (res.errors.length > 0) {
        pushToast({
          title: `Failed to trash ${res.errors.length} item(s)`,
          subtitle: res.errors[0].message,
        });
      }
      setConfirmBatchTrash(false);
      void loadFolderContents();
      if (activeNavRef.current === 'duplicates') {
        void loadDuplicatesData();
      }
      void loadOcrCounts();
      setOcrRefreshToken((t) => t + 1);
    },
    [
      api,
      lightboxItemId,
      loadDuplicatesData,
      loadFolderContents,
      loadOcrCounts,
      mediaItems,
      pushToast,
    ]
  );

  const lightboxIndex = useMemo(
    () =>
      lightboxItemId == null
        ? -1
        : mediaItems.findIndex((m) => m.id === lightboxItemId),
    [lightboxItemId, mediaItems]
  );
  const lightboxItem =
    lightboxIndex >= 0 ? mediaItems[lightboxIndex] : standaloneLightboxItem;

  const handleOpenMediaById = useCallback(
    async (mediaId: number) => {
      setLightboxItemId(mediaId);
      if (mediaItems.some((m) => m.id === mediaId)) {
        setStandaloneLightboxItem(null);
        return;
      }
      if (api?.media) {
        const details = await api.media.getDetails(mediaId);
        if (details) {
          setStandaloneLightboxItem(details);
        }
      }
    },
    [api, mediaItems]
  );
  const lightboxDrive = useMemo(
    () =>
      lightboxItem
        ? drives.find((d) => d.id === lightboxItem.driveId)
        : undefined,
    [drives, lightboxItem]
  );

  const handleVideoMetadataUpdated = useCallback((meta: VideoMetaUpdate) => {
    setMediaItems((prev) =>
      prev.map((m) =>
        m.id === meta.mediaId
          ? {
              ...m,
              width: meta.width,
              height: meta.height,
              durationSec: meta.durationSec,
            }
          : m
      )
    );
  }, []);

  const handleSaveFaceProfile = useCallback(
    async (input: SaveFaceProfileInput) => {
      if (!api?.faces) return;
      const res = await api.faces.saveProfile(input);
      pushToast({
        title: `Saved face profile "${res.person.name}"`,
        subtitle: `${res.person.faceCount} photos in album${
          faceScanProgress.status === 'scanning'
            ? ' • routing new scan matches automatically'
            : ''
        }`,
      });
      if (
        input.sourcePersonId != null &&
        selectedPersonIds.includes(input.sourcePersonId)
      ) {
        setSelectedPersonIds((prev) =>
          Array.from(
            new Set(prev.map((id) => (id === input.sourcePersonId ? res.person.id : id)))
          )
        );
      }
    },
    [api, faceScanProgress.status, pushToast, selectedPersonIds]
  );

  const selectedPeople = useMemo(
    () =>
      selectedPersonIds
        .map((id) => people.find((p) => p.id === id))
        .filter((p): p is PersonProfile => Boolean(p)),
    [people, selectedPersonIds]
  );
  const selectedPerson = selectedPeople.length === 1 ? selectedPeople[0] : null;

  const handleShareIds = useCallback(
    async (ids: number[], title?: string) => {
      if (!api?.lanShare || ids.length === 0) return;
      try {
        const info = await api.lanShare.startShare({
          scope: 'selection',
          mediaIds: ids,
          title,
          allowUpload: true,
        });
        setLanSession(info);
        setLanShareModalOpen(true);
      } catch (err) {
        pushToast({
          title: 'Failed to start LAN share',
          subtitle: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [api, pushToast]
  );

  const hasActiveFilters =
    (activeNav !== 'all' &&
      activeNav !== 'people' &&
      activeNav !== 'map' &&
      activeNav !== 'folders' &&
      activeNav !== 'duplicates' &&
      activeNav !== 'ocr' &&
      activeNav !== 'share') ||
    selectedFolder !== null ||
    selectedPersonIds.length > 0 ||
    selectedPlaceFilter !== null ||
    debouncedSearch.trim() !== '';

  return (
    <div className="h-screen w-screen flex bg-zinc-950 text-zinc-100 overflow-hidden">
      <VideoThumbWorker onVideoMetadataUpdated={handleVideoMetadataUpdated} />

      <Sidebar
        drives={drives}
        activeDriveId={activeDriveId}
        onSelectDrive={handleSelectDrive}
        onAddCustomFolder={() => void handleAddCustomFolder()}
        onRemoveCustomFolder={(id) => void handleRemoveCustomFolder(id)}
        activeNav={activeNav}
        onSelectNav={(nav) => {
          setActiveNav(nav);
          setSelectedPlaceFilter(null);
        }}
        folders={folders}
        selectedFolder={selectedFolder}
        onSelectFolder={(folder) => {
          setSelectedFolder(folder);
          if (folder !== null) {
            setSelectedPlaceFilter(null);
            setSelectedPersonIds([]);
            setActiveNav('folders');
          }
        }}
        scanProgressByDrive={scanProgressByDrive}
        people={people}
        selectedPersonIds={selectedPersonIds}
        onSelectPerson={(pid) => {
          setSelectedPersonIds(pid == null ? [] : [pid]);
          setPersonMatchMode('all');
          if (pid !== null) setSelectedPlaceFilter(null);
          setEditingAlbumName(false);
        }}
        faceScanProgress={faceScanProgress}
        ocrScanProgress={ocrScanProgress}
        ocrTotalWithText={ocrCounts.totalWithText}
        lanSharingActive={lanSession.active}
        lanPendingOffersCount={lanIncomingOffers.length}
      />

      <main className="flex-1 flex flex-col min-w-0 bg-zinc-950">
        {activeNav === 'folders' ? (
          <FoldersView
            activeDrive={activeDrive}
            activeDriveId={activeDriveId}
            contents={folderContents}
            includeSubfolders={includeSubfolders}
            onToggleIncludeSubfolders={() => setIncludeSubfolders((v) => !v)}
            onNavigateFolder={(folderPath) => {
              setSelectedFolder(folderPath);
              setSelectedIds(new Set());
            }}
            items={mediaItems}
            loading={loading}
            hasMore={mediaItems.length < totalCount}
            loadingMore={loadingMore}
            onLoadMore={() => void loadMore()}
            tileSize={tileSize}
            groupByTimeline={groupByTimeline}
            selectedIds={selectedIds}
            scanProgress={
              activeDriveId === 'all' ? undefined : scanProgressByDrive[activeDriveId]
            }
            onStartScan={() => void handleStartScan()}
            onOpenItem={(item) => setLightboxItemId(item.id)}
            onToggleSelect={handleToggleSelect}
            onClearSelection={() => setSelectedIds(new Set())}
            onShareSelected={() => void handleShareIds([...selectedIds])}
            onTrashSelected={() => setConfirmBatchTrash(true)}
            onToggleFavorite={(id) => void handleToggleFavorite(id)}
          />
        ) : activeNav === 'share' ? (
          <NetworkShareView
            activeDriveId={activeDriveId}
            activeDriveName={activeDrive?.name}
            selectedFolder={selectedFolder}
            people={people}
            session={lanSession}
            peers={lanPeers}
            incomingOffers={lanIncomingOffers}
            receiveProgress={lanReceiveProgress}
            receiveDestDir={lanReceiveDir}
            onStartShare={async (opts) => {
              if (!api?.lanShare) return;
              const info = await api.lanShare.startShare(opts);
              setLanSession(info);
            }}
            onStopShare={async () => {
              const info = await api?.lanShare?.stopShare();
              if (info) setLanSession(info);
            }}
            onRegenerateCode={async () => {
              const info = await api?.lanShare?.regenerateCode();
              if (info) setLanSession(info);
            }}
            onSelectHost={async (host) => {
              const info = await api?.lanShare?.setHost(host);
              if (info) setLanSession(info);
            }}
            onUpdateUploadConfig={async (cfg) => {
              const info = await api?.lanShare?.setUploadConfig(cfg);
              if (info) setLanSession(info);
            }}
            onPickUploadFolder={async () => {
              const chosen = await api?.lanShare?.pickFolder(
                'Choose Folder for Uploaded Photos'
              );
              if (chosen) {
                const info = await api?.lanShare?.setUploadConfig({ uploadDir: chosen });
                if (info) setLanSession(info);
              }
            }}
            onSendOfferToPeer={async (peerId) => {
              await api?.lanShare?.sendOfferToPeer(peerId);
            }}
            onRespondToOffer={async (offerId, accept, pickCustomDir) => {
              let customDir: string | undefined;
              if (accept && pickCustomDir) {
                const picked = await api?.lanShare?.pickFolder(
                  'Choose Destination Folder for Received Files'
                );
                if (!picked) return;
                customDir = picked;
              }
              setLanIncomingOffers((prev) => prev.filter((o) => o.offerId !== offerId));
              await api?.lanShare?.respondToOffer(offerId, accept, customDir);
            }}
            onJoinByCode={async (hostOrUrl, code) => {
              if (!api?.lanShare) return;
              await api.lanShare.joinByCode(hostOrUrl, code, lanReceiveDir || undefined);
            }}
            onChangeReceiveFolder={async () => {
              const picked = await api?.lanShare?.pickFolder(
                'Select Destination Folder for Received Files'
              );
              if (picked && api?.lanShare) {
                const res = await api.lanShare.setReceiveFolder(picked);
                setLanReceiveDir(res.defaultDestDir);
              }
            }}
          />
        ) : activeNav === 'duplicates' ? (
          <DuplicatesView
            activeDriveId={activeDriveId}
            activeDriveName={activeDrive?.name}
            progress={duplicateProgress}
            result={duplicateResult}
            loadingGroups={duplicatesLoading}
            similarityThreshold={duplicateThreshold}
            onSimilarityThresholdChange={setDuplicateThreshold}
            onStartScan={(opts) => void api?.duplicates?.startScan(opts)}
            onPauseScan={() => void api?.duplicates?.pauseScan()}
            onResumeScan={() => void api?.duplicates?.resumeScan()}
            onStopScan={() => void api?.duplicates?.stopScan()}
            onOpenMedia={(mediaId) => void handleOpenMediaById(mediaId)}
            onRevealInFolder={(mediaId) => void api?.media.revealInFolder(mediaId)}
            onMoveToTrash={handleTrashIds}
          />
        ) : activeNav === 'ocr' ? (
          <OcrView
            activeDriveId={activeDriveId}
            activeDriveName={activeDrive?.name}
            modelStatus={ocrModelStatus}
            scanProgress={ocrScanProgress}
            counts={ocrCounts}
            refreshToken={ocrRefreshToken}
            onDownloadModels={() => void api?.ocr?.downloadModels()}
            onCancelModelDownload={() => void api?.ocr?.cancelModelDownload()}
            onDeleteModels={() => void api?.ocr?.deleteModels()}
            onStartScan={(opts) => void api?.ocr?.startScan(opts)}
            onPauseScan={() => void api?.ocr?.pauseScan()}
            onResumeScan={() => void api?.ocr?.resumeScan()}
            onStopScan={() => void api?.ocr?.stopScan()}
            onMinimizeToTray={() => void api?.app?.minimizeToTray()}
            onOpenMedia={(mediaId) => void handleOpenMediaById(mediaId)}
            onRevealInFolder={(mediaId) => void api?.media.revealInFolder(mediaId)}
            onMoveToTrash={handleTrashIds}
          />
        ) : activeNav === 'map' ? (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
                Loading offline map...
              </div>
            }
          >
            <MapPlacesView
              activeDriveId={activeDriveId}
              activeDriveName={activeDrive?.name}
              points={geoPoints}
              places={placesSummary}
              geocodeProgress={geocodeProgress}
              focusLocation={mapFocusLocation}
              onClearFocusLocation={() => setMapFocusLocation(null)}
              onStartEnrichment={() => void api?.geo?.startEnrichment(activeDriveId)}
              onPauseEnrichment={() => void api?.geo?.pauseEnrichment()}
              onResumeEnrichment={() => void api?.geo?.resumeEnrichment()}
              onStopEnrichment={() => void api?.geo?.stopEnrichment()}
              onOpenMedia={(mediaId) => void handleOpenMediaById(mediaId)}
              onBrowsePlaceInLibrary={(filter) => {
                setSelectedPlaceFilter(filter);
                setSelectedFolder(null);
                setSelectedPersonIds([]);
                setActiveNav('all');
              }}
            />
          </Suspense>
        ) : activeNav === 'people' && selectedPersonIds.length === 0 ? (
          <PeopleView
            people={people}
            scanProgress={faceScanProgress}
            modelStatus={faceModelStatus}
            faceSettings={faceSettings}
            onSaveFaceSettings={async (next) => {
              const saved = await api?.faces.updateSettings(next);
              if (saved) setFaceSettings(saved);
            }}
            onRegroupFaces={async (next) => {
              const updated = await api?.faces.updateSettings(next);
              if (updated) setFaceSettings(updated);
              return api?.faces.regroup(next);
            }}
            onDownloadModels={() => void api?.faces.downloadModels()}
            onCancelModelDownload={() => void api?.faces.cancelModelDownload()}
            onDeleteModels={() => void api?.faces.deleteModels()}
            activeDriveId={activeDriveId}
            activeDriveName={activeDrive?.name}
            onStartScan={(opts) => void api?.faces.startScan(opts)}
            onPauseScan={() => void api?.faces.pauseScan()}
            onResumeScan={() => void api?.faces.resumeScan()}
            onStopScan={() => void api?.faces.stopScan()}
            onOpenPerson={(pid) => {
              setSelectedPersonIds([pid]);
              setPersonMatchMode('all');
              setEditingAlbumName(false);
            }}
            onOpenPeopleGroup={(pids, matchMode) => {
              setSelectedPersonIds(pids);
              setPersonMatchMode(matchMode);
              setEditingAlbumName(false);
            }}
            onSaveProfile={handleSaveFaceProfile}
            onRenamePerson={async (pid, name) => {
              await api?.faces.renamePerson(pid, name);
            }}
            onMergePeople={async (sourceId, targetId) => {
              await api?.faces.mergePeople(sourceId, targetId);
            }}
          />
        ) : (
          <>
            <Toolbar
              activeDrive={activeDrive}
              activeDriveId={activeDriveId}
              totalCount={totalCount}
              selectedFolder={selectedFolder}
              search={search}
              onSearchChange={setSearch}
              sortBy={sortBy}
              onSortByChange={setSortBy}
              sortDir={sortDir}
              onToggleSortDir={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              groupByTimeline={groupByTimeline}
              onToggleTimeline={() => setGroupByTimeline((v) => !v)}
              tileSize={tileSize}
              onTileSizeChange={setTileSize}
              deepScan={deepScan}
              onToggleDeepScan={() => setDeepScan((v) => !v)}
              scanProgress={
                activeDriveId === 'all' ? undefined : scanProgressByDrive[activeDriveId]
              }
              onStartScan={() => void handleStartScan()}
              onPauseScan={() => {
                if (activeDriveId !== 'all') void api?.scanner.pause(activeDriveId);
              }}
              onResumeScan={() => {
                if (activeDriveId !== 'all') void api?.scanner.resume(activeDriveId);
              }}
              onCancelScan={() => {
                if (activeDriveId !== 'all') void api?.scanner.cancel(activeDriveId);
              }}
              onScanAllConnected={() => void handleScanAllConnected()}
            />

            {selectedPeople.length > 0 && (
              <div className="px-4 py-2.5 border-b border-zinc-800/80 bg-zinc-900/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPersonIds([]);
                      setActiveNav('people');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    People
                  </button>
                  <div className="h-4 w-px bg-zinc-800" />

                  {selectedPerson ? (
                    <>
                      <div className="w-8 h-8 rounded-full overflow-hidden bg-zinc-800 flex items-center justify-center shrink-0">
                        {selectedPerson.coverDetectionId != null ? (
                          <img
                            src={`face-crop://item/${selectedPerson.coverDetectionId}`}
                            alt={selectedPerson.name}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User className="w-4 h-4 text-zinc-500" />
                        )}
                      </div>
                      {editingAlbumName ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            const trimmed = albumNameInput.trim();
                            if (!trimmed) return;
                            if (selectedPerson.isNamed) {
                              await api?.faces.renamePerson(selectedPerson.id, trimmed);
                            } else {
                              await handleSaveFaceProfile({
                                name: trimmed,
                                sourcePersonId: selectedPerson.id,
                              });
                            }
                            setEditingAlbumName(false);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={albumNameInput}
                            onChange={(e) => setAlbumNameInput(e.target.value)}
                            placeholder="Profile name..."
                            className="px-2 py-1 text-xs rounded bg-zinc-950 border border-sky-500 text-zinc-100 focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="px-2.5 py-1 rounded text-xs font-medium bg-sky-600 text-white cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingAlbumName(false)}
                            className="px-2 py-1 rounded text-xs bg-zinc-800 text-zinc-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-zinc-100">
                            {selectedPerson.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setAlbumNameInput(
                                selectedPerson.isNamed ? selectedPerson.name : ''
                              );
                              setEditingAlbumName(true);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] bg-sky-600/20 text-sky-300 border border-sky-500/30 hover:bg-sky-600/30 cursor-pointer"
                          >
                            <UserPlus className="w-3 h-3" />
                            {selectedPerson.isNamed ? 'Rename' : 'Save Profile'}
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <Users className="w-4 h-4 text-emerald-400 mr-0.5" />
                      {selectedPeople.map((person, idx) => (
                        <span key={person.id} className="inline-flex items-center gap-1.5">
                          {idx > 0 && (
                            <span className="text-[10px] font-semibold uppercase text-emerald-300">
                              {personMatchMode === 'all' ? 'AND' : 'OR'}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-zinc-950 border border-zinc-700 text-zinc-100">
                            {person.coverDetectionId != null && (
                              <img
                                src={`face-crop://item/${person.coverDetectionId}`}
                                alt={person.name}
                                className="w-4 h-4 rounded-full object-cover"
                              />
                            )}
                            <span>{person.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setSelectedPersonIds((prev) =>
                                  prev.filter((id) => id !== person.id)
                                )
                              }
                              aria-label={`Remove ${person.name}`}
                              className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Add another person to filter (Person 1 + Person 2 together) */}
                  {people.length > selectedPeople.length && (
                    <select
                      value=""
                      aria-label="Add person to filter"
                      onChange={(e) => {
                        const nextId = Number(e.target.value);
                        if (nextId > 0 && !selectedPersonIds.includes(nextId)) {
                          setSelectedPersonIds((prev) => [...prev, nextId]);
                        }
                      }}
                      className="px-2 py-1 rounded-lg text-[11px] bg-zinc-950 border border-zinc-800 text-zinc-300 focus:outline-none focus:border-emerald-500/60 cursor-pointer"
                    >
                      <option value="" disabled>
                        + Filter with another person...
                      </option>
                      {people
                        .filter((p) => !selectedPersonIds.includes(p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.faceCount})
                          </option>
                        ))}
                    </select>
                  )}

                  {selectedPeople.length > 1 && (
                    <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPersonMatchMode('all')}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          personMatchMode === 'all'
                            ? 'bg-emerald-600 text-white font-medium'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Together (ALL)
                      </button>
                      <button
                        type="button"
                        onClick={() => setPersonMatchMode('any')}
                        className={`px-2 py-0.5 rounded cursor-pointer ${
                          personMatchMode === 'any'
                            ? 'bg-emerald-600 text-white font-medium'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        Either (ANY)
                      </button>
                    </div>
                  )}
                </div>

                {faceScanProgress.status === 'scanning' && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-sky-300">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Scanning faces ({faceScanProgress.scannedMedia}/{faceScanProgress.totalMedia})
                  </span>
                )}
              </div>
            )}

            {selectedPlaceFilter && (
              <div className="px-4 py-2 border-b border-zinc-800/80 bg-zinc-900/40 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlaceFilter(null);
                      setActiveNav('map');
                    }}
                    className="inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Map & Places
                  </button>
                  <div className="h-4 w-px bg-zinc-800" />
                  <Globe2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="font-medium text-zinc-100">
                    {[selectedPlaceFilter.city, selectedPlaceFilter.country]
                      .filter(Boolean)
                      .join(', ')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedPlaceFilter(null)}
                  className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Clear place filter
                </button>
              </div>
            )}

            <MediaGrid
              items={mediaItems}
              loading={loading}
              hasMore={mediaItems.length < totalCount}
              loadingMore={loadingMore}
              onLoadMore={() => void loadMore()}
              groupByTimeline={groupByTimeline}
              tileSize={tileSize}
              selectedIds={selectedIds}
              activeDrive={activeDrive}
              activeDriveId={activeDriveId}
              scanProgress={
                activeDriveId === 'all' ? undefined : scanProgressByDrive[activeDriveId]
              }
              hasActiveFilters={hasActiveFilters}
              onClearFilters={() => {
                setActiveNav('all');
                setSelectedFolder(null);
                setSelectedPersonIds([]);
                setSelectedPlaceFilter(null);
                setSearch('');
              }}
              onStartScan={() => void handleStartScan()}
              onOpenItem={(item) => setLightboxItemId(item.id)}
              onToggleSelect={handleToggleSelect}
              onClearSelection={() => setSelectedIds(new Set())}
              onShareSelected={() => void handleShareIds([...selectedIds])}
              onTrashSelected={() => setConfirmBatchTrash(true)}
              onToggleFavorite={(id) => void handleToggleFavorite(id)}
            />
          </>
        )}
      </main>

      <LanShareModal
        open={lanShareModalOpen}
        session={lanSession}
        peers={lanPeers}
        onClose={() => setLanShareModalOpen(false)}
        onRegenerateCode={async () => {
          const info = await api?.lanShare?.regenerateCode();
          if (info) setLanSession(info);
        }}
        onSelectHost={async (host) => {
          const info = await api?.lanShare?.setHost(host);
          if (info) setLanSession(info);
        }}
        onUpdateUploadConfig={async (cfg) => {
          const info = await api?.lanShare?.setUploadConfig(cfg);
          if (info) setLanSession(info);
        }}
        onPickUploadFolder={async () => {
          const chosen = await api?.lanShare?.pickFolder(
            'Choose Folder for Uploaded Photos'
          );
          if (chosen) {
            const info = await api?.lanShare?.setUploadConfig({ uploadDir: chosen });
            if (info) setLanSession(info);
          }
        }}
        onSendOfferToPeer={async (peerId) => {
          await api?.lanShare?.sendOfferToPeer(peerId);
        }}
        onStopShare={async () => {
          const info = await api?.lanShare?.stopShare();
          if (info) setLanSession(info);
          setLanShareModalOpen(false);
        }}
      />

      {/* Lightbox Modal */}
      {lightboxItem && (
        <Lightbox
          item={lightboxItem}
          drive={lightboxDrive}
          people={people}
          hasPrev={lightboxIndex > 0}
          hasNext={lightboxIndex >= 0 && lightboxIndex < mediaItems.length - 1}
          onPrev={() => setLightboxItemId(mediaItems[lightboxIndex - 1].id)}
          onNext={() => setLightboxItemId(mediaItems[lightboxIndex + 1].id)}
          onClose={() => {
            setLightboxItemId(null);
            setStandaloneLightboxItem(null);
          }}
          onToggleFavorite={(id) => void handleToggleFavorite(id)}
          onRevealInFolder={(id) => void api?.media.revealInFolder(id)}
          onShareItem={(id) => void handleShareIds([id], lightboxItem.fileName)}
          onMoveToTrash={(id) => void handleTrashIds([id])}
          onSaveFaceProfile={handleSaveFaceProfile}
          onUnassignFace={async (detId) => {
            await api?.faces.unassignDetection(detId);
            if (selectedPersonIds.length > 0) {
              void loadLibrary();
            }
          }}
          onSeparateFace={async (detId, newName) => {
            await api?.faces.separateDetections(detId ? [detId] : [], newName);
            if (selectedPersonIds.length > 0) {
              void loadLibrary();
            }
          }}
          onOpenPersonAlbum={(pid) => {
            setActiveNav('people');
            setSelectedPersonIds([pid]);
            setPersonMatchMode('all');
            setEditingAlbumName(false);
          }}
          onViewOnMap={(loc) => {
            setMapFocusLocation(loc);
            setActiveNav('map');
          }}
        />
      )}

      {/* Batch Trash Confirmation */}
      {confirmBatchTrash && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center">
          <div className="w-80 rounded-xl bg-zinc-900 border border-zinc-700 p-5 shadow-2xl space-y-3">
            <h4 className="text-sm font-semibold text-zinc-100">
              Move {selectedIds.size} items to Trash?
            </h4>
            <p className="text-xs text-zinc-400">
              Selected files will be moved to your system Recycle Bin / Trash.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmBatchTrash(false)}
                className="px-3 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleTrashIds([...selectedIds])}
                className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
              >
                Move to Trash
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hot-plug & Action Toasts */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-40 space-y-2 max-w-sm">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="flex items-start gap-3 p-3 rounded-xl bg-zinc-900/95 border border-zinc-700 shadow-xl backdrop-blur"
            >
              {t.driveId ? (
                <Usb className="w-4 h-4 text-sky-400 mt-0.5 shrink-0" />
              ) : (
                <HardDrive className="w-4 h-4 text-zinc-400 mt-0.5 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-zinc-100">{t.title}</div>
                {t.subtitle && (
                  <div className="text-[11px] text-zinc-400 mt-0.5 truncate">
                    {t.subtitle}
                  </div>
                )}
                {t.driveId && (
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectDrive(t.driveId!);
                      void handleStartScan(t.driveId!);
                      setToasts((prev) => prev.filter((item) => item.id !== t.id));
                    }}
                    className="mt-2 px-2.5 py-1 rounded-md text-[11px] font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                  >
                    Switch & Scan
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  setToasts((prev) => prev.filter((item) => item.id !== t.id))
                }
                className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default App;
