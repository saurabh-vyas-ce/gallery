import fs from 'node:fs';
import path from 'node:path';
import type {
  FaceDetection,
  FaceRecognitionSettings,
  FaceRegroupResult,
  FaceScanOptions,
  FaceScanProgress,
  PersonProfile,
  SaveFaceProfileInput,
  SaveFaceProfileResult,
} from '../../src/shared/types.ts';
import { getNodeRequire } from './cjsRequire.ts';
import type { IDatabaseAdapter, NewFaceDetectionRow, PendingFaceMediaRow } from './database.ts';
import {
  clusterEmbeddingsGreedy,
  computeNormalizedCentroid,
  cosineSimilarity,
  distanceToSimilarityThreshold,
  FaceMatcherCache,
  normalizeVector,
} from './faceMatcher.ts';
import type { ThumbnailService } from './thumbnailService.ts';

export interface DetectedFaceOutput {
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  score: number;
  embedding: Float32Array;
}

export interface PreparedFaceInput {
  buffer: Buffer;
  width: number;
  height: number;
  isRawRgba: boolean;
}

export interface IFaceDetectorAdapter {
  readonly recommendedThreshold?: number;
  detectFaces(
    input: PreparedFaceInput,
    minFacePx?: number,
    minDetectionScore?: number
  ): Promise<DetectedFaceOutput[]>;
  scheduleIdleDispose?(delayMs?: number): void;
  dispose?(): Promise<void>;
}

const FACE_SETTINGS_KEY = 'face_recognition_settings';
const DEFAULT_THRESHOLD = 0.62;
const DEFAULT_MIN_DETECTION_SCORE = 0.5;
const DEFAULT_MIN_RECOGNIZED_FACES = 1;
const DEFAULT_MIN_FACE_PX = 36;
const DEFAULT_MIN_FACE_RATIO = 0.06;

function clampFaceSettings(
  raw: Partial<FaceRecognitionSettings> | undefined,
  defaultDistance: number
): FaceRecognitionSettings {
  const minDetectionScore = Number.isFinite(raw?.minDetectionScore)
    ? Math.max(0.35, Math.min(0.9, Number(raw!.minDetectionScore)))
    : DEFAULT_MIN_DETECTION_SCORE;
  const maxRecognitionDistance = Number.isFinite(raw?.maxRecognitionDistance)
    ? Math.max(0.2, Math.min(0.85, Number(raw!.maxRecognitionDistance)))
    : defaultDistance;
  const minRecognizedFaces = Number.isFinite(raw?.minRecognizedFaces)
    ? Math.max(1, Math.min(20, Math.round(Number(raw!.minRecognizedFaces))))
    : DEFAULT_MIN_RECOGNIZED_FACES;
  return {
    minDetectionScore: Number(minDetectionScore.toFixed(2)),
    maxRecognitionDistance: Number(maxRecognitionDistance.toFixed(2)),
    minRecognizedFaces,
  };
}
const MIN_SOURCE_EDGE_PX = 120;
const MAX_DETECT_EDGE_PX = 512;
const WORKER_RECYCLE_INTERVAL = 800;
const PREFETCH_AHEAD = 3;
const SCAN_MARK_BATCH_SIZE = 50;

type SharpFactory = typeof import('sharp').default;

function tryLoadSharp(): SharpFactory | null {
  try {
    const s = getNodeRequire()('sharp') as SharpFactory;
    s.cache({ memory: 16, files: 0, items: 16 });
    s.concurrency(1);
    return s;
  } catch {
    return null;
  }
}

export class FaceScanCoordinator {
  private matcherCache = new FaceMatcherCache();
  private cacheLoaded = false;
  private lockChain: Promise<void> = Promise.resolve();

  private abortController: AbortController | null = null;
  private paused = false;
  private resumeResolvers: Array<() => void> = [];
  private activeThreshold = DEFAULT_THRESHOLD;
  private activeMinDetectionScore = DEFAULT_MIN_DETECTION_SCORE;
  private activeMinFacePx = DEFAULT_MIN_FACE_PX;
  private activeMinFaceRatio = DEFAULT_MIN_FACE_RATIO;
  private cachedSettings: FaceRecognitionSettings | null = null;
  private nextUnnamedNumber = 1;

  private progress: FaceScanProgress = {
    status: 'idle',
    totalMedia: 0,
    scannedMedia: 0,
    facesDetected: 0,
    namedMatches: 0,
    unnamedClusters: 0,
    currentPath: '',
  };

  private progressListeners = new Set<(progress: FaceScanProgress) => void>();
  private peopleListeners = new Set<(people: PersonProfile[]) => void>();
  private readonly sharpFn: SharpFactory | null;

  constructor(
    private readonly db: IDatabaseAdapter,
    private readonly detector: IFaceDetectorAdapter,
    private readonly faceCropsDir: string,
    private readonly thumbnails?: ThumbnailService
  ) {
    fs.mkdirSync(this.faceCropsDir, { recursive: true });
    this.sharpFn = tryLoadSharp();
    if (this.detector.recommendedThreshold != null) {
      this.activeThreshold = this.detector.recommendedThreshold;
    }
  }

  private getDefaultDistance(): number {
    const sim = this.detector.recommendedThreshold ?? DEFAULT_THRESHOLD;
    return Number((1 - sim).toFixed(2));
  }

  async getSettings(): Promise<FaceRecognitionSettings> {
    if (this.cachedSettings) return { ...this.cachedSettings };
    try {
      const raw = await this.db.getAppSetting(FACE_SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<FaceRecognitionSettings>;
        this.cachedSettings = clampFaceSettings(parsed, this.getDefaultDistance());
        return { ...this.cachedSettings };
      }
    } catch {
      // Fall through to defaults
    }
    this.cachedSettings = clampFaceSettings(undefined, this.getDefaultDistance());
    return { ...this.cachedSettings };
  }

  async updateSettings(
    settings: Partial<FaceRecognitionSettings>
  ): Promise<FaceRecognitionSettings> {
    const merged = clampFaceSettings(
      { ...(await this.getSettings()), ...settings },
      this.getDefaultDistance()
    );
    this.cachedSettings = merged;
    this.activeMinDetectionScore = merged.minDetectionScore;
    this.activeThreshold = distanceToSimilarityThreshold(merged.maxRecognitionDistance);
    await this.db.setAppSetting(FACE_SETTINGS_KEY, JSON.stringify(merged));
    await this.db.flush();
    return { ...merged };
  }

  onProgress(listener: (progress: FaceScanProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  onPeopleUpdated(listener: (people: PersonProfile[]) => void): () => void {
    this.peopleListeners.add(listener);
    return () => this.peopleListeners.delete(listener);
  }

  getProgress(): FaceScanProgress {
    return { ...this.progress };
  }

  private emitProgress(): void {
    const snap = { ...this.progress };
    for (const listener of this.progressListeners) {
      listener(snap);
    }
  }

  private async emitPeopleUpdated(): Promise<void> {
    const people = await this.db.listPeople();
    for (const listener of this.peopleListeners) {
      listener(people);
    }
  }

  private async withClusterLock<T>(task: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.lockChain;
    this.lockChain = prev.then(() => gate);
    await prev;
    try {
      return await task();
    } finally {
      release();
    }
  }

  private async ensureCacheLoaded(): Promise<void> {
    if (this.cacheLoaded) return;
    const clusters = await this.db.getAllPersonClusters();
    this.matcherCache.load(clusters);
    let maxUnnamed = 0;
    for (const c of clusters) {
      const m = /^Person (\d+)$/.exec(c.name);
      if (m) maxUnnamed = Math.max(maxUnnamed, Number(m[1]));
    }
    this.nextUnnamedNumber = maxUnnamed + 1;
    this.cacheLoaded = true;
  }

  pause(): void {
    if (!this.abortController || this.paused) return;
    this.paused = true;
    this.progress.status = 'paused';
    this.emitProgress();
  }

  resume(): void {
    if (!this.abortController || !this.paused) return;
    this.paused = false;
    this.progress.status = 'scanning';
    const resolvers = this.resumeResolvers.splice(0);
    for (const r of resolvers) r();
    this.emitProgress();
  }

  stop(): void {
    if (!this.abortController) return;
    this.abortController.abort();
    this.paused = false;
    const resolvers = this.resumeResolvers.splice(0);
    for (const r of resolvers) r();
  }

  private async waitIfPaused(): Promise<void> {
    if (!this.paused) return;
    await new Promise<void>((resolve) => {
      this.resumeResolvers.push(resolve);
    });
  }

  private async prepareInputBuffer(
    item: PendingFaceMediaRow,
    preferCachedThumbnails = true
  ): Promise<PreparedFaceInput | null> {
    let sourcePath = item.filePath;
    if (item.mediaType === 'video') {
      if (item.thumbPath && fs.existsSync(item.thumbPath)) {
        sourcePath = item.thumbPath;
      } else if (this.thumbnails) {
        const created = await this.thumbnails.getOrCreateThumbnail({
          id: item.id,
          driveId: item.driveId,
          filePath: item.filePath,
          folderPath: path.dirname(item.filePath),
          fileName: path.basename(item.filePath),
          ext: item.ext,
          mediaType: 'video',
          sizeBytes: 0,
          takenAt: 0,
          modifiedAt: 0,
          isFavorite: false,
        });
        if (!created) return null;
        sourcePath = created;
      } else {
        return null;
      }
    } else if (preferCachedThumbnails) {
      if (item.thumbPath && fs.existsSync(item.thumbPath)) {
        sourcePath = item.thumbPath;
      } else if (this.thumbnails) {
        const cachedThumb = this.thumbnails.getExpectedThumbPath(
          item.driveId,
          item.filePath
        );
        if (fs.existsSync(cachedThumb)) {
          sourcePath = cachedThumb;
        }
      }
    }

    if (!fs.existsSync(sourcePath)) return null;
    if (item.ext === '.svg') return null;

    if (this.sharpFn) {
      try {
        const res = await this.sharpFn(sourcePath, {
          failOn: 'none',
          sequentialRead: true,
          limitInputPixels: 268402689,
        })
          .rotate()
          .resize(MAX_DETECT_EDGE_PX, MAX_DETECT_EDGE_PX, {
            fit: 'inside',
            withoutEnlargement: true,
          })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });

        // Skip tiny icons/thumbnails that cannot contain a meaningful face
        if (
          res.info.width < MIN_SOURCE_EDGE_PX &&
          res.info.height < MIN_SOURCE_EDGE_PX
        ) {
          return null;
        }

        return {
          buffer: res.data,
          width: res.info.width,
          height: res.info.height,
          isRawRgba: true,
        };
      } catch {
        return null;
      }
    }

    const raw = await fs.promises.readFile(sourcePath);
    return { buffer: raw, width: 512, height: 512, isRawRgba: false };
  }

  private async saveFaceCrop(
    prepared: PreparedFaceInput,
    box: DetectedFaceOutput,
    detectionId: number
  ): Promise<string | null> {
    if (!this.sharpFn) return null;
    try {
      const pad = 0.25;
      const rawLeft = (box.boxX - box.boxW * pad) * prepared.width;
      const rawTop = (box.boxY - box.boxH * pad) * prepared.height;
      const rawWidth = box.boxW * (1 + pad * 2) * prepared.width;
      const rawHeight = box.boxH * (1 + pad * 2) * prepared.height;

      const left = Math.max(0, Math.floor(rawLeft));
      const top = Math.max(0, Math.floor(rawTop));
      const width = Math.max(
        1,
        Math.min(prepared.width - left, Math.round(rawWidth))
      );
      const height = Math.max(
        1,
        Math.min(prepared.height - top, Math.round(rawHeight))
      );

      const cropPath = path.join(this.faceCropsDir, `${detectionId}.jpg`);
      const sharpInput = prepared.isRawRgba
        ? this.sharpFn(prepared.buffer, {
            raw: {
              width: prepared.width,
              height: prepared.height,
              channels: 4,
            },
          })
        : this.sharpFn(prepared.buffer);

      await sharpInput
        .extract({ left, top, width, height })
        .resize(160, 160, { fit: 'cover' })
        .jpeg({ quality: 82 })
        .toFile(cropPath);
      return cropPath;
    } catch {
      return null;
    }
  }

  private async detectFilteredFaces(
    prepared: PreparedFaceInput,
    minFacePx: number,
    minFaceRatio: number,
    minDetectionScore = this.activeMinDetectionScore
  ): Promise<DetectedFaceOutput[]> {
    const maxEdge = Math.max(prepared.width, prepared.height);
    const effectiveMinPx =
      maxEdge < MAX_DETECT_EDGE_PX
        ? Math.max(16, Math.round(minFacePx * (maxEdge / MAX_DETECT_EDGE_PX)))
        : minFacePx;

    try {
      const rawFaces = await this.detector.detectFaces(
        prepared,
        effectiveMinPx,
        minDetectionScore
      );
      return rawFaces.filter((face) => {
        if (face.embedding.length === 0) return false;
        if (face.score < minDetectionScore) return false;
        const pixelMin = Math.min(
          face.boxW * prepared.width,
          face.boxH * prepared.height
        );
        const ratioMin = Math.min(face.boxW, face.boxH);
        return pixelMin >= effectiveMinPx && ratioMin >= minFaceRatio;
      });
    } catch {
      return [];
    }
  }

  private async assignAndStoreFaces(
    mediaId: number,
    prepared: PreparedFaceInput,
    detected: DetectedFaceOutput[],
    threshold: number,
    savedProfilesOnly = false,
    deferCropWrites = false
  ): Promise<{
    insertedCount: number;
    namedMatched: number;
    cropTask: Promise<void>;
  }> {
    if (detected.length === 0) {
      return { insertedCount: 0, namedMatched: 0, cropTask: Promise.resolve() };
    }

    let namedMatched = 0;
    const matchedFaces: DetectedFaceOutput[] = [];
    const insertedIds = await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();
      const now = Date.now();
      const rowsToInsert: NewFaceDetectionRow[] = [];
      const touchedPersonIds = new Set<number>();

      for (const face of detected) {
        if (face.embedding.length === 0) continue;
        const normEmb = normalizeVector(face.embedding);
        const match = this.matcherCache.findBestMatch(normEmb, threshold);

        if (savedProfilesOnly && (!match || !match.cluster.isNamed)) {
          continue;
        }

        let assignedPersonId: number;
        if (match) {
          assignedPersonId = match.cluster.id;
          this.matcherCache.recordAssignment(assignedPersonId, normEmb);
          if (match.cluster.isNamed) {
            namedMatched += 1;
          }
        } else {
          const newCluster = await this.db.createPerson({
            name: `Person ${this.nextUnnamedNumber++}`,
            isNamed: false,
            centroid: normEmb,
            faceCount: 1,
          });
          this.matcherCache.upsert({
            id: newCluster.id,
            name: newCluster.name,
            isNamed: false,
            centroid: normEmb,
            faceCount: 1,
          });
          assignedPersonId = newCluster.id;
        }

        touchedPersonIds.add(assignedPersonId);
        matchedFaces.push(face);
        rowsToInsert.push({
          mediaId,
          personId: assignedPersonId,
          boxX: face.boxX,
          boxY: face.boxY,
          boxW: face.boxW,
          boxH: face.boxH,
          score: face.score,
          embedding: normEmb,
          createdAt: now,
        });
      }

      if (rowsToInsert.length === 0) {
        return [] as number[];
      }

      const ids = await this.db.insertFaceDetections(rowsToInsert);
      for (const pid of touchedPersonIds) {
        const cluster = this.matcherCache.get(pid);
        await this.db.recomputePersonStats(pid);
        if (cluster) {
          await this.db.updatePerson(pid, { centroid: cluster.centroid });
        }
      }
      return ids;
    });

    const writeCrops = async () => {
      await Promise.all(
        insertedIds.map(async (detId, i) => {
          const face = matchedFaces[i];
          if (!detId || !face) return;
          const cropPath = await this.saveFaceCrop(prepared, face, detId);
          if (cropPath) {
            await this.db.updateFaceCropPath(detId, cropPath);
          }
        })
      );
    };

    const cropTask = writeCrops();
    if (!deferCropWrites) {
      await cropTask;
    }

    return { insertedCount: insertedIds.length, namedMatched, cropTask };
  }

  async scanSingleMedia(
    mediaId: number,
    options: Pick<
      FaceScanOptions,
      'minFacePx' | 'minFaceRatio' | 'similarityThreshold' | 'savedProfilesOnly'
    > = {}
  ): Promise<FaceDetection[]> {
    const item = await this.db.getMediaById(mediaId);
    if (!item) return [];

    const settings = await this.getSettings();
    const minFacePx = options.minFacePx ?? this.activeMinFacePx;
    const minFaceRatio = options.minFaceRatio ?? this.activeMinFaceRatio;
    const minScore = settings.minDetectionScore;
    const threshold =
      options.similarityThreshold ??
      distanceToSimilarityThreshold(settings.maxRecognitionDistance);

    const prepared = await this.prepareInputBuffer(
      {
        id: item.id,
        driveId: item.driveId,
        filePath: item.filePath,
        mediaType: item.mediaType,
        ext: item.ext,
        thumbPath: item.thumbPath,
      },
      false
    );

    if (!prepared) {
      await this.db.markMediaFaceScanned(item.id, Date.now());
      return this.db.getFacesForMedia(item.id);
    }

    await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();
      await this.db.clearFacesForMedia([item.id]);
      const refreshed = await this.db.getAllPersonClusters();
      this.matcherCache.load(refreshed);
    });

    const detected = await this.detectFilteredFaces(
      prepared,
      minFacePx,
      minFaceRatio,
      minScore
    );
    await this.assignAndStoreFaces(
      item.id,
      prepared,
      detected,
      threshold,
      options.savedProfilesOnly ?? false,
      false
    );
    await this.db.markMediaFaceScanned(item.id, Date.now());
    await this.db.flush();
    await this.emitPeopleUpdated();

    if (!this.abortController) {
      this.detector.scheduleIdleDispose?.(15000);
    }

    return this.db.getFacesForMedia(item.id);
  }

  async startScan(options: FaceScanOptions = {}): Promise<FaceScanProgress> {
    if (this.abortController) {
      return this.getProgress();
    }

    const loadedSettings = await this.getSettings();
    this.abortController = new AbortController();
    this.paused = false;
    this.activeMinDetectionScore =
      options.minDetectionScore ?? loadedSettings.minDetectionScore;
    this.activeThreshold =
      options.similarityThreshold ??
      (options.maxRecognitionDistance != null
        ? distanceToSimilarityThreshold(options.maxRecognitionDistance)
        : distanceToSimilarityThreshold(loadedSettings.maxRecognitionDistance));
    this.activeMinFacePx = options.minFacePx ?? DEFAULT_MIN_FACE_PX;
    this.activeMinFaceRatio = options.minFaceRatio ?? DEFAULT_MIN_FACE_RATIO;
    const savedProfilesOnly = options.savedProfilesOnly ?? false;
    const preferCachedThumbnails = options.preferCachedThumbnails ?? true;

    this.progress = {
      status: 'scanning',
      totalMedia: 0,
      scannedMedia: 0,
      facesDetected: 0,
      namedMatches: 0,
      unnamedClusters: 0,
      currentPath: '',
    };
    this.emitProgress();

    try {
      await this.withClusterLock(async () => {
        await this.ensureCacheLoaded();
      });

      if (
        savedProfilesOnly &&
        !this.matcherCache.getAll().some((c) => c.isNamed)
      ) {
        throw new Error(
          'No saved face profiles found. Save at least one face profile first.'
        );
      }

      const pending = await this.db.getMediaPendingFaceScan({
        driveId: options.driveId ?? 'all',
        includeVideos: options.includeVideos ?? false,
        rescanAll: options.rescanAll ?? false,
      });

      if (options.rescanAll && pending.length > 0) {
        await this.withClusterLock(async () => {
          await this.db.clearFacesForMedia(pending.map((p) => p.id));
          const refreshed = await this.db.getAllPersonClusters();
          this.matcherCache.load(refreshed);
        });
      }

      this.progress.totalMedia = pending.length;
      this.emitProgress();

      let lastPeopleEmit = Date.now();
      let lastProgressEmit = Date.now();
      const pendingScannedIds: number[] = [];
      const pendingCropTasks = new Set<Promise<void>>();
      const prefetchMap = new Map<number, Promise<PreparedFaceInput | null>>();

      const schedulePrefetch = (startIdx: number) => {
        const limit = Math.min(pending.length, startIdx + PREFETCH_AHEAD + 1);
        for (let k = startIdx; k < limit; k++) {
          if (!prefetchMap.has(k)) {
            prefetchMap.set(
              k,
              this.prepareInputBuffer(pending[k], preferCachedThumbnails)
            );
          }
        }
      };

      const flushScannedBatch = async () => {
        if (pendingScannedIds.length === 0) return;
        const batch = pendingScannedIds.splice(0, pendingScannedIds.length);
        await this.db.markMediaFaceScannedBatch(batch, Date.now());
      };

      for (let i = 0; i < pending.length; i++) {
        if (this.abortController.signal.aborted) break;
        await this.waitIfPaused();
        if (this.abortController.signal.aborted) break;

        const item = pending[i];
        this.progress.currentPath = item.filePath;
        schedulePrefetch(i);

        const prefetchedPromise = prefetchMap.get(i)!;
        prefetchMap.delete(i);
        const prepared = await prefetchedPromise;

        if (!prepared) {
          this.progress.scannedMedia += 1;
          pendingScannedIds.push(item.id);
          if (pendingScannedIds.length >= SCAN_MARK_BATCH_SIZE) {
            await flushScannedBatch();
          }
          continue;
        }

        const detected = await this.detectFilteredFaces(
          prepared,
          this.activeMinFacePx,
          this.activeMinFaceRatio,
          this.activeMinDetectionScore
        );

        if (this.abortController.signal.aborted) break;

        if (detected.length > 0) {
          const { insertedCount, namedMatched, cropTask } =
            await this.assignAndStoreFaces(
              item.id,
              prepared,
              detected,
              this.activeThreshold,
              savedProfilesOnly,
              true
            );

          pendingCropTasks.add(cropTask);
          void cropTask.finally(() => pendingCropTasks.delete(cropTask));
          if (pendingCropTasks.size >= 8) {
            await Promise.all([...pendingCropTasks]);
          }

          this.progress.facesDetected += insertedCount;
          this.progress.namedMatches += namedMatched;
          this.progress.unnamedClusters = this.matcherCache
            .getAll()
            .filter((c) => !c.isNamed && c.faceCount > 0).length;
        }

        pendingScannedIds.push(item.id);
        this.progress.scannedMedia += 1;

        if (pendingScannedIds.length >= SCAN_MARK_BATCH_SIZE) {
          await flushScannedBatch();
        }

        // Periodically recycle hidden worker window so WebGL/renderer memory stays flat
        if (this.progress.scannedMedia % WORKER_RECYCLE_INTERVAL === 0) {
          await this.detector.dispose?.();
        }

        const now = Date.now();
        if (detected.length > 0 || now - lastProgressEmit >= 150) {
          lastProgressEmit = now;
          this.emitProgress();
        }
        if (detected.length > 0 && now - lastPeopleEmit >= 600) {
          lastPeopleEmit = now;
          await this.emitPeopleUpdated();
        }
      }

      if (pendingCropTasks.size > 0) {
        await Promise.all([...pendingCropTasks]);
      }
      await flushScannedBatch();
      await this.db.flush();
      this.progress.status = this.abortController.signal.aborted
        ? 'stopped'
        : 'completed';
      this.emitProgress();
      await this.emitPeopleUpdated();
      return this.getProgress();
    } catch (error) {
      this.progress.status = 'error';
      this.progress.error = error instanceof Error ? error.message : String(error);
      this.emitProgress();
      return this.getProgress();
    } finally {
      this.abortController = null;
      this.paused = false;
      this.resumeResolvers = [];
      await this.detector.dispose?.();
    }
  }

  /**
   * Saves a Face Profile (works before, during, or after a running scan).
   * Atomically merges all matching past detections/unnamed clusters and updates
   * the live matcher cache so subsequent detections route into this Face Album.
   */
  async saveProfile(input: SaveFaceProfileInput): Promise<SaveFaceProfileResult> {
    const trimmedName = input.name.trim();
    if (!trimmedName && input.mergeIntoPersonId == null) {
      throw new Error('Profile name cannot be empty.');
    }

    const result = await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();

      const seedDetections = input.detectionIds?.length
        ? await this.db.getDetectionsByIds(input.detectionIds)
        : input.sourcePersonId != null
          ? await this.db.getDetectionsByPerson(input.sourcePersonId)
          : [];

      if (seedDetections.length === 0 && input.sourcePersonId == null) {
        throw new Error('No face detections selected for profile.');
      }

      let seedCentroid: Float32Array;
      if (seedDetections.length > 0) {
        seedCentroid = computeNormalizedCentroid(seedDetections.map((d) => d.embedding));
      } else {
        const cached = this.matcherCache.get(input.sourcePersonId!);
        if (!cached) throw new Error('Source face cluster not found.');
        seedCentroid = cached.centroid;
      }

      let targetId: number;
      if (input.mergeIntoPersonId != null) {
        const existingTarget = await this.db.getPersonById(input.mergeIntoPersonId);
        if (!existingTarget) throw new Error('Target profile not found.');
        targetId = existingTarget.id;
        if (!existingTarget.isNamed) {
          await this.db.updatePerson(targetId, {
            isNamed: true,
            name: trimmedName || existingTarget.name,
          });
        }
      } else if (input.sourcePersonId != null && !input.detectionIds?.length) {
        // Promote source cluster directly to named profile
        targetId = input.sourcePersonId;
        await this.db.updatePerson(targetId, {
          name: trimmedName,
          isNamed: true,
        });
      } else {
        const created = await this.db.createPerson({
          name: trimmedName,
          isNamed: true,
          centroid: seedCentroid,
          faceCount: 0,
        });
        targetId = created.id;
      }

      let mergedCount = 0;

      // 1. Reassign source cluster (if merging into another profile)
      if (input.sourcePersonId != null && input.sourcePersonId !== targetId) {
        mergedCount += await this.db.reassignPersonDetections(
          input.sourcePersonId,
          targetId
        );
        this.matcherCache.remove(input.sourcePersonId);
      }

      // 2. Assign explicit detectionIds
      const prevAffectedPersonIds = new Set<number>();
      if (input.detectionIds?.length) {
        for (const d of seedDetections) {
          if (d.personId != null && d.personId !== targetId) {
            prevAffectedPersonIds.add(d.personId);
          }
        }
        await this.db.assignDetectionsToPerson(input.detectionIds, targetId);
        mergedCount += input.detectionIds.length;
      }

      // 3. Retroactively merge all matching unnamed clusters from earlier scans
      const matchingUnnamedClusters = this.matcherCache.findMatchingUnnamedClusters(
        seedCentroid,
        this.activeThreshold,
        new Set([targetId])
      );
      for (const cluster of matchingUnnamedClusters) {
        mergedCount += await this.db.reassignPersonDetections(cluster.id, targetId);
        this.matcherCache.remove(cluster.id);
      }

      // 4. Also sweep any individual unnamed/unassigned detections that match seedCentroid
      const unnamedDets = await this.db.getUnnamedDetections();
      const extraIds: number[] = [];
      for (const det of unnamedDets) {
        if (det.personId === targetId) continue;
        if (cosineSimilarity(det.embedding, seedCentroid) >= this.activeThreshold) {
          extraIds.push(det.id);
          if (det.personId != null) prevAffectedPersonIds.add(det.personId);
        }
      }
      if (extraIds.length > 0) {
        await this.db.assignDetectionsToPerson(extraIds, targetId);
        mergedCount += extraIds.length;
      }

      // 5. Recompute stats & centroid for any partial source clusters + target profile
      for (const pid of prevAffectedPersonIds) {
        const rem = await this.db.getDetectionsByPerson(pid);
        if (rem.length > 0) {
          const cent = computeNormalizedCentroid(rem.map((d) => d.embedding));
          await this.db.updatePerson(pid, { centroid: cent });
          const updated = await this.db.recomputePersonStats(pid);
          if (updated) {
            this.matcherCache.upsert({
              id: updated.id,
              name: updated.name,
              isNamed: updated.isNamed,
              centroid: cent,
              faceCount: updated.faceCount,
              coverDetectionId: updated.coverDetectionId,
            });
          }
        } else {
          await this.db.recomputePersonStats(pid);
        }
      }

      const targetDets = await this.db.getDetectionsByPerson(targetId);
      const finalCentroid =
        targetDets.length > 0
          ? computeNormalizedCentroid(targetDets.map((d) => d.embedding))
          : seedCentroid;
      await this.db.updatePerson(targetId, { centroid: finalCentroid, isNamed: true });
      const finalProfile = await this.db.recomputePersonStats(targetId);
      await this.db.deleteEmptyUnnamedPersons();
      await this.db.flush();

      if (!finalProfile) throw new Error('Failed to load saved profile');

      // Update live matcher cache so future detections during running scan go straight to targetId
      this.matcherCache.upsert({
        id: finalProfile.id,
        name: finalProfile.name,
        isNamed: true,
        centroid: finalCentroid,
        faceCount: finalProfile.faceCount,
        coverDetectionId: finalProfile.coverDetectionId,
      });

      this.progress.unnamedClusters = this.matcherCache
        .getAll()
        .filter((c) => !c.isNamed && c.faceCount > 0).length;

      return { person: finalProfile, mergedCount };
    });

    this.emitProgress();
    await this.emitPeopleUpdated();
    return result;
  }

  async renamePerson(personId: number, name: string): Promise<PersonProfile | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;

    const updated = await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();
      await this.db.updatePerson(personId, { name: trimmed, isNamed: true });
      const person = await this.db.getPersonById(personId);
      const cached = this.matcherCache.get(personId);
      if (cached && person) {
        this.matcherCache.upsert({
          ...cached,
          name: person.name,
          isNamed: true,
        });
      }
      await this.db.flush();
      return person;
    });

    await this.emitPeopleUpdated();
    return updated;
  }

  async mergePeople(
    sourcePersonId: number,
    targetPersonId: number
  ): Promise<PersonProfile | null> {
    if (sourcePersonId === targetPersonId) {
      return this.db.getPersonById(targetPersonId);
    }

    const updated = await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();
      await this.db.reassignPersonDetections(sourcePersonId, targetPersonId);
      this.matcherCache.remove(sourcePersonId);

      const dets = await this.db.getDetectionsByPerson(targetPersonId);
      if (dets.length > 0) {
        const centroid = computeNormalizedCentroid(dets.map((d) => d.embedding));
        await this.db.updatePerson(targetPersonId, { centroid });
        const profile = await this.db.recomputePersonStats(targetPersonId);
        if (profile) {
          this.matcherCache.upsert({
            id: profile.id,
            name: profile.name,
            isNamed: profile.isNamed,
            centroid,
            faceCount: profile.faceCount,
            coverDetectionId: profile.coverDetectionId,
          });
        }
        await this.db.flush();
        return profile;
      }
      const profile = await this.db.recomputePersonStats(targetPersonId);
      await this.db.flush();
      return profile;
    });

    await this.emitPeopleUpdated();
    return updated;
  }

  async unassignDetection(detectionId: number): Promise<void> {
    await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();
      const prevPersonId = await this.db.unassignDetection(detectionId);
      if (prevPersonId != null) {
        const dets = await this.db.getDetectionsByPerson(prevPersonId);
        if (dets.length > 0) {
          const centroid = computeNormalizedCentroid(dets.map((d) => d.embedding));
          await this.db.updatePerson(prevPersonId, { centroid });
          const profile = await this.db.recomputePersonStats(prevPersonId);
          if (profile) {
            this.matcherCache.upsert({
              id: profile.id,
              name: profile.name,
              isNamed: profile.isNamed,
              centroid,
              faceCount: profile.faceCount,
              coverDetectionId: profile.coverDetectionId,
            });
          }
        } else {
          await this.db.deleteEmptyUnnamedPersons();
          const stillExists = await this.db.getPersonById(prevPersonId);
          if (!stillExists) this.matcherCache.remove(prevPersonId);
        }
      }
      await this.db.flush();
    });

    await this.emitPeopleUpdated();
  }

  /**
   * Re-groups stored face embeddings using the given (or persisted) Facial Recognition
   * Settings without re-running neural network inference on source image files.
   */
  async regroupFaces(
    nextSettings?: Partial<FaceRecognitionSettings>
  ): Promise<FaceRegroupResult> {
    const settings = nextSettings
      ? await this.updateSettings(nextSettings)
      : await this.getSettings();
    const similarityThreshold = distanceToSimilarityThreshold(
      settings.maxRecognitionDistance
    );

    const summary = await this.withClusterLock(async () => {
      await this.db.resetUnnamedPersonAssignments();
      const allDetections = await this.db.getAllDetectionsWithScores();

      // Recompute named profile centroids from their preserved detections
      const namedDetsByPerson = new Map<number, Float32Array[]>();
      const unassignedCandidates = [];

      for (const det of allDetections) {
        if (det.isNamedPerson && det.personId != null) {
          const list = namedDetsByPerson.get(det.personId) ?? [];
          list.push(det.embedding);
          namedDetsByPerson.set(det.personId, list);
        } else if (det.score >= settings.minDetectionScore) {
          unassignedCandidates.push(det);
        }
      }

      const existingPeople = await this.db.listPeople();
      const namedCache = new FaceMatcherCache();
      for (const p of existingPeople) {
        if (!p.isNamed) continue;
        const embs = namedDetsByPerson.get(p.id);
        const centroid =
          embs && embs.length > 0
            ? computeNormalizedCentroid(embs)
            : new Float32Array(0);
        if (centroid.length > 0) {
          await this.db.updatePerson(p.id, { centroid });
          namedCache.upsert({
            id: p.id,
            name: p.name,
            isNamed: true,
            centroid,
            faceCount: p.faceCount,
            coverDetectionId: p.coverDetectionId,
          });
        }
      }

      // First match unassigned detections against saved named profiles
      let namedMatches = 0;
      const namedAssignments = new Map<number, number[]>();
      const remainingForClustering = [];

      for (const det of unassignedCandidates) {
        const match = namedCache.findBestMatch(det.embedding, similarityThreshold);
        if (match && match.cluster.isNamed) {
          const ids = namedAssignments.get(match.cluster.id) ?? [];
          ids.push(det.id);
          namedAssignments.set(match.cluster.id, ids);
          namedMatches++;
        } else {
          remainingForClustering.push(det);
        }
      }

      for (const [personId, detIds] of namedAssignments.entries()) {
        await this.db.assignDetectionsToPerson(detIds, personId);
        const updatedDets = await this.db.getDetectionsByPerson(personId);
        if (updatedDets.length > 0) {
          await this.db.updatePerson(personId, {
            centroid: computeNormalizedCentroid(updatedDets.map((d) => d.embedding)),
          });
        }
        await this.db.recomputePersonStats(personId);
      }

      // Cluster remaining unnamed faces by distance
      const clusters = clusterEmbeddingsGreedy(
        remainingForClustering.map((d) => ({ id: d.id, embedding: d.embedding })),
        similarityThreshold
      );

      let unnamedNum = 1;
      let unnamedClusters = 0;
      let hiddenBelowMin = 0;

      for (const cluster of clusters) {
        const created = await this.db.createPerson({
          name: `Person ${unnamedNum++}`,
          isNamed: false,
          centroid: cluster.centroid,
          faceCount: cluster.detectionIds.length,
        });
        await this.db.assignDetectionsToPerson(cluster.detectionIds, created.id);
        const stats = await this.db.recomputePersonStats(created.id);
        const count = stats?.faceCount ?? cluster.detectionIds.length;
        unnamedClusters++;
        if (count < settings.minRecognizedFaces) {
          hiddenBelowMin++;
        }
      }

      this.nextUnnamedNumber = unnamedNum;
      const refreshedClusters = await this.db.getAllPersonClusters();
      this.matcherCache.load(refreshedClusters);
      this.cacheLoaded = true;
      await this.db.flush();

      return { namedMatches, unnamedClusters, hiddenBelowMin };
    });

    this.progress.unnamedClusters = summary.unnamedClusters;
    this.emitProgress();
    await this.emitPeopleUpdated();
    return summary;
  }

  /**
   * Separates selected face detections into a new named profile or new unnamed cluster,
   * updating centroids and counts cleanly for all affected profiles.
   */
  async separateDetections(
    detectionIds: number[],
    newName?: string
  ): Promise<PersonProfile | null> {
    if (detectionIds.length === 0) return null;

    const trimmed = newName?.trim() ?? '';
    if (trimmed) {
      const saved = await this.saveProfile({ name: trimmed, detectionIds });
      return saved.person;
    }

    const createdProfile = await this.withClusterLock(async () => {
      await this.ensureCacheLoaded();
      const dets = await this.db.getDetectionsByIds(detectionIds);
      if (dets.length === 0) return null;

      const prevPersonIds = new Set<number>();
      for (const d of dets) {
        if (d.personId != null) prevPersonIds.add(d.personId);
      }

      const centroid = computeNormalizedCentroid(dets.map((d) => d.embedding));
      const newCluster = await this.db.createPerson({
        name: `Person ${this.nextUnnamedNumber++}`,
        isNamed: false,
        centroid,
        faceCount: dets.length,
      });

      await this.db.assignDetectionsToPerson(
        dets.map((d) => d.id),
        newCluster.id
      );

      for (const pid of prevPersonIds) {
        const rem = await this.db.getDetectionsByPerson(pid);
        if (rem.length > 0) {
          const cent = computeNormalizedCentroid(rem.map((d) => d.embedding));
          await this.db.updatePerson(pid, { centroid: cent });
          const updated = await this.db.recomputePersonStats(pid);
          if (updated) {
            this.matcherCache.upsert({
              id: updated.id,
              name: updated.name,
              isNamed: updated.isNamed,
              centroid: cent,
              faceCount: updated.faceCount,
              coverDetectionId: updated.coverDetectionId,
            });
          }
        } else {
          await this.db.recomputePersonStats(pid);
        }
      }

      const finalProfile = await this.db.recomputePersonStats(newCluster.id);
      await this.db.deleteEmptyUnnamedPersons();
      for (const pid of prevPersonIds) {
        const stillExists = await this.db.getPersonById(pid);
        if (!stillExists) this.matcherCache.remove(pid);
      }

      if (finalProfile) {
        this.matcherCache.upsert({
          id: finalProfile.id,
          name: finalProfile.name,
          isNamed: false,
          centroid,
          faceCount: finalProfile.faceCount,
          coverDetectionId: finalProfile.coverDetectionId,
        });
      }

      await this.db.flush();
      return finalProfile;
    });

    await this.emitPeopleUpdated();
    return createdProfile;
  }
}
