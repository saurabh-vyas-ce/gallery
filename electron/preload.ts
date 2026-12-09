import { contextBridge, ipcRenderer } from 'electron';
import type {
  DriveChangeEvent,
  DuplicateScanOptions,
  DuplicateScanProgress,
  FaceModelStatus,
  FaceRecognitionSettings,
  FaceScanOptions,
  FaceScanProgress,
  GalleryAPI,
  GeoBounds,
  GeocodeProgress,
  MediaQuery,
  LanIncomingOffer,
  LanPeerDevice,
  LanReceiveProgress,
  LanShareOptions,
  LanShareSessionInfo,
  OcrLanguageMode,
  OcrModelStatus,
  OcrScanOptions,
  OcrScanProgress,
  PersonProfile,
  SaveFaceProfileInput,
  ScanOptions,
  ScanProgress,
  VideoThumbPayload,
  VideoThumbRequest,
} from '../src/shared/types.ts';

const galleryAPI: GalleryAPI = {
  drives: {
    list: () => ipcRenderer.invoke('drives:list'),
    addCustomFolder: () => ipcRenderer.invoke('drives:add-custom-folder'),
    removeCustomFolder: (driveId: string) =>
      ipcRenderer.invoke('drives:remove-custom-folder', driveId),
    onChanged: (cb: (event: DriveChangeEvent) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: DriveChangeEvent) => cb(payload);
      ipcRenderer.on('drives:changed', handler);
      return () => ipcRenderer.removeListener('drives:changed', handler);
    },
  },
  scanner: {
    start: (driveId: string, options?: ScanOptions) =>
      ipcRenderer.invoke('scanner:start', driveId, options),
    pause: (driveId: string) => ipcRenderer.invoke('scanner:pause', driveId),
    resume: (driveId: string) => ipcRenderer.invoke('scanner:resume', driveId),
    cancel: (driveId: string) => ipcRenderer.invoke('scanner:cancel', driveId),
    getProgress: () => ipcRenderer.invoke('scanner:get-progress'),
    onProgress: (cb: (progress: ScanProgress) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: ScanProgress) => cb(payload);
      ipcRenderer.on('scanner:progress', handler);
      return () => ipcRenderer.removeListener('scanner:progress', handler);
    },
  },
  media: {
    query: (params: MediaQuery) => ipcRenderer.invoke('media:query', params),
    getFolders: (driveId: string | 'all') => ipcRenderer.invoke('media:get-folders', driveId),
    getDetails: (id: number) => ipcRenderer.invoke('media:get-details', id),
    toggleFavorite: (id: number) => ipcRenderer.invoke('media:toggle-favorite', id),
    revealInFolder: (id: number) => ipcRenderer.invoke('media:reveal-in-folder', id),
    moveToTrash: (ids: number[]) => ipcRenderer.invoke('media:move-to-trash', ids),
  },
  thumbnails: {
    onVideoRequest: (cb: (req: VideoThumbRequest) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: VideoThumbRequest) => cb(payload);
      ipcRenderer.on('thumbnails:video-request', handler);
      return () => ipcRenderer.removeListener('thumbnails:video-request', handler);
    },
    submitVideoResult: (payload: VideoThumbPayload) =>
      ipcRenderer.invoke('thumbnails:video-result', payload),
    reportVideoError: (mediaId: number, message: string) =>
      ipcRenderer.invoke('thumbnails:video-error', mediaId, message),
  },
  faces: {
    getModelStatus: () => ipcRenderer.invoke('faces:get-model-status'),
    onModelStatus: (cb: (status: FaceModelStatus) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: FaceModelStatus) =>
        cb(payload);
      ipcRenderer.on('faces:model-status', handler);
      return () => ipcRenderer.removeListener('faces:model-status', handler);
    },
    downloadModels: () => ipcRenderer.invoke('faces:download-models'),
    cancelModelDownload: () => ipcRenderer.invoke('faces:cancel-model-download'),
    deleteModels: () => ipcRenderer.invoke('faces:delete-models'),
    startScan: (options?: FaceScanOptions) => ipcRenderer.invoke('faces:start-scan', options),
    pauseScan: () => ipcRenderer.invoke('faces:pause-scan'),
    resumeScan: () => ipcRenderer.invoke('faces:resume-scan'),
    stopScan: () => ipcRenderer.invoke('faces:stop-scan'),
    getProgress: () => ipcRenderer.invoke('faces:get-progress'),
    onProgress: (cb: (progress: FaceScanProgress) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: FaceScanProgress) => cb(payload);
      ipcRenderer.on('faces:progress', handler);
      return () => ipcRenderer.removeListener('faces:progress', handler);
    },
    listPeople: () => ipcRenderer.invoke('faces:list-people'),
    onPeopleUpdated: (cb: (people: PersonProfile[]) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: PersonProfile[]) => cb(payload);
      ipcRenderer.on('faces:people-updated', handler);
      return () => ipcRenderer.removeListener('faces:people-updated', handler);
    },
    getForMedia: (mediaId: number) => ipcRenderer.invoke('faces:get-for-media', mediaId),
    scanMedia: (mediaId: number) => ipcRenderer.invoke('faces:scan-media', mediaId),
    saveProfile: (input: SaveFaceProfileInput) =>
      ipcRenderer.invoke('faces:save-profile', input),
    renamePerson: (personId: number, name: string) =>
      ipcRenderer.invoke('faces:rename-person', personId, name),
    mergePeople: (sourcePersonId: number, targetPersonId: number) =>
      ipcRenderer.invoke('faces:merge-people', sourcePersonId, targetPersonId),
    unassignDetection: (detectionId: number) =>
      ipcRenderer.invoke('faces:unassign-detection', detectionId),
    getSettings: () => ipcRenderer.invoke('faces:get-settings'),
    updateSettings: (settings: FaceRecognitionSettings) =>
      ipcRenderer.invoke('faces:update-settings', settings),
    regroup: (settings?: FaceRecognitionSettings) =>
      ipcRenderer.invoke('faces:regroup', settings),
    separateDetections: (detectionIds: number[], newName?: string) =>
      ipcRenderer.invoke('faces:separate-detections', detectionIds, newName),
  },
  geo: {
    getPoints: (driveId: string | 'all') => ipcRenderer.invoke('geo:get-points', driveId),
    getPlaces: (driveId: string | 'all') => ipcRenderer.invoke('geo:get-places', driveId),
    getMapCities: (bounds: GeoBounds, zoom: number) =>
      ipcRenderer.invoke('geo:get-map-cities', bounds, zoom),
    startEnrichment: (driveId?: string | 'all') =>
      ipcRenderer.invoke('geo:start-enrichment', driveId),
    pauseEnrichment: () => ipcRenderer.invoke('geo:pause-enrichment'),
    resumeEnrichment: () => ipcRenderer.invoke('geo:resume-enrichment'),
    stopEnrichment: () => ipcRenderer.invoke('geo:stop-enrichment'),
    getProgress: () => ipcRenderer.invoke('geo:get-progress'),
    onProgress: (cb: (progress: GeocodeProgress) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: GeocodeProgress) =>
        cb(payload);
      ipcRenderer.on('geo:progress', handler);
      return () => ipcRenderer.removeListener('geo:progress', handler);
    },
    onUpdated: (cb: () => void) => {
      const handler = () => cb();
      ipcRenderer.on('geo:updated', handler);
      return () => ipcRenderer.removeListener('geo:updated', handler);
    },
  },
  folders: {
    getContents: (driveId: string | 'all', folderPath: string | null) =>
      ipcRenderer.invoke('folders:get-contents', driveId, folderPath),
  },
  duplicates: {
    startScan: (options?: DuplicateScanOptions) =>
      ipcRenderer.invoke('duplicates:start-scan', options),
    pauseScan: () => ipcRenderer.invoke('duplicates:pause-scan'),
    resumeScan: () => ipcRenderer.invoke('duplicates:resume-scan'),
    stopScan: () => ipcRenderer.invoke('duplicates:stop-scan'),
    getProgress: () => ipcRenderer.invoke('duplicates:get-progress'),
    getGroups: (driveId?: string | 'all', similarityThreshold?: number) =>
      ipcRenderer.invoke('duplicates:get-groups', driveId, similarityThreshold),
    onProgress: (cb: (progress: DuplicateScanProgress) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: DuplicateScanProgress) =>
        cb(payload);
      ipcRenderer.on('duplicates:progress', handler);
      return () => ipcRenderer.removeListener('duplicates:progress', handler);
    },
    onUpdated: (cb: () => void) => {
      const handler = () => cb();
      ipcRenderer.on('duplicates:updated', handler);
      return () => ipcRenderer.removeListener('duplicates:updated', handler);
    },
  },
  ocr: {
    getModelStatus: () => ipcRenderer.invoke('ocr:get-model-status'),
    onModelStatus: (cb: (status: OcrModelStatus) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: OcrModelStatus) =>
        cb(payload);
      ipcRenderer.on('ocr:model-status', handler);
      return () => ipcRenderer.removeListener('ocr:model-status', handler);
    },
    downloadModels: () => ipcRenderer.invoke('ocr:download-models'),
    cancelModelDownload: () => ipcRenderer.invoke('ocr:cancel-download'),
    deleteModels: () => ipcRenderer.invoke('ocr:delete-models'),
    startScan: (options?: OcrScanOptions) => ipcRenderer.invoke('ocr:start-scan', options),
    pauseScan: () => ipcRenderer.invoke('ocr:pause-scan'),
    resumeScan: () => ipcRenderer.invoke('ocr:resume-scan'),
    stopScan: () => ipcRenderer.invoke('ocr:stop-scan'),
    getProgress: () => ipcRenderer.invoke('ocr:get-progress'),
    onProgress: (cb: (progress: OcrScanProgress) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: OcrScanProgress) =>
        cb(payload);
      ipcRenderer.on('ocr:progress', handler);
      return () => ipcRenderer.removeListener('ocr:progress', handler);
    },
    scanMedia: (mediaId: number, languages?: OcrLanguageMode) =>
      ipcRenderer.invoke('ocr:scan-media', mediaId, languages),
    getCounts: (driveId: string | 'all') => ipcRenderer.invoke('ocr:get-counts', driveId),
    onUpdated: (cb: () => void) => {
      const handler = () => cb();
      ipcRenderer.on('ocr:updated', handler);
      return () => ipcRenderer.removeListener('ocr:updated', handler);
    },
  },
  app: {
    minimizeToTray: () => ipcRenderer.invoke('app:minimize-to-tray'),
  },
  lanShare: {
    getSession: () => ipcRenderer.invoke('lan-share:get-session'),
    startShare: (options: LanShareOptions) =>
      ipcRenderer.invoke('lan-share:start-share', options),
    stopShare: () => ipcRenderer.invoke('lan-share:stop-share'),
    regenerateCode: () => ipcRenderer.invoke('lan-share:regenerate-code'),
    setHost: (host: string) => ipcRenderer.invoke('lan-share:set-host', host),
    setUploadConfig: (config: { allowUpload?: boolean; uploadDir?: string }) =>
      ipcRenderer.invoke('lan-share:set-upload-config', config),
    listPeers: () => ipcRenderer.invoke('lan-share:list-peers'),
    sendOfferToPeer: (peerInstanceId: string) =>
      ipcRenderer.invoke('lan-share:send-offer', peerInstanceId),
    respondToOffer: (offerId: string, accept: boolean, destDir?: string) =>
      ipcRenderer.invoke('lan-share:respond-offer', offerId, accept, destDir),
    joinByCode: (hostOrUrl: string, code: string, destDir?: string) =>
      ipcRenderer.invoke('lan-share:join-by-code', hostOrUrl, code, destDir),
    getReceiveSettings: () => ipcRenderer.invoke('lan-share:get-receive-settings'),
    setReceiveFolder: (dir: string) =>
      ipcRenderer.invoke('lan-share:set-receive-folder', dir),
    pickFolder: (title?: string) => ipcRenderer.invoke('lan-share:pick-folder', title),
    onSessionUpdated: (cb: (info: LanShareSessionInfo) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: LanShareSessionInfo) =>
        cb(payload);
      ipcRenderer.on('lan-share:session-updated', handler);
      return () => ipcRenderer.removeListener('lan-share:session-updated', handler);
    },
    onPeersUpdated: (cb: (peers: LanPeerDevice[]) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: LanPeerDevice[]) =>
        cb(payload);
      ipcRenderer.on('lan-share:peers-updated', handler);
      return () => ipcRenderer.removeListener('lan-share:peers-updated', handler);
    },
    onIncomingOffer: (cb: (offer: LanIncomingOffer) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: LanIncomingOffer) =>
        cb(payload);
      ipcRenderer.on('lan-share:incoming-offer', handler);
      return () => ipcRenderer.removeListener('lan-share:incoming-offer', handler);
    },
    onReceiveProgress: (cb: (progress: LanReceiveProgress) => void) => {
      const handler = (_evt: Electron.IpcRendererEvent, payload: LanReceiveProgress) =>
        cb(payload);
      ipcRenderer.on('lan-share:receive-progress', handler);
      return () => ipcRenderer.removeListener('lan-share:receive-progress', handler);
    },
    onMediaUploaded: (cb: (info: { count: number; uploadDir: string }) => void) => {
      const handler = (
        _evt: Electron.IpcRendererEvent,
        payload: { count: number; uploadDir: string }
      ) => cb(payload);
      ipcRenderer.on('lan-share:media-uploaded', handler);
      return () => ipcRenderer.removeListener('lan-share:media-uploaded', handler);
    },
  },
};

contextBridge.exposeInMainWorld('galleryAPI', galleryAPI);
