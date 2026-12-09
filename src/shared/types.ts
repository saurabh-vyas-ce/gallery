export type StorageDeviceKind =
  | 'internal'
  | 'external'
  | 'removable'
  | 'network'
  | 'custom';

export interface StorageDevice {
  id: string;
  name: string;
  mountPath: string;
  kind: StorageDeviceKind;
  busType?: string;
  fileSystem?: string;
  totalBytes: number;
  freeBytes: number;
  isConnected: boolean;
  isSystemDrive?: boolean;
  lastScannedAt?: number;
  mediaCount: number;
}

export interface DriveChangeEvent {
  connected: StorageDevice[];
  disconnected: StorageDevice[];
  drives: StorageDevice[];
}

export type MediaType = 'image' | 'video';

export interface ExifMetadata {
  make?: string;
  model?: string;
  lensModel?: string;
  fNumber?: number;
  exposureTime?: number;
  iso?: number;
  focalLength?: number;
  width?: number;
  height?: number;
  orientation?: number;
  dateTimeOriginal?: number;
  latitude?: number;
  longitude?: number;
}

export interface MediaItem {
  id: number;
  driveId: string;
  filePath: string;
  folderPath: string;
  fileName: string;
  ext: string;
  mediaType: MediaType;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  takenAt: number;
  modifiedAt: number;
  isFavorite: boolean;
  cameraMake?: string;
  cameraModel?: string;
  exifJson?: string;
  thumbPath?: string;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  city?: string;
  region?: string;
  country?: string;
  geocodeSource?: 'offline' | 'nominatim';
  ocrText?: string;
  ocrCategory?: OcrCategory;
  ocrTags?: string[];
  ocrScannedAt?: number;
}

export interface NewMediaItem {
  driveId: string;
  filePath: string;
  folderPath: string;
  fileName: string;
  ext: string;
  mediaType: MediaType;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  takenAt: number;
  modifiedAt: number;
  cameraMake?: string;
  cameraModel?: string;
  exifJson?: string;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  city?: string;
  region?: string;
  country?: string;
  geocodeSource?: 'offline' | 'nominatim';
  ocrText?: string;
  ocrCategory?: OcrCategory;
  ocrTags?: string[];
  ocrScannedAt?: number;
}

export interface FolderNode {
  path: string;
  name: string;
  count: number;
  children: FolderNode[];
}

export type MediaSortBy = 'takenAt' | 'modifiedAt' | 'name' | 'size';
export type SortDirection = 'asc' | 'desc';

export interface GeoBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface FolderCardInfo {
  path: string;
  name: string;
  driveId: string;
  directCount: number;
  totalCount: number;
  totalBytes: number;
  coverMediaIds: number[];
}

export interface FolderContentsResult {
  currentPath: string | null;
  breadcrumbs: Array<{ name: string; path: string }>;
  subfolders: FolderCardInfo[];
}

export interface MediaQuery {
  driveId: string | 'all';
  mediaType?: 'all' | MediaType;
  favoritesOnly?: boolean;
  folderPath?: string;
  folderRecursive?: boolean;
  personId?: number;
  personIds?: number[];
  personMatchMode?: 'all' | 'any';
  country?: string;
  city?: string;
  hasLocation?: boolean;
  bounds?: GeoBounds;
  ocrCategory?: OcrCategory | 'all_text';
  ocrTag?: string;
  search?: string;
  sortBy: MediaSortBy;
  sortDir: SortDirection;
  limit?: number;
  offset?: number;
}

export interface MediaQueryResult {
  items: MediaItem[];
  totalCount: number;
}

export interface ScanOptions {
  deepScan?: boolean;
}

export type ScanStatus =
  | 'idle'
  | 'scanning'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'error';

export interface ScanProgress {
  driveId: string;
  status: ScanStatus;
  scannedDirs: number;
  scannedFiles: number;
  mediaFound: number;
  newOrUpdated: number;
  currentPath: string;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
}

export interface TrashResult {
  trashedIds: number[];
  errors: Array<{
    id: number;
    filePath: string;
    message: string;
  }>;
}

export interface VideoThumbRequest {
  mediaId: number;
  filePath: string;
}

export interface VideoThumbPayload {
  mediaId: number;
  dataUrl: string;
  width: number;
  height: number;
  durationSec: number;
}

export interface PersonProfile {
  id: number;
  name: string;
  isNamed: boolean;
  coverDetectionId?: number;
  faceCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface FaceDetection {
  id: number;
  mediaId: number;
  personId?: number;
  personName?: string;
  personIsNamed?: boolean;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  score: number;
}

export interface FaceRecognitionSettings {
  minDetectionScore: number;
  maxRecognitionDistance: number;
  minRecognizedFaces: number;
}

export interface FaceRegroupResult {
  namedMatches: number;
  unnamedClusters: number;
  hiddenBelowMin: number;
}

export interface FaceScanOptions {
  driveId?: string | 'all';
  includeVideos?: boolean;
  rescanAll?: boolean;
  savedProfilesOnly?: boolean;
  preferCachedThumbnails?: boolean;
  minDetectionScore?: number;
  maxRecognitionDistance?: number;
  similarityThreshold?: number;
  minFacePx?: number;
  minFaceRatio?: number;
}

export type FaceScanStatus =
  | 'idle'
  | 'scanning'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'error';

export interface FaceScanProgress {
  status: FaceScanStatus;
  totalMedia: number;
  scannedMedia: number;
  facesDetected: number;
  namedMatches: number;
  unnamedClusters: number;
  currentPath: string;
  error?: string;
}

export interface SaveFaceProfileInput {
  name: string;
  sourcePersonId?: number;
  detectionIds?: number[];
  mergeIntoPersonId?: number;
}

export interface SaveFaceProfileResult {
  person: PersonProfile;
  mergedCount: number;
}

export type FaceModelInstallState =
  | 'not_installed'
  | 'downloading'
  | 'installed'
  | 'error';

export interface FaceModelStatus {
  status: FaceModelInstallState;
  downloadedBytes: number;
  totalBytes: number;
  currentFile?: string;
  modelsDir: string;
  error?: string;
}

export interface GeoMediaPoint {
  id: number;
  driveId: string;
  latitude: number;
  longitude: number;
  placeName?: string;
  city?: string;
  country?: string;
  takenAt: number;
}

export interface PlaceSummary {
  name: string;
  city?: string;
  region?: string;
  country?: string;
  count: number;
  coverMediaId: number;
  latitude: number;
  longitude: number;
}

export interface PlacesSummaryResult {
  totalGeotagged: number;
  pendingEnrichment: number;
  countries: PlaceSummary[];
  cities: PlaceSummary[];
}

export type GeocodeStatus =
  | 'idle'
  | 'running'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'error';

export interface GeocodeProgress {
  status: GeocodeStatus;
  totalPending: number;
  processed: number;
  cachedHits: number;
  apiRequests: number;
  currentPlace: string;
  error?: string;
}

export interface MapCityLabel {
  name: string;
  country: string;
  latitude: number;
  longitude: number;
  population: number;
}

export type DuplicateMatchKind = 'exact' | 'similar';

export type DuplicateScanStatus =
  | 'idle'
  | 'scanning'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'error';

export type DuplicateScanPhase =
  | 'idle'
  | 'exact-hashing'
  | 'perceptual-hashing'
  | 'grouping'
  | 'done';

export interface DuplicateScanOptions {
  driveId?: string | 'all';
  includeSimilar?: boolean;
  similarityThreshold?: number;
}

export interface DuplicateScanProgress {
  status: DuplicateScanStatus;
  phase: DuplicateScanPhase;
  totalCandidates: number;
  processed: number;
  exactGroupsFound: number;
  similarGroupsFound: number;
  currentPath: string;
  error?: string;
}

export interface DuplicateGroup {
  id: string;
  kind: DuplicateMatchKind;
  similarityPct: number;
  fileHash?: string;
  reclaimableBytes: number;
  items: MediaItem[];
}

export interface DuplicateScanResult {
  exactGroups: DuplicateGroup[];
  similarGroups: DuplicateGroup[];
  totalReclaimableBytes: number;
}

export type OcrCategory =
  | 'document'
  | 'greeting'
  | 'receipt'
  | 'ticket'
  | 'note'
  | 'screenshot'
  | 'other';

export type OcrLanguageMode = 'eng' | 'eng+hin';

export type OcrModelInstallState =
  | 'not_installed'
  | 'downloading'
  | 'installed'
  | 'error';

export interface OcrModelStatus {
  status: OcrModelInstallState;
  downloadedBytes: number;
  totalBytes: number;
  currentFile?: string;
  modelsDir: string;
  error?: string;
}

export type OcrScanStatus =
  | 'idle'
  | 'scanning'
  | 'paused'
  | 'completed'
  | 'stopped'
  | 'error';

export type OcrAccuracyPreset = 'fast' | 'balanced' | 'accurate';

export interface OcrScanOptions {
  driveId?: string | 'all';
  languages?: OcrLanguageMode;
  rescanAll?: boolean;
  preferCachedThumbnails?: boolean;
  accuracyPreset?: OcrAccuracyPreset;
  concurrency?: number;
  maxEdgePx?: number;
  minConfidence?: number;
  enhanceContrast?: boolean;
  psmMode?: '3' | '6' | '11';
}

export interface OcrScanProgress {
  status: OcrScanStatus;
  totalMedia: number;
  scannedMedia: number;
  textFound: number;
  documentsFound: number;
  greetingsFound: number;
  currentPath: string;
  error?: string;
}

export interface OcrCategoryCounts {
  totalWithText: number;
  categories: Record<OcrCategory, number>;
  tags: Record<string, number>;
}

export interface GalleryAPI {
  drives: {
    list: () => Promise<StorageDevice[]>;
    addCustomFolder: () => Promise<StorageDevice | null>;
    removeCustomFolder: (driveId: string) => Promise<void>;
    onChanged: (cb: (event: DriveChangeEvent) => void) => () => void;
  };
  scanner: {
    start: (driveId: string, options?: ScanOptions) => Promise<void>;
    pause: (driveId: string) => Promise<void>;
    resume: (driveId: string) => Promise<void>;
    cancel: (driveId: string) => Promise<void>;
    getProgress: () => Promise<Record<string, ScanProgress>>;
    onProgress: (cb: (progress: ScanProgress) => void) => () => void;
  };
  media: {
    query: (params: MediaQuery) => Promise<MediaQueryResult>;
    getFolders: (driveId: string | 'all') => Promise<FolderNode[]>;
    getDetails: (id: number) => Promise<MediaItem | null>;
    toggleFavorite: (id: number) => Promise<MediaItem | null>;
    revealInFolder: (id: number) => Promise<boolean>;
    moveToTrash: (ids: number[]) => Promise<TrashResult>;
  };
  thumbnails: {
    onVideoRequest: (cb: (req: VideoThumbRequest) => void) => () => void;
    submitVideoResult: (payload: VideoThumbPayload) => Promise<void>;
    reportVideoError: (mediaId: number, message: string) => Promise<void>;
  };
  faces: {
    getModelStatus: () => Promise<FaceModelStatus>;
    onModelStatus: (cb: (status: FaceModelStatus) => void) => () => void;
    downloadModels: () => Promise<FaceModelStatus>;
    cancelModelDownload: () => Promise<void>;
    deleteModels: () => Promise<FaceModelStatus>;
    startScan: (options?: FaceScanOptions) => Promise<void>;
    pauseScan: () => Promise<void>;
    resumeScan: () => Promise<void>;
    stopScan: () => Promise<void>;
    getProgress: () => Promise<FaceScanProgress>;
    onProgress: (cb: (progress: FaceScanProgress) => void) => () => void;
    listPeople: () => Promise<PersonProfile[]>;
    onPeopleUpdated: (cb: (people: PersonProfile[]) => void) => () => void;
    getForMedia: (mediaId: number) => Promise<FaceDetection[]>;
    scanMedia: (mediaId: number) => Promise<FaceDetection[]>;
    saveProfile: (input: SaveFaceProfileInput) => Promise<SaveFaceProfileResult>;
    renamePerson: (personId: number, name: string) => Promise<PersonProfile | null>;
    mergePeople: (
      sourcePersonId: number,
      targetPersonId: number
    ) => Promise<PersonProfile | null>;
    unassignDetection: (detectionId: number) => Promise<void>;
    getSettings: () => Promise<FaceRecognitionSettings>;
    updateSettings: (settings: FaceRecognitionSettings) => Promise<FaceRecognitionSettings>;
    regroup: (settings?: FaceRecognitionSettings) => Promise<FaceRegroupResult>;
    separateDetections: (
      detectionIds: number[],
      newName?: string
    ) => Promise<PersonProfile | null>;
  };
  geo: {
    getPoints: (driveId: string | 'all') => Promise<GeoMediaPoint[]>;
    getPlaces: (driveId: string | 'all') => Promise<PlacesSummaryResult>;
    getMapCities: (bounds: GeoBounds, zoom: number) => Promise<MapCityLabel[]>;
    startEnrichment: (driveId?: string | 'all') => Promise<void>;
    pauseEnrichment: () => Promise<void>;
    resumeEnrichment: () => Promise<void>;
    stopEnrichment: () => Promise<void>;
    getProgress: () => Promise<GeocodeProgress>;
    onProgress: (cb: (progress: GeocodeProgress) => void) => () => void;
    onUpdated: (cb: () => void) => () => void;
  };
  folders: {
    getContents: (
      driveId: string | 'all',
      folderPath: string | null
    ) => Promise<FolderContentsResult>;
  };
  duplicates: {
    startScan: (options?: DuplicateScanOptions) => Promise<void>;
    pauseScan: () => Promise<void>;
    resumeScan: () => Promise<void>;
    stopScan: () => Promise<void>;
    getProgress: () => Promise<DuplicateScanProgress>;
    getGroups: (
      driveId?: string | 'all',
      similarityThreshold?: number
    ) => Promise<DuplicateScanResult>;
    onProgress: (cb: (progress: DuplicateScanProgress) => void) => () => void;
    onUpdated: (cb: () => void) => () => void;
  };
  ocr: {
    getModelStatus: () => Promise<OcrModelStatus>;
    onModelStatus: (cb: (status: OcrModelStatus) => void) => () => void;
    downloadModels: () => Promise<OcrModelStatus>;
    cancelModelDownload: () => Promise<void>;
    deleteModels: () => Promise<OcrModelStatus>;
    startScan: (options?: OcrScanOptions) => Promise<void>;
    pauseScan: () => Promise<void>;
    resumeScan: () => Promise<void>;
    stopScan: () => Promise<void>;
    getProgress: () => Promise<OcrScanProgress>;
    onProgress: (cb: (progress: OcrScanProgress) => void) => () => void;
    scanMedia: (mediaId: number, languages?: OcrLanguageMode) => Promise<MediaItem | null>;
    getCounts: (driveId: string | 'all') => Promise<OcrCategoryCounts>;
    onUpdated: (cb: () => void) => () => void;
  };
  app: {
    minimizeToTray: () => Promise<void>;
  };
  lanShare?: {
    getSession: () => Promise<LanShareSessionInfo>;
    startShare: (options: LanShareOptions) => Promise<LanShareSessionInfo>;
    stopShare: () => Promise<LanShareSessionInfo>;
    regenerateCode: () => Promise<LanShareSessionInfo>;
    setHost: (host: string) => Promise<LanShareSessionInfo>;
    setUploadConfig: (config: {
      allowUpload?: boolean;
      uploadDir?: string;
    }) => Promise<LanShareSessionInfo>;
    listPeers: () => Promise<LanPeerDevice[]>;
    sendOfferToPeer: (peerInstanceId: string) => Promise<void>;
    respondToOffer: (offerId: string, accept: boolean, destDir?: string) => Promise<void>;
    joinByCode: (
      hostOrUrl: string,
      code: string,
      destDir?: string
    ) => Promise<LanReceiveProgress>;
    getReceiveSettings: () => Promise<{ defaultDestDir: string }>;
    setReceiveFolder: (dir: string) => Promise<{ defaultDestDir: string }>;
    pickFolder: (title?: string) => Promise<string | null>;
    onSessionUpdated: (cb: (info: LanShareSessionInfo) => void) => () => void;
    onPeersUpdated: (cb: (peers: LanPeerDevice[]) => void) => () => void;
    onIncomingOffer: (cb: (offer: LanIncomingOffer) => void) => () => void;
    onReceiveProgress: (cb: (progress: LanReceiveProgress) => void) => () => void;
    onMediaUploaded: (
      cb: (info: { count: number; uploadDir: string }) => void
    ) => () => void;
  };
}

export type LanShareScope = 'selection' | 'folder' | 'person' | 'library';

export interface LanShareOptions {
  scope: LanShareScope;
  mediaIds?: number[];
  driveId?: string | 'all';
  folderPath?: string;
  personId?: number;
  title?: string;
  allowUpload?: boolean;
  uploadDir?: string;
  preferredHost?: string;
}

export interface LanClientSummary {
  id: string;
  ip: string;
  userAgent: string;
  connectedAt: number;
}

export interface LanShareSessionInfo {
  active: boolean;
  sessionId: string;
  title: string;
  code: string;
  url: string;
  joinUrl: string;
  qrDataUrl: string;
  availableHosts: string[];
  selectedHost: string;
  port: number;
  scope: LanShareScope;
  itemCount: number;
  allowUpload: boolean;
  uploadDir: string;
  receivedUploadsCount: number;
  connectedClients: LanClientSummary[];
  startedAt: number;
}

export interface LanPeerDevice {
  instanceId: string;
  deviceName: string;
  host: string;
  sharePort: number;
  activeShareCount: number;
  shareTitle?: string;
  platform: string;
  lastSeenAt: number;
}

export interface LanIncomingOffer {
  offerId: string;
  fromInstanceId: string;
  fromDeviceName: string;
  fromHost: string;
  sharePort: number;
  code: string;
  itemCount: number;
  title: string;
  receivedAt: number;
}

export interface LanReceiveProgress {
  status: 'idle' | 'downloading' | 'completed' | 'error';
  totalFiles: number;
  completedFiles: number;
  totalBytes: number;
  downloadedBytes: number;
  currentFile: string;
  destDir: string;
  error?: string;
}
