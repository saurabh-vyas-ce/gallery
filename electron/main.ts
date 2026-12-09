import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import type {
  DuplicateScanOptions,
  FaceRecognitionSettings,
  FaceScanOptions,
  GeoBounds,
  LanShareOptions,
  MediaQuery,
  OcrLanguageMode,
  OcrScanOptions,
  SaveFaceProfileInput,
  ScanOptions,
  VideoThumbPayload,
} from '../src/shared/types.ts';
import { registerPrivilegedSchemes, registerProtocolHandlers } from './protocol.ts';
import { createEmptyOcrCounts } from '../src/shared/ocrUtils.ts';
import { createDatabaseAdapter, type IDatabaseAdapter } from './services/database.ts';
import { DriveDetector } from './services/driveDetector.ts';
import { DuplicateScanCoordinator } from './services/duplicateScanner.ts';
import { FaceModelManager } from './services/faceModelManager.ts';
import { FaceScanCoordinator } from './services/faceScanner.ts';
import { FileActionsService } from './services/fileActions.ts';
import { GeocodeService } from './services/geocodeService.ts';
import { LanDiscoveryService } from './services/lanDiscoveryService.ts';
import { LanShareService } from './services/lanShareService.ts';
import { MapTileService } from './services/mapTileService.ts';
import { MediaScanner } from './services/mediaScanner.ts';
import { OcrModelManager } from './services/ocrModelManager.ts';
import { OcrScanCoordinator, TesseractOcrWorkerAdapter } from './services/ocrScanner.ts';
import { getSharedOfflineGeocoder } from './services/offlineGeocoder.ts';
import { OnnxFaceDetectorAdapter } from './services/onnxFaceDetector.ts';
import {
  createImageThumbnailer,
  RendererVideoThumbnailer,
  ThumbnailService,
} from './services/thumbnailService.ts';
import { GalleryTrayManager } from './tray.ts';

const mainDir =
  typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url));

registerPrivilegedSchemes();

let mainWindow: BrowserWindow | null = null;
let db: IDatabaseAdapter | null = null;
let driveDetector: DriveDetector | null = null;
let mediaScanner: MediaScanner | null = null;
let thumbnailService: ThumbnailService | null = null;
let videoThumbnailer: RendererVideoThumbnailer | null = null;
let fileActions: FileActionsService | null = null;
let faceModelManager: FaceModelManager | null = null;
let faceDetector: OnnxFaceDetectorAdapter | null = null;
let faceScanner: FaceScanCoordinator | null = null;
let ocrModelManager: OcrModelManager | null = null;
let ocrEngine: TesseractOcrWorkerAdapter | null = null;
let ocrScanner: OcrScanCoordinator | null = null;
let duplicateScanner: DuplicateScanCoordinator | null = null;
let geocodeService: GeocodeService | null = null;
let mapTileService: MapTileService | null = null;
let lanDiscoveryService: LanDiscoveryService | null = null;
let lanShareService: LanShareService | null = null;
let trayManager: GalleryTrayManager | null = null;
let isQuitting = false;

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(mainDir, '../dist/app-icon.png'),
    path.join(mainDir, '../public/app-icon.png'),
    path.join(mainDir, '../build/icon.png'),
  ];
  return candidates.find((p) => fs.existsSync(p));
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 940,
    minHeight: 620,
    icon: resolveAppIconPath(),
    backgroundColor: '#09090b',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(mainDir, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  win.maximize();

  if (process.env.VITE_DEV_SERVER_URL) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void win.loadFile(path.join(mainDir, '../dist/index.html'));
  }

  win.webContents.on('did-finish-load', () => {
    videoThumbnailer?.attachWebContents(win.webContents);
  });

  win.on('close', (event) => {
    if (isQuitting) return;
    const faceStatus = faceScanner?.getProgress().status;
    const isFaceRunning = faceStatus === 'scanning' || faceStatus === 'paused';
    const ocrStatus = ocrScanner?.getProgress().status;
    const isOcrRunning = ocrStatus === 'scanning' || ocrStatus === 'paused';
    const mediaScans = mediaScanner?.getAllProgress() ?? {};
    const isMediaRunning = Object.values(mediaScans).some(
      (s) => s.status === 'scanning' || s.status === 'paused'
    );
    if (isFaceRunning || isOcrRunning || isMediaRunning) {
      event.preventDefault();
      win.hide();
      trayManager?.notifyMinimizedToTray({
        isFaceScanning: isFaceRunning,
        isOcrScanning: isOcrRunning,
      });
    }
  });

  win.on('closed', () => {
    videoThumbnailer?.detach();
    mainWindow = null;
  });

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('drives:list', async () => {
    if (!driveDetector) return [];
    const cached = driveDetector.getCachedDrives();
    if (cached.length > 0) {
      return driveDetector.refreshCountsFromDb();
    }
    return driveDetector.refresh();
  });

  ipcMain.handle('drives:add-custom-folder', async () => {
    if (!driveDetector || !mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Folder to Add to Gallery',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return driveDetector.addCustomFolder(result.filePaths[0]);
  });

  ipcMain.handle('drives:remove-custom-folder', async (_evt, driveId: string) => {
    await driveDetector?.removeCustomFolder(driveId);
  });

  ipcMain.handle(
    'scanner:start',
    async (_evt, driveId: string, options?: ScanOptions) => {
      if (!driveDetector || !mediaScanner) return;
      const drives = await driveDetector.refresh();
      const target = drives.find((d) => d.id === driveId);
      if (!target || !target.isConnected) {
        throw new Error('Selected storage device is not connected.');
      }
      // Run asynchronously so IPC invoke returns immediately and streams progress events
      void mediaScanner.scanDrive(target, options).then(async () => {
        const updatedDrives = await driveDetector?.refreshCountsFromDb();
        if (updatedDrives && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('drives:changed', {
            connected: [],
            disconnected: [],
            drives: updatedDrives,
          });
        }
      });
    }
  );

  ipcMain.handle('scanner:pause', (_evt, driveId: string) => {
    mediaScanner?.pause(driveId);
  });

  ipcMain.handle('scanner:resume', (_evt, driveId: string) => {
    mediaScanner?.resume(driveId);
  });

  ipcMain.handle('scanner:cancel', (_evt, driveId: string) => {
    mediaScanner?.cancel(driveId);
  });

  ipcMain.handle('scanner:get-progress', () => {
    return mediaScanner?.getAllProgress() ?? {};
  });

  ipcMain.handle('media:query', async (_evt, query: MediaQuery) => {
    if (!db) return { items: [], totalCount: 0 };
    return db.queryMedia(query);
  });

  ipcMain.handle('media:get-folders', async (_evt, driveId: string | 'all') => {
    if (!db || !driveDetector) return [];
    const drives = driveDetector.getCachedDrives();
    const target = drives.find((d) => d.id === driveId);
    return db.getFoldersForDrive(driveId, target?.mountPath);
  });

  ipcMain.handle('media:get-details', async (_evt, id: number) => {
    return db?.getMediaById(id) ?? null;
  });

  ipcMain.handle('media:toggle-favorite', async (_evt, id: number) => {
    return fileActions?.toggleFavorite(id) ?? null;
  });

  ipcMain.handle('media:reveal-in-folder', async (_evt, id: number) => {
    return fileActions?.revealInFolder(id) ?? false;
  });

  ipcMain.handle('media:move-to-trash', async (_evt, ids: number[]) => {
    if (!fileActions) return { trashedIds: [], errors: [] };
    const result = await fileActions.moveToTrash(ids);
    if (result.trashedIds.length > 0 && driveDetector) {
      const drives = await driveDetector.refreshCountsFromDb();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('drives:changed', {
          connected: [],
          disconnected: [],
          drives,
        });
      }
    }
    return result;
  });

  ipcMain.handle('thumbnails:video-result', (_evt, payload: VideoThumbPayload) => {
    videoThumbnailer?.submitResult(payload);
  });

  ipcMain.handle('thumbnails:video-error', (_evt, mediaId: number) => {
    videoThumbnailer?.reportError(mediaId);
  });

  ipcMain.handle('faces:get-model-status', () => {
    return (
      faceModelManager?.getStatus() ?? {
        status: 'not_installed',
        downloadedBytes: 0,
        totalBytes: 0,
        modelsDir: '',
      }
    );
  });

  ipcMain.handle('faces:download-models', async () => {
    if (!faceModelManager) throw new Error('Model manager unavailable');
    return faceModelManager.downloadModels();
  });

  ipcMain.handle('faces:cancel-model-download', () => {
    faceModelManager?.cancelDownload();
  });

  ipcMain.handle('faces:delete-models', async () => {
    faceScanner?.stop();
    await faceDetector?.dispose();
    if (!faceModelManager) {
      return {
        status: 'not_installed',
        downloadedBytes: 0,
        totalBytes: 0,
        modelsDir: '',
      };
    }
    return faceModelManager.deleteModels();
  });

  ipcMain.handle('faces:start-scan', async (_evt, options?: FaceScanOptions) => {
    if (!faceScanner) return;
    if (!faceModelManager?.areModelsInstalled()) {
      throw new Error('Face recognition models are not installed yet.');
    }
    void faceScanner.startScan(options);
  });

  ipcMain.handle('faces:pause-scan', () => {
    faceScanner?.pause();
  });

  ipcMain.handle('faces:resume-scan', () => {
    faceScanner?.resume();
  });

  ipcMain.handle('faces:stop-scan', () => {
    faceScanner?.stop();
  });

  ipcMain.handle('faces:get-progress', () => {
    return (
      faceScanner?.getProgress() ?? {
        status: 'idle',
        totalMedia: 0,
        scannedMedia: 0,
        facesDetected: 0,
        namedMatches: 0,
        unnamedClusters: 0,
        currentPath: '',
      }
    );
  });

  ipcMain.handle('faces:list-people', async () => {
    return db?.listPeople() ?? [];
  });

  ipcMain.handle('faces:get-for-media', async (_evt, mediaId: number) => {
    return db?.getFacesForMedia(mediaId) ?? [];
  });

  ipcMain.handle('faces:scan-media', async (_evt, mediaId: number) => {
    if (!faceScanner) return [];
    if (!faceModelManager?.areModelsInstalled()) {
      throw new Error('Face recognition models are not installed yet.');
    }
    return faceScanner.scanSingleMedia(mediaId);
  });

  ipcMain.handle('faces:save-profile', async (_evt, input: SaveFaceProfileInput) => {
    if (!faceScanner) throw new Error('Face scanner unavailable');
    return faceScanner.saveProfile(input);
  });

  ipcMain.handle('faces:rename-person', async (_evt, personId: number, name: string) => {
    return faceScanner?.renamePerson(personId, name) ?? null;
  });

  ipcMain.handle(
    'faces:merge-people',
    async (_evt, sourcePersonId: number, targetPersonId: number) => {
      return faceScanner?.mergePeople(sourcePersonId, targetPersonId) ?? null;
    }
  );

  ipcMain.handle('faces:unassign-detection', async (_evt, detectionId: number) => {
    await faceScanner?.unassignDetection(detectionId);
  });

  ipcMain.handle('faces:get-settings', async () => {
    return (
      faceScanner?.getSettings() ?? {
        minDetectionScore: 0.5,
        maxRecognitionDistance: 0.58,
        minRecognizedFaces: 1,
      }
    );
  });

  ipcMain.handle(
    'faces:update-settings',
    async (_evt, settings: FaceRecognitionSettings) => {
      if (!faceScanner) return settings;
      return faceScanner.updateSettings(settings);
    }
  );

  ipcMain.handle(
    'faces:regroup',
    async (_evt, settings?: FaceRecognitionSettings) => {
      if (!faceScanner) {
        return { namedMatches: 0, unnamedClusters: 0, hiddenBelowMin: 0 };
      }
      return faceScanner.regroupFaces(settings);
    }
  );

  ipcMain.handle(
    'faces:separate-detections',
    async (_evt, detectionIds: number[], newName?: string) => {
      return faceScanner?.separateDetections(detectionIds, newName) ?? null;
    }
  );

  ipcMain.handle('geo:get-points', async (_evt, driveId: string | 'all') => {
    return db?.getGeoPoints(driveId) ?? [];
  });

  ipcMain.handle('geo:get-places', async (_evt, driveId: string | 'all') => {
    return (
      db?.getPlacesSummary(driveId) ?? {
        totalGeotagged: 0,
        pendingEnrichment: 0,
        countries: [],
        cities: [],
      }
    );
  });

  ipcMain.handle(
    'geo:get-map-cities',
    async (_evt, bounds: GeoBounds, zoom: number) => {
      return getSharedOfflineGeocoder().getCitiesInBounds(bounds, zoom);
    }
  );

  ipcMain.handle('geo:start-enrichment', async (_evt, driveId?: string | 'all') => {
    if (!geocodeService) return;
    void geocodeService.enrichOnline(driveId ?? 'all');
  });

  ipcMain.handle('geo:pause-enrichment', () => {
    geocodeService?.pause();
  });

  ipcMain.handle('geo:resume-enrichment', () => {
    geocodeService?.resume();
  });

  ipcMain.handle('geo:stop-enrichment', () => {
    geocodeService?.stop();
  });

  ipcMain.handle('geo:get-progress', () => {
    return (
      geocodeService?.getProgress() ?? {
        status: 'idle',
        totalPending: 0,
        processed: 0,
        cachedHits: 0,
        apiRequests: 0,
        currentPlace: '',
      }
    );
  });

  ipcMain.handle(
    'folders:get-contents',
    async (_evt, driveId: string | 'all', folderPath: string | null) => {
      return (
        db?.getFolderContents(driveId, folderPath) ?? {
          currentPath: null,
          breadcrumbs: [{ name: 'All Drives', path: '' }],
          subfolders: [],
        }
      );
    }
  );

  ipcMain.handle(
    'duplicates:start-scan',
    async (_evt, options?: DuplicateScanOptions) => {
      if (!duplicateScanner) return;
      void duplicateScanner.startScan(options);
    }
  );

  ipcMain.handle('duplicates:pause-scan', () => {
    duplicateScanner?.pause();
  });

  ipcMain.handle('duplicates:resume-scan', () => {
    duplicateScanner?.resume();
  });

  ipcMain.handle('duplicates:stop-scan', () => {
    duplicateScanner?.stop();
  });

  ipcMain.handle('duplicates:get-progress', () => {
    return (
      duplicateScanner?.getProgress() ?? {
        status: 'idle',
        phase: 'idle',
        totalCandidates: 0,
        processed: 0,
        exactGroupsFound: 0,
        similarGroupsFound: 0,
        currentPath: '',
      }
    );
  });

  ipcMain.handle(
    'duplicates:get-groups',
    async (_evt, driveId: string | 'all' = 'all', similarityThreshold = 6) => {
      return (
        duplicateScanner?.getDuplicateGroups(driveId, similarityThreshold) ?? {
          exactGroups: [],
          similarGroups: [],
          totalReclaimableBytes: 0,
        }
      );
    }
  );

  ipcMain.handle('ocr:get-model-status', () => {
    return (
      ocrModelManager?.getStatus() ?? {
        status: 'not_installed',
        downloadedBytes: 0,
        totalBytes: 0,
        modelsDir: '',
      }
    );
  });

  ipcMain.handle('ocr:download-models', async () => {
    if (!ocrModelManager) {
      throw new Error('OCR model manager not initialized');
    }
    return ocrModelManager.downloadModels();
  });

  ipcMain.handle('ocr:cancel-download', () => {
    ocrModelManager?.cancelDownload();
  });

  ipcMain.handle('ocr:delete-models', async () => {
    if (!ocrModelManager) {
      throw new Error('OCR model manager not initialized');
    }
    await ocrEngine?.dispose();
    return ocrModelManager.deleteModels();
  });

  ipcMain.handle('ocr:start-scan', async (_evt, options?: OcrScanOptions) => {
    if (!ocrScanner) return;
    void ocrScanner.startScan(options);
  });

  ipcMain.handle('ocr:pause-scan', () => {
    ocrScanner?.pause();
  });

  ipcMain.handle('ocr:resume-scan', () => {
    ocrScanner?.resume();
  });

  ipcMain.handle('ocr:stop-scan', () => {
    ocrScanner?.stop();
  });

  ipcMain.handle('ocr:get-progress', () => {
    return (
      ocrScanner?.getProgress() ?? {
        status: 'idle',
        totalMedia: 0,
        scannedMedia: 0,
        textFound: 0,
        documentsFound: 0,
        greetingsFound: 0,
        currentPath: '',
      }
    );
  });

  ipcMain.handle(
    'ocr:scan-media',
    async (_evt, mediaId: number, languages?: OcrLanguageMode) => {
      return ocrScanner?.scanSingleMedia(mediaId, languages) ?? null;
    }
  );

  ipcMain.handle('ocr:get-counts', async (_evt, driveId: string | 'all') => {
    return db?.getOcrCategoryCounts(driveId ?? 'all') ?? createEmptyOcrCounts();
  });

  ipcMain.handle('app:minimize-to-tray', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const faceStatus = faceScanner?.getProgress().status;
      const ocrStatus = ocrScanner?.getProgress().status;
      mainWindow.hide();
      trayManager?.notifyMinimizedToTray({
        isFaceScanning: faceStatus === 'scanning' || faceStatus === 'paused',
        isOcrScanning: ocrStatus === 'scanning' || ocrStatus === 'paused',
      });
    }
  });

  ipcMain.handle('lan-share:get-session', () => {
    return lanShareService?.getSessionInfo();
  });

  ipcMain.handle(
    'lan-share:start-share',
    async (_evt, options: LanShareOptions) => {
      if (!lanShareService) throw new Error('LAN share service unavailable');
      return lanShareService.startShare(options);
    }
  );

  ipcMain.handle('lan-share:stop-share', async () => {
    return lanShareService?.stopShare();
  });

  ipcMain.handle('lan-share:regenerate-code', async () => {
    return lanShareService?.regenerateCode();
  });

  ipcMain.handle('lan-share:set-host', async (_evt, host: string) => {
    return lanShareService?.setHost(host);
  });

  ipcMain.handle(
    'lan-share:set-upload-config',
    async (_evt, config: { allowUpload?: boolean; uploadDir?: string }) => {
      return lanShareService?.setUploadConfig(config);
    }
  );

  ipcMain.handle('lan-share:list-peers', () => {
    return lanShareService?.getPeers() ?? [];
  });

  ipcMain.handle('lan-share:send-offer', (_evt, peerInstanceId: string) => {
    lanShareService?.sendOfferToPeer(peerInstanceId);
  });

  ipcMain.handle(
    'lan-share:respond-offer',
    async (_evt, offerId: string, accept: boolean, destDir?: string) => {
      await lanShareService?.respondToOffer(offerId, accept, destDir);
    }
  );

  ipcMain.handle(
    'lan-share:join-by-code',
    async (_evt, hostOrUrl: string, code: string, destDir?: string) => {
      if (!lanShareService) throw new Error('LAN share service unavailable');
      return lanShareService.joinByCode(hostOrUrl, code, destDir);
    }
  );

  ipcMain.handle('lan-share:get-receive-settings', () => {
    return lanShareService?.getReceiveSettings() ?? { defaultDestDir: '' };
  });

  ipcMain.handle('lan-share:set-receive-folder', async (_evt, dir: string) => {
    if (!lanShareService) throw new Error('LAN share service unavailable');
    const updated = lanShareService.setReceiveFolder(dir);
    await db?.setAppSetting('lan:receive-dir', updated.defaultDestDir);
    return updated;
  });

  ipcMain.handle('lan-share:pick-folder', async (_evt, title?: string) => {
    if (!mainWindow || mainWindow.isDestroyed()) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select Destination Folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });
}

async function bootstrap(): Promise<void> {
  const userDataDir = app.getPath('userData');
  const dbPath = path.join(userDataDir, 'gallery-index.db');
  const thumbCacheDir = path.join(userDataDir, 'thumbnails');
  const mapTilesDir = path.join(userDataDir, 'map-tiles');
  const faceCropsDir = path.join(userDataDir, 'face-crops');
  const faceModelsDir = path.join(userDataDir, 'models', 'face');
  const ocrModelsDir = path.join(userDataDir, 'models', 'ocr');

  db = await createDatabaseAdapter(dbPath);

  driveDetector = new DriveDetector(db);
  mediaScanner = new MediaScanner(db);
  videoThumbnailer = new RendererVideoThumbnailer();
  const imageThumbnailer = await createImageThumbnailer();
  thumbnailService = new ThumbnailService(
    thumbCacheDir,
    db,
    imageThumbnailer,
    videoThumbnailer
  );
  fileActions = new FileActionsService(db, thumbnailService);
  faceModelManager = new FaceModelManager(faceModelsDir);
  faceDetector = new OnnxFaceDetectorAdapter(mainDir, faceModelManager);
  faceScanner = new FaceScanCoordinator(
    db,
    faceDetector,
    faceCropsDir,
    thumbnailService
  );
  ocrModelManager = new OcrModelManager(ocrModelsDir);
  ocrEngine = new TesseractOcrWorkerAdapter(mainDir, ocrModelManager);
  ocrScanner = new OcrScanCoordinator(db, ocrEngine);
  geocodeService = new GeocodeService(db);
  duplicateScanner = new DuplicateScanCoordinator(db);
  mapTileService = new MapTileService(mapTilesDir);
  const savedReceiveDir = await db.getAppSetting('lan:receive-dir');
  const defaultReceiveDir =
    savedReceiveDir?.trim() || path.join(app.getPath('pictures'), 'Gallery Received');
  lanDiscoveryService = new LanDiscoveryService();
  lanShareService = new LanShareService(
    db,
    thumbnailService,
    defaultReceiveDir,
    lanDiscoveryService
  );

  faceModelManager.onStatusChange((status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('faces:model-status', status);
    }
  });

  ocrModelManager.onStatusChange((status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ocr:model-status', status);
    }
  });

  registerProtocolHandlers(db, thumbnailService, mapTileService);
  registerIpcHandlers();

  driveDetector.onChange((event) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('drives:changed', event);
    }
  });

  mediaScanner.onProgress((progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('scanner:progress', progress);
    }
  });

  faceScanner.onProgress((progress) => {
    trayManager?.updateFaceProgress(progress);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('faces:progress', progress);
    }
  });

  faceScanner.onPeopleUpdated((people) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('faces:people-updated', people);
    }
  });

  geocodeService.on('progress', (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('geo:progress', progress);
    }
  });

  geocodeService.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('geo:updated');
    }
  });

  duplicateScanner.on('progress', (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('duplicates:progress', progress);
    }
  });

  duplicateScanner.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('duplicates:updated');
    }
  });

  ocrScanner.onProgress((progress) => {
    trayManager?.updateOcrProgress(progress);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ocr:progress', progress);
    }
  });

  ocrScanner.onUpdated(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ocr:updated');
    }
  });

  lanShareService.on('session-updated', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('lan-share:session-updated', info);
    }
  });

  lanShareService.on('peers-updated', (peers) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('lan-share:peers-updated', peers);
    }
  });

  lanShareService.on('incoming-offer', (offer) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('lan-share:incoming-offer', offer);
    }
  });

  lanShareService.on('receive-progress', (progress) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('lan-share:receive-progress', progress);
    }
  });

  lanShareService.on('media-uploaded', (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('lan-share:media-uploaded', info);
    }
  });

  void lanDiscoveryService.start();

  trayManager = new GalleryTrayManager({
    getMainWindow: () => mainWindow,
    showMainWindow: () => showAndFocusMainWindow(),
    pauseFaceScan: () => faceScanner?.pause(),
    resumeFaceScan: () => faceScanner?.resume(),
    stopFaceScan: () => faceScanner?.stop(),
    pauseOcrScan: () => ocrScanner?.pause(),
    resumeOcrScan: () => ocrScanner?.resume(),
    stopOcrScan: () => ocrScanner?.stop(),
    quitApp: () => {
      isQuitting = true;
      app.quit();
    },
  });

  // Open main window immediately so slow tray/WMI drive enumeration never leaves a black screen
  mainWindow = createWindow();

  void trayManager.init().catch((err) => {
    console.warn('Tray initialization failed:', err);
  });

  void driveDetector
    .refresh()
    .then((drives) => {
      driveDetector?.startMonitoring(3000);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('drives:changed', {
          connected: [],
          disconnected: [],
          drives,
        });
      }
    })
    .catch((err) => {
      console.warn('Initial drive refresh failed:', err);
      driveDetector?.startMonitoring(3000);
    });

  void geocodeService.backfillFromExif().catch((err) => {
    console.warn('Geo EXIF backfill failed:', err);
  });
}

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showAndFocusMainWindow();
  });

  void app.whenReady().then(bootstrap);

  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.on('activate', () => {
    showAndFocusMainWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('will-quit', () => {
    driveDetector?.stopMonitoring();
    faceScanner?.stop();
    ocrScanner?.stop();
    duplicateScanner?.stop();
    geocodeService?.stop();
    lanDiscoveryService?.stop();
    void lanShareService?.stopShare();
    trayManager?.destroy();
    void faceDetector?.dispose();
    void ocrEngine?.dispose();
    void db?.close();
  });
}
