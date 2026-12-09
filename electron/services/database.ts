import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { BetterSqlite3DatabaseAdapter } from './betterSqliteDatabase.ts';
import { getNodeRequire } from './cjsRequire.ts';
import {
  bufferToFloat32,
  float32ToBuffer,
  type PersonClusterEntry,
} from './faceMatcher.ts';
import type {
  FaceDetection,
  FolderCardInfo,
  FolderContentsResult,
  FolderNode,
  GeoMediaPoint,
  MediaItem,
  MediaQuery,
  MediaQueryResult,
  NewMediaItem,
  OcrCategory,
  OcrCategoryCounts,
  PersonProfile,
  PlaceSummary,
  PlacesSummaryResult,
  StorageDevice,
} from '../../src/shared/types.ts';

export interface DriveRecord {
  id: string;
  name: string;
  mountPath: string;
  kind: StorageDevice['kind'];
  totalBytes: number;
  freeBytes: number;
  lastScannedAt?: number;
  isCustom: boolean;
  mediaCount: number;
}

export interface ExistingFileStat {
  id: number;
  modifiedAt: number;
  sizeBytes: number;
}

export interface PendingFaceMediaRow {
  id: number;
  driveId: string;
  filePath: string;
  mediaType: 'image' | 'video';
  ext: string;
  thumbPath?: string;
}

export interface NewFaceDetectionRow {
  mediaId: number;
  personId?: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
  score: number;
  embedding: Float32Array;
  cropPath?: string;
  createdAt: number;
}

export interface StoredDetectionEmbedding {
  id: number;
  mediaId: number;
  personId?: number;
  embedding: Float32Array;
}

export interface StoredDetectionWithScore extends StoredDetectionEmbedding {
  score: number;
  isNamedPerson: boolean;
}

export interface CachedGeocodeEntry {
  coordKey: string;
  latitude: number;
  longitude: number;
  placeName?: string;
  city?: string;
  region?: string;
  country?: string;
  source: 'offline' | 'nominatim';
  updatedAt: number;
}

export interface PendingGeocodeMediaRow {
  id: number;
  driveId: string;
  latitude: number;
  longitude: number;
  placeName?: string;
  city?: string;
  region?: string;
  country?: string;
}

export interface ExifBackfillRow {
  id: number;
  exifJson: string;
}

export interface MediaGeoUpdate {
  id: number;
  latitude?: number;
  longitude?: number;
  placeName?: string;
  city?: string;
  region?: string;
  country?: string;
  geocodeSource?: 'offline' | 'nominatim';
}

export interface DuplicateHashCandidateRow {
  id: number;
  driveId: string;
  filePath: string;
  fileName: string;
  mediaType: 'image' | 'video';
  sizeBytes: number;
  modifiedAt: number;
  width?: number;
  height?: number;
  takenAt: number;
  thumbPath?: string;
  fileHash?: string;
  dhash?: string;
  hashMtime?: number;
}

export interface DuplicateIndexedMediaItem extends MediaItem {
  fileHash?: string;
  dhash?: string;
}

export interface MediaHashUpdate {
  id: number;
  fileHash?: string;
  dhash?: string;
  hashMtime: number;
}

export interface FolderStatsRow {
  driveId: string;
  folderPath: string;
  count: number;
  totalBytes: number;
}

export interface PendingOcrMediaRow {
  id: number;
  driveId: string;
  filePath: string;
  ext: string;
  thumbPath?: string;
}

export interface MediaOcrUpdate {
  id: number;
  ocrText: string;
  ocrCategory?: OcrCategory;
  ocrTags?: string[];
  ocrScannedAt: number;
}

/**
 * Abstract persistence interface so the zero-native-addon `sql.js` adapter
 * can be swapped with a native `better-sqlite3` adapter without changing callers.
 */
export interface IDatabaseAdapter {
  init(): Promise<void>;
  upsertDrive(drive: Omit<DriveRecord, 'mediaCount'>): Promise<void>;
  markDriveScanned(driveId: string, timestamp: number): Promise<void>;
  getDrives(): Promise<DriveRecord[]>;
  getCustomDrives(): Promise<DriveRecord[]>;
  deleteDrive(driveId: string): Promise<void>;
  getMediaCountsByDrive(): Promise<Record<string, number>>;
  getExistingFileStatsForDrive(driveId: string): Promise<Map<string, ExistingFileStat>>;
  upsertMediaBatch(items: NewMediaItem[]): Promise<void>;
  pruneMissingMediaForDrive(driveId: string, seenPaths: Set<string>): Promise<number>;
  queryMedia(query: MediaQuery): Promise<MediaQueryResult>;
  getMediaById(id: number): Promise<MediaItem | null>;
  getMediaByIds(ids: number[]): Promise<MediaItem[]>;
  getFoldersForDrive(driveId: string | 'all', driveMountPath?: string): Promise<FolderNode[]>;
  toggleFavorite(id: number): Promise<MediaItem | null>;
  deleteMediaByIds(ids: number[]): Promise<void>;
  updateMediaThumbPath(id: number, thumbPath: string): Promise<void>;
  updateMediaVideoMetadata(
    id: number,
    meta: { width?: number; height?: number; durationSec?: number; thumbPath?: string }
  ): Promise<void>;
  getMediaPendingFaceScan(options: {
    driveId?: string | 'all';
    includeVideos?: boolean;
    rescanAll?: boolean;
  }): Promise<PendingFaceMediaRow[]>;
  markMediaFaceScanned(mediaId: number, timestamp: number): Promise<void>;
  markMediaFaceScannedBatch(mediaIds: number[], timestamp: number): Promise<void>;
  clearFacesForMedia(mediaIds: number[]): Promise<void>;
  insertFaceDetections(rows: NewFaceDetectionRow[]): Promise<number[]>;
  updateFaceCropPath(detectionId: number, cropPath: string): Promise<void>;
  getFaceCropPath(detectionId: number): Promise<string | null>;
  getAllPersonClusters(): Promise<PersonClusterEntry[]>;
  listPeople(): Promise<PersonProfile[]>;
  getPersonById(personId: number): Promise<PersonProfile | null>;
  createPerson(input: {
    name: string;
    isNamed: boolean;
    centroid: Float32Array;
    faceCount?: number;
    coverDetectionId?: number;
  }): Promise<PersonProfile>;
  updatePerson(
    personId: number,
    patch: {
      name?: string;
      isNamed?: boolean;
      centroid?: Float32Array;
      faceCount?: number;
      coverDetectionId?: number | null;
    }
  ): Promise<void>;
  reassignPersonDetections(fromPersonId: number, toPersonId: number): Promise<number>;
  assignDetectionsToPerson(detectionIds: number[], personId: number): Promise<void>;
  getDetectionsByPerson(personId: number): Promise<StoredDetectionEmbedding[]>;
  getDetectionsByIds(detectionIds: number[]): Promise<StoredDetectionEmbedding[]>;
  getUnnamedDetections(): Promise<StoredDetectionEmbedding[]>;
  getFacesForMedia(mediaId: number): Promise<FaceDetection[]>;
  unassignDetection(detectionId: number): Promise<number | undefined>;
  recomputePersonStats(personId: number): Promise<PersonProfile | null>;
  deleteEmptyUnnamedPersons(): Promise<void>;
  getGeoPoints(driveId: string | 'all'): Promise<GeoMediaPoint[]>;
  getPlacesSummary(driveId: string | 'all'): Promise<PlacesSummaryResult>;
  getMediaMissingLatLonFromExif(): Promise<ExifBackfillRow[]>;
  getMediaMissingOfflinePlace(): Promise<PendingGeocodeMediaRow[]>;
  getMediaPendingOnlineGeocode(driveId?: string | 'all'): Promise<PendingGeocodeMediaRow[]>;
  updateMediaGeoBatch(updates: MediaGeoUpdate[]): Promise<void>;
  getGeocodeCache(coordKey: string): Promise<CachedGeocodeEntry | null>;
  upsertGeocodeCache(entry: CachedGeocodeEntry): Promise<void>;
  getFolderContents(
    driveId: string | 'all',
    folderPath: string | null
  ): Promise<FolderContentsResult>;
  getExactSizeCollisionCandidates(
    driveId: string | 'all'
  ): Promise<DuplicateHashCandidateRow[]>;
  getImagesForPerceptualHash(
    driveId: string | 'all'
  ): Promise<DuplicateHashCandidateRow[]>;
  updateMediaHashesBatch(updates: MediaHashUpdate[]): Promise<void>;
  getDuplicateSummaryItems(
    driveId: string | 'all'
  ): Promise<DuplicateIndexedMediaItem[]>;
  getAppSetting(key: string): Promise<string | null>;
  setAppSetting(key: string, value: string): Promise<void>;
  getAllDetectionsWithScores(): Promise<StoredDetectionWithScore[]>;
  resetUnnamedPersonAssignments(): Promise<void>;
  getMediaPendingOcrScan(options: {
    driveId?: string | 'all';
    rescanAll?: boolean;
  }): Promise<PendingOcrMediaRow[]>;
  updateMediaOcrBatch(updates: MediaOcrUpdate[]): Promise<void>;
  clearOcrResults(driveId?: string | 'all'): Promise<void>;
  getOcrCategoryCounts(driveId: string | 'all'): Promise<OcrCategoryCounts>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

export const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS drives (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    mount_path TEXT NOT NULL,
    kind TEXT NOT NULL,
    total_bytes INTEGER NOT NULL DEFAULT 0,
    free_bytes INTEGER NOT NULL DEFAULT 0,
    last_scanned_at INTEGER,
    is_custom INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS media_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drive_id TEXT NOT NULL,
    file_path TEXT NOT NULL UNIQUE,
    folder_path TEXT NOT NULL,
    file_name TEXT NOT NULL,
    ext TEXT NOT NULL,
    media_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    width INTEGER,
    height INTEGER,
    duration_sec REAL,
    taken_at INTEGER NOT NULL,
    modified_at INTEGER NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    camera_make TEXT,
    camera_model TEXT,
    exif_json TEXT,
    thumb_path TEXT,
    face_scanned_at INTEGER,
    latitude REAL,
    longitude REAL,
    place_name TEXT,
    city TEXT,
    region TEXT,
    country TEXT,
    geocode_source TEXT,
    file_hash TEXT,
    dhash TEXT,
    hash_mtime INTEGER,
    ocr_text TEXT,
    ocr_category TEXT,
    ocr_tags TEXT,
    ocr_scanned_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_media_drive_taken ON media_items(drive_id, taken_at DESC);
  CREATE INDEX IF NOT EXISTS idx_media_drive_folder ON media_items(drive_id, folder_path);
  CREATE INDEX IF NOT EXISTS idx_media_type ON media_items(media_type);
  CREATE INDEX IF NOT EXISTS idx_media_favorite ON media_items(is_favorite);
  CREATE INDEX IF NOT EXISTS idx_media_name ON media_items(file_name);

  CREATE TABLE IF NOT EXISTS geocode_cache (
    coord_key TEXT PRIMARY KEY,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    place_name TEXT,
    city TEXT,
    region TEXT,
    country TEXT,
    source TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS persons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    is_named INTEGER NOT NULL DEFAULT 0,
    cover_detection_id INTEGER,
    centroid_blob BLOB NOT NULL,
    face_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS face_detections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    media_id INTEGER NOT NULL,
    person_id INTEGER,
    box_x REAL NOT NULL,
    box_y REAL NOT NULL,
    box_w REAL NOT NULL,
    box_h REAL NOT NULL,
    score REAL NOT NULL,
    embedding_blob BLOB NOT NULL,
    crop_path TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_faces_media ON face_detections(media_id);
  CREATE INDEX IF NOT EXISTS idx_faces_person ON face_detections(person_id);

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

function resolveSqlWasmPath(): string {
  const candidates: string[] = [];
  try {
    const resolved = getNodeRequire().resolve('sql.js/dist/sql-wasm.wasm');
    candidates.push(resolved);
  } catch {
    // Fallback below
  }
  candidates.push(
    path.join(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm'),
    path.join(process.resourcesPath ?? '', 'sql-wasm.wasm'),
    path.join(process.resourcesPath ?? '', 'app.asar.unpacked/node_modules/sql.js/dist/sql-wasm.wasm')
  );
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not locate sql-wasm.wasm for sql.js initialization.');
}

export const GEO_MIGRATION_COLUMNS: Array<{ name: string; ddl: string }> = [
  { name: 'face_scanned_at', ddl: 'INTEGER' },
  { name: 'latitude', ddl: 'REAL' },
  { name: 'longitude', ddl: 'REAL' },
  { name: 'place_name', ddl: 'TEXT' },
  { name: 'city', ddl: 'TEXT' },
  { name: 'region', ddl: 'TEXT' },
  { name: 'country', ddl: 'TEXT' },
  { name: 'geocode_source', ddl: 'TEXT' },
  { name: 'file_hash', ddl: 'TEXT' },
  { name: 'dhash', ddl: 'TEXT' },
  { name: 'hash_mtime', ddl: 'INTEGER' },
  { name: 'ocr_text', ddl: 'TEXT' },
  { name: 'ocr_category', ddl: 'TEXT' },
  { name: 'ocr_tags', ddl: 'TEXT' },
  { name: 'ocr_scanned_at', ddl: 'INTEGER' },
];

export const GEO_INDEX_SQL: string[] = [
  'CREATE INDEX IF NOT EXISTS idx_media_face_scanned ON media_items(face_scanned_at)',
  'CREATE INDEX IF NOT EXISTS idx_media_lat_lon ON media_items(latitude, longitude)',
  'CREATE INDEX IF NOT EXISTS idx_media_country ON media_items(country)',
  'CREATE INDEX IF NOT EXISTS idx_media_city ON media_items(city)',
  'CREATE INDEX IF NOT EXISTS idx_media_size ON media_items(size_bytes)',
  'CREATE INDEX IF NOT EXISTS idx_media_file_hash ON media_items(file_hash)',
  'CREATE INDEX IF NOT EXISTS idx_media_dhash ON media_items(dhash)',
  'CREATE INDEX IF NOT EXISTS idx_media_ocr_cat ON media_items(ocr_category)',
  'CREATE INDEX IF NOT EXISTS idx_media_ocr_scanned ON media_items(ocr_scanned_at)',
];

function isWindowsDriveOrUncPath(p: string): boolean {
  return /^[A-Za-z]:|^\\\\/.test(p) || p.includes('\\');
}

function pathLibFor(p: string): typeof path.posix {
  return isWindowsDriveOrUncPath(p) ? path.win32 : path.posix;
}

export function normalizeFolderKey(folderPath: string): string {
  const pLib = pathLibFor(folderPath);
  const norm = pLib.normalize(folderPath);
  const parsed = pLib.parse(norm);
  if (parsed.root && norm === parsed.root) {
    return norm;
  }
  return norm.replace(/[\\/]+$/, '') || norm;
}

/**
 * Shared SQL WHERE-clause builder for `media_items` queries across adapters.
 */
export function buildMediaQueryWhere(query: MediaQuery): {
  whereClause: string;
  params: Array<string | number>;
} {
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (query.driveId !== 'all') {
    conditions.push('drive_id = ?');
    params.push(query.driveId);
  }

  if (query.mediaType && query.mediaType !== 'all') {
    conditions.push('media_type = ?');
    params.push(query.mediaType);
  }

  if (query.favoritesOnly) {
    conditions.push('is_favorite = 1');
  }

  if (query.folderPath) {
    const normalized = normalizeFolderKey(query.folderPath);
    if (query.folderRecursive === false) {
      conditions.push('folder_path = ?');
      params.push(normalized);
    } else if (normalized.endsWith('\\') || normalized.endsWith('/')) {
      conditions.push('(folder_path = ? OR folder_path LIKE ?)');
      params.push(normalized, `${normalized}%`);
    } else {
      conditions.push('(folder_path = ? OR folder_path LIKE ? OR folder_path LIKE ?)');
      params.push(normalized, `${normalized}\\%`, `${normalized}/%`);
    }
  }

  const personFilterIds = Array.from(
    new Set([
      ...(query.personId != null ? [query.personId] : []),
      ...(query.personIds ?? []),
    ])
  );
  if (personFilterIds.length > 0) {
    if (query.personMatchMode === 'any') {
      const placeholders = personFilterIds.map(() => '?').join(', ');
      conditions.push(
        `EXISTS (SELECT 1 FROM face_detections fd WHERE fd.media_id = media_items.id AND fd.person_id IN (${placeholders}))`
      );
      params.push(...personFilterIds);
    } else {
      for (const pid of personFilterIds) {
        conditions.push(
          'EXISTS (SELECT 1 FROM face_detections fd WHERE fd.media_id = media_items.id AND fd.person_id = ?)'
        );
        params.push(pid);
      }
    }
  }

  if (query.country) {
    conditions.push('country = ?');
    params.push(query.country);
  }

  if (query.city) {
    conditions.push('city = ?');
    params.push(query.city);
  }

  if (query.hasLocation) {
    conditions.push('latitude IS NOT NULL AND longitude IS NOT NULL');
  }

  if (query.bounds) {
    conditions.push('latitude BETWEEN ? AND ?');
    params.push(query.bounds.south, query.bounds.north);
    if (query.bounds.west <= query.bounds.east) {
      conditions.push('longitude BETWEEN ? AND ?');
      params.push(query.bounds.west, query.bounds.east);
    } else {
      conditions.push('(longitude >= ? OR longitude <= ?)');
      params.push(query.bounds.west, query.bounds.east);
    }
  }

  if (query.ocrCategory === 'all_text') {
    conditions.push("ocr_category = 'greeting'");
  } else if (query.ocrCategory) {
    conditions.push('ocr_category = ?');
    params.push(query.ocrCategory);
  }

  if (query.ocrTag) {
    conditions.push('ocr_tags LIKE ?');
    params.push(`%"${query.ocrTag}"%`);
  }

  if (query.search && query.search.trim().length > 0) {
    const term = `%${query.search.trim()}%`;
    conditions.push(
      '(file_name LIKE ? OR folder_path LIKE ? OR camera_model LIKE ? OR camera_make LIKE ? OR place_name LIKE ? OR city LIKE ? OR region LIKE ? OR country LIKE ? OR ocr_text LIKE ? OR ocr_tags LIKE ?)'
    );
    params.push(term, term, term, term, term, term, term, term, term, term);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereClause, params };
}

/**
 * Aggregates geotagged rows (pre-sorted newest-first) into Country and City summaries.
 */
export function buildPlacesSummaryFromRows(
  rows: Array<{
    id: number;
    latitude: number;
    longitude: number;
    city?: string | null;
    region?: string | null;
    country?: string | null;
    geocode_source?: string | null;
  }>
): PlacesSummaryResult {
  let pendingEnrichment = 0;
  const countryMap = new Map<
    string,
    {
      name: string;
      count: number;
      coverMediaId: number;
      latSum: number;
      lonSum: number;
    }
  >();
  const cityMap = new Map<
    string,
    {
      name: string;
      city: string;
      region?: string;
      country?: string;
      count: number;
      coverMediaId: number;
      latSum: number;
      lonSum: number;
    }
  >();

  for (const row of rows) {
    const id = Number(row.id);
    const lat = Number(row.latitude);
    const lon = Number(row.longitude);
    const country = row.country ? String(row.country).trim() : '';
    const city = row.city ? String(row.city).trim() : '';
    const region = row.region ? String(row.region).trim() : undefined;
    const source = row.geocode_source ? String(row.geocode_source) : '';

    if (source !== 'nominatim') {
      pendingEnrichment++;
    }

    if (country) {
      const existing = countryMap.get(country);
      if (existing) {
        existing.count++;
        existing.latSum += lat;
        existing.lonSum += lon;
      } else {
        countryMap.set(country, {
          name: country,
          count: 1,
          coverMediaId: id,
          latSum: lat,
          lonSum: lon,
        });
      }
    }

    if (city) {
      const key = `${city}||${country}`;
      const existing = cityMap.get(key);
      if (existing) {
        existing.count++;
        existing.latSum += lat;
        existing.lonSum += lon;
      } else {
        cityMap.set(key, {
          name: country ? `${city}, ${country}` : city,
          city,
          region: region || undefined,
          country: country || undefined,
          count: 1,
          coverMediaId: id,
          latSum: lat,
          lonSum: lon,
        });
      }
    }
  }

  const countries: PlaceSummary[] = Array.from(countryMap.values())
    .map((c) => ({
      name: c.name,
      country: c.name,
      count: c.count,
      coverMediaId: c.coverMediaId,
      latitude: c.latSum / c.count,
      longitude: c.lonSum / c.count,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const cities: PlaceSummary[] = Array.from(cityMap.values())
    .map((c) => ({
      name: c.name,
      city: c.city,
      region: c.region,
      country: c.country,
      count: c.count,
      coverMediaId: c.coverMediaId,
      latitude: c.latSum / c.count,
      longitude: c.lonSum / c.count,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return {
    totalGeotagged: rows.length,
    pendingEnrichment,
    countries,
    cities,
  };
}

export function rowToDuplicateCandidate(
  row: Record<string, unknown>
): DuplicateHashCandidateRow {
  return {
    id: Number(row.id),
    driveId: String(row.drive_id),
    filePath: String(row.file_path),
    fileName: String(row.file_name),
    mediaType: row.media_type === 'video' ? 'video' : 'image',
    sizeBytes: Number(row.size_bytes),
    modifiedAt: Number(row.modified_at),
    width: row.width != null ? Number(row.width) : undefined,
    height: row.height != null ? Number(row.height) : undefined,
    takenAt: Number(row.taken_at),
    thumbPath: row.thumb_path != null ? String(row.thumb_path) : undefined,
    fileHash: row.file_hash != null ? String(row.file_hash) : undefined,
    dhash: row.dhash != null ? String(row.dhash) : undefined,
    hashMtime: row.hash_mtime != null ? Number(row.hash_mtime) : undefined,
  };
}

export function parseOcrRowFields(row: Record<string, unknown>): Pick<
  MediaItem,
  'ocrText' | 'ocrCategory' | 'ocrTags' | 'ocrScannedAt'
> {
  let ocrTags: string[] | undefined;
  if (row.ocr_tags != null && String(row.ocr_tags).trim() !== '') {
    try {
      const parsed = JSON.parse(String(row.ocr_tags));
      if (Array.isArray(parsed)) ocrTags = parsed.map(String);
    } catch {
      ocrTags = undefined;
    }
  }
  const cat = row.ocr_category != null ? String(row.ocr_category) : undefined;
  return {
    ocrText: row.ocr_text != null ? String(row.ocr_text) : undefined,
    ocrCategory:
      cat === 'document' ||
      cat === 'greeting' ||
      cat === 'receipt' ||
      cat === 'ticket' ||
      cat === 'note' ||
      cat === 'screenshot' ||
      cat === 'other'
        ? cat
        : undefined,
    ocrTags,
    ocrScannedAt: row.ocr_scanned_at != null ? Number(row.ocr_scanned_at) : undefined,
  };
}

export function buildOcrCountsFromRows(
  rows: Array<{ ocr_category?: string | null; ocr_tags?: string | null }>
): OcrCategoryCounts {
  const categories: Record<OcrCategory, number> = {
    document: 0,
    greeting: 0,
    receipt: 0,
    ticket: 0,
    note: 0,
    screenshot: 0,
    other: 0,
  };
  const tags: Record<string, number> = {};

  for (const row of rows) {
    const cat = row.ocr_category ? String(row.ocr_category) : 'other';
    if (cat in categories) {
      categories[cat as OcrCategory] += 1;
    } else {
      categories.other += 1;
    }
    if (row.ocr_tags) {
      try {
        const parsed = JSON.parse(String(row.ocr_tags));
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            const key = String(t);
            tags[key] = (tags[key] ?? 0) + 1;
          }
        }
      } catch {
        // ignore malformed tags
      }
    }
  }

  return {
    totalWithText: rows.length,
    categories,
    tags,
  };
}

function rowToMediaItem(row: Record<string, unknown>): MediaItem {
  return {
    id: Number(row.id),
    driveId: String(row.drive_id),
    filePath: String(row.file_path),
    folderPath: String(row.folder_path),
    fileName: String(row.file_name),
    ext: String(row.ext),
    mediaType: row.media_type === 'video' ? 'video' : 'image',
    sizeBytes: Number(row.size_bytes),
    width: row.width != null ? Number(row.width) : undefined,
    height: row.height != null ? Number(row.height) : undefined,
    durationSec: row.duration_sec != null ? Number(row.duration_sec) : undefined,
    takenAt: Number(row.taken_at),
    modifiedAt: Number(row.modified_at),
    isFavorite: Number(row.is_favorite) === 1,
    cameraMake: row.camera_make != null ? String(row.camera_make) : undefined,
    cameraModel: row.camera_model != null ? String(row.camera_model) : undefined,
    exifJson: row.exif_json != null ? String(row.exif_json) : undefined,
    thumbPath: row.thumb_path != null ? String(row.thumb_path) : undefined,
    latitude: row.latitude != null ? Number(row.latitude) : undefined,
    longitude: row.longitude != null ? Number(row.longitude) : undefined,
    placeName: row.place_name != null ? String(row.place_name) : undefined,
    city: row.city != null ? String(row.city) : undefined,
    region: row.region != null ? String(row.region) : undefined,
    country: row.country != null ? String(row.country) : undefined,
    geocodeSource:
      row.geocode_source === 'offline' || row.geocode_source === 'nominatim'
        ? row.geocode_source
        : undefined,
    ...parseOcrRowFields(row),
  };
}

export function buildFolderTree(
  folderCounts: Array<{ folderPath: string; count: number }>,
  rootMountPath?: string
): FolderNode[] {
  const rootLib = pathLibFor(rootMountPath || folderCounts[0]?.folderPath || '');
  const normalizedRoot = rootMountPath
    ? rootLib.normalize(rootMountPath).replace(/[\\/]+$/, '')
    : '';
  const nodeMap = new Map<string, FolderNode>();
  const roots: FolderNode[] = [];

  // Sort shallowest paths first so parents exist or get created cleanly
  const sorted = [...folderCounts].sort(
    (a, b) => a.folderPath.length - b.folderPath.length
  );

  const ensureNode = (fullPath: string): FolderNode => {
    const pLib = pathLibFor(fullPath);
    const cleanPath = pLib.normalize(fullPath);
    const existing = nodeMap.get(cleanPath);
    if (existing) return existing;

    const parsed = pLib.parse(cleanPath);
    const name = parsed.base || cleanPath;
    const node: FolderNode = {
      path: cleanPath,
      name,
      count: 0,
      children: [],
    };
    nodeMap.set(cleanPath, node);

    const parentPath = parsed.dir;
    const cleanParent = parentPath.replace(/[\\/]+$/, '');
    const isAtMountRoot =
      !parentPath ||
      parentPath === cleanPath ||
      (normalizedRoot !== '' && cleanPath.replace(/[\\/]+$/, '').toLowerCase() === normalizedRoot.toLowerCase()) ||
      (normalizedRoot !== '' && cleanParent.toLowerCase() === normalizedRoot.toLowerCase());

    if (isAtMountRoot) {
      roots.push(node);
    } else {
      const parent = ensureNode(parentPath);
      parent.children.push(node);
    }
    return node;
  };

  for (const entry of sorted) {
    const node = ensureNode(entry.folderPath);
    node.count = entry.count;
  }

  const sortTree = (nodes: FolderNode[]): void => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    for (const child of nodes) {
      sortTree(child.children);
    }
  };
  sortTree(roots);

  return roots;
}

function isDescendantOrEqualPath(parentKey: string, candidateKey: string): boolean {
  const isWin = isWindowsDriveOrUncPath(parentKey) || isWindowsDriveOrUncPath(candidateKey);
  const p = isWin ? parentKey.toLowerCase() : parentKey;
  const c = isWin ? candidateKey.toLowerCase() : candidateKey;
  if (c === p) return true;
  const sep = isWin ? '\\' : '/';
  const prefix = p.endsWith('\\') || p.endsWith('/') ? p : `${p}${sep}`;
  const slashPrefix = p.endsWith('\\') || p.endsWith('/') ? p : `${p}/`;
  return c.startsWith(prefix) || c.startsWith(slashPrefix);
}

/**
 * Shared builder for Hierarchical Folder View cards & breadcrumbs across adapters.
 */
export function buildFolderContentsFromRows(
  folderStats: FolderStatsRow[],
  coverMap: Map<string, number[]>,
  drives: DriveRecord[],
  driveId: string | 'all',
  folderPath: string | null
): FolderContentsResult {
  const normalizedRequested =
    folderPath && folderPath.trim() !== '' ? normalizeFolderKey(folderPath) : null;

  // Root of "All Drives" lists each drive that contains indexed media
  if (driveId === 'all' && !normalizedRequested) {
    const driveMap = new Map<
      string,
      { totalCount: number; totalBytes: number; directCount: number; coverIds: number[] }
    >();
    for (const row of folderStats) {
      const entry = driveMap.get(row.driveId) ?? {
        totalCount: 0,
        totalBytes: 0,
        directCount: 0,
        coverIds: [],
      };
      entry.totalCount += row.count;
      entry.totalBytes += row.totalBytes;
      const rowKey = normalizeFolderKey(row.folderPath);
      const drv = drives.find((d) => d.id === row.driveId);
      if (drv && normalizeFolderKey(drv.mountPath) === rowKey) {
        entry.directCount += row.count;
      }
      if (entry.coverIds.length < 4) {
        for (const id of coverMap.get(rowKey) ?? []) {
          if (entry.coverIds.length >= 4) break;
          if (!entry.coverIds.includes(id)) entry.coverIds.push(id);
        }
      }
      driveMap.set(row.driveId, entry);
    }

    const subfolders: FolderCardInfo[] = [];
    for (const drv of drives) {
      const agg = driveMap.get(drv.id);
      if (!agg || agg.totalCount === 0) continue;
      subfolders.push({
        path: normalizeFolderKey(drv.mountPath),
        name: drv.name,
        driveId: drv.id,
        directCount: agg.directCount,
        totalCount: agg.totalCount,
        totalBytes: agg.totalBytes,
        coverMediaIds: agg.coverIds,
      });
    }

    return {
      currentPath: null,
      breadcrumbs: [{ name: 'All Drives', path: '' }],
      subfolders,
    };
  }

  // Determine the active drive mount root & current browsing folder path
  let anchorDrive =
    driveId !== 'all' ? drives.find((d) => d.id === driveId) : undefined;
  if (!anchorDrive && normalizedRequested) {
    const candidates = drives
      .filter((d) => isDescendantOrEqualPath(normalizeFolderKey(d.mountPath), normalizedRequested))
      .sort((a, b) => b.mountPath.length - a.mountPath.length);
    anchorDrive = candidates[0];
  }

  const currentKey = normalizedRequested
    ? normalizedRequested
    : anchorDrive
      ? normalizeFolderKey(anchorDrive.mountPath)
      : null;

  if (!currentKey) {
    return {
      currentPath: null,
      breadcrumbs: [{ name: 'All Drives', path: '' }],
      subfolders: [],
    };
  }

  // Build breadcrumbs
  const breadcrumbs: Array<{ name: string; path: string }> = [];
  if (driveId === 'all') {
    breadcrumbs.push({ name: 'All Drives', path: '' });
  }
  const currentLib = pathLibFor(currentKey);
  const anchorKey = anchorDrive
    ? normalizeFolderKey(anchorDrive.mountPath)
    : currentLib.parse(currentKey).root || currentKey;
  breadcrumbs.push({
    name: anchorDrive?.name ?? anchorKey,
    path: anchorKey,
  });

  if (anchorKey !== currentKey && isDescendantOrEqualPath(anchorKey, currentKey)) {
    const rel = currentLib.relative(anchorKey, currentKey);
    const parts = rel.split(/[\\/]+/).filter(Boolean);
    let running = anchorKey;
    for (const seg of parts) {
      running = currentLib.join(running, seg);
      breadcrumbs.push({ name: seg, path: running });
    }
  }

  // Aggregate immediate child subfolders under `currentKey`
  const childMap = new Map<
    string,
    {
      name: string;
      driveId: string;
      directCount: number;
      totalCount: number;
      totalBytes: number;
      coverIds: number[];
    }
  >();

  for (const row of folderStats) {
    const rowKey = normalizeFolderKey(row.folderPath);
    if (rowKey === currentKey || !isDescendantOrEqualPath(currentKey, rowKey)) {
      continue;
    }
    const rel = currentLib.relative(currentKey, rowKey);
    if (!rel || rel.startsWith('..')) continue;
    const firstSeg = rel.split(/[\\/]+/).filter(Boolean)[0];
    if (!firstSeg) continue;

    const childPath = normalizeFolderKey(currentLib.join(currentKey, firstSeg));
    const existing = childMap.get(childPath) ?? {
      name: firstSeg,
      driveId: row.driveId,
      directCount: 0,
      totalCount: 0,
      totalBytes: 0,
      coverIds: [],
    };
    existing.totalCount += row.count;
    existing.totalBytes += row.totalBytes;
    if (rowKey === childPath) {
      existing.directCount += row.count;
    }
    if (existing.coverIds.length < 4) {
      for (const id of coverMap.get(rowKey) ?? []) {
        if (existing.coverIds.length >= 4) break;
        if (!existing.coverIds.includes(id)) existing.coverIds.push(id);
      }
    }
    childMap.set(childPath, existing);
  }

  const subfolders: FolderCardInfo[] = Array.from(childMap.entries())
    .map(([childPath, info]) => ({
      path: childPath,
      name: info.name,
      driveId: info.driveId,
      directCount: info.directCount,
      totalCount: info.totalCount,
      totalBytes: info.totalBytes,
      coverMediaIds: info.coverIds,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

  return {
    currentPath: currentKey,
    breadcrumbs,
    subfolders,
  };
}

export class SqlJsDatabaseAdapter implements IDatabaseAdapter {
  private sqlJs: SqlJsStatic | null = null;
  private db: Database | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor(private readonly dbPath: string | ':memory:') {}

  async init(): Promise<void> {
    if (this.db) return;
    const wasmPath = resolveSqlWasmPath();
    const wasmBinary = fs.readFileSync(wasmPath);
    this.sqlJs = await initSqlJs({
      wasmBinary: wasmBinary.buffer.slice(
        wasmBinary.byteOffset,
        wasmBinary.byteOffset + wasmBinary.byteLength
      ),
    });

    if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
      const data = fs.readFileSync(this.dbPath);
      this.db = new this.sqlJs.Database(data);
    } else {
      if (this.dbPath !== ':memory:') {
        fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      }
      this.db = new this.sqlJs.Database();
    }

    this.db.run(SCHEMA_SQL);
    const cols = this.allRows(`PRAGMA table_info(media_items)`);
    for (const col of GEO_MIGRATION_COLUMNS) {
      if (!cols.some((c) => String(c.name) === col.name)) {
        this.db.run(`ALTER TABLE media_items ADD COLUMN ${col.name} ${col.ddl}`);
      }
    }
    for (const indexSql of GEO_INDEX_SQL) {
      this.db.run(indexSql);
    }
    await this.flush();
  }

  private getDb(): Database {
    if (!this.db) {
      throw new Error('Database has not been initialized. Call init() first.');
    }
    return this.db;
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.dbPath === ':memory:') return;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 500);
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.db || this.dbPath === ':memory:') {
      this.dirty = false;
      return;
    }
    if (!this.dirty && fs.existsSync(this.dbPath)) return;
    const exported = this.db.export();
    const tmpPath = `${this.dbPath}.tmp`;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    fs.writeFileSync(tmpPath, Buffer.from(exported));
    fs.renameSync(tmpPath, this.dbPath);
    this.dirty = false;
  }

  async close(): Promise<void> {
    await this.flush();
    this.db?.close();
    this.db = null;
  }

  private allRows(
    sql: string,
    params: Array<string | number | Uint8Array | null> = []
  ): Record<string, unknown>[] {
    const db = this.getDb();
    const stmt = db.prepare(sql);
    stmt.bind(params);
    const rows: Record<string, unknown>[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    stmt.free();
    return rows;
  }

  private getRow(
    sql: string,
    params: Array<string | number | Uint8Array | null> = []
  ): Record<string, unknown> | null {
    const rows = this.allRows(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  async upsertDrive(drive: Omit<DriveRecord, 'mediaCount'>): Promise<void> {
    const db = this.getDb();
    db.run(
      `INSERT INTO drives (id, name, mount_path, kind, total_bytes, free_bytes, last_scanned_at, is_custom)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         mount_path = excluded.mount_path,
         kind = excluded.kind,
         total_bytes = excluded.total_bytes,
         free_bytes = excluded.free_bytes,
         last_scanned_at = COALESCE(excluded.last_scanned_at, drives.last_scanned_at),
         is_custom = excluded.is_custom`,
      [
        drive.id,
        drive.name,
        drive.mountPath,
        drive.kind,
        drive.totalBytes,
        drive.freeBytes,
        drive.lastScannedAt ?? null,
        drive.isCustom ? 1 : 0,
      ]
    );
    this.scheduleFlush();
  }

  async markDriveScanned(driveId: string, timestamp: number): Promise<void> {
    const db = this.getDb();
    db.run(`UPDATE drives SET last_scanned_at = ? WHERE id = ?`, [timestamp, driveId]);
    this.scheduleFlush();
  }

  async getDrives(): Promise<DriveRecord[]> {
    const rows = this.allRows(`
      SELECT d.*, COALESCE(m.cnt, 0) AS media_count
      FROM drives d
      LEFT JOIN (
        SELECT drive_id, COUNT(*) AS cnt FROM media_items GROUP BY drive_id
      ) m ON m.drive_id = d.id
      ORDER BY d.is_custom ASC, d.name COLLATE NOCASE ASC
    `);
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      mountPath: String(row.mount_path),
      kind: String(row.kind) as StorageDevice['kind'],
      totalBytes: Number(row.total_bytes),
      freeBytes: Number(row.free_bytes),
      lastScannedAt: row.last_scanned_at != null ? Number(row.last_scanned_at) : undefined,
      isCustom: Number(row.is_custom) === 1,
      mediaCount: Number(row.media_count ?? 0),
    }));
  }

  async getCustomDrives(): Promise<DriveRecord[]> {
    const all = await this.getDrives();
    return all.filter((d) => d.isCustom);
  }

  async deleteDrive(driveId: string): Promise<void> {
    const db = this.getDb();
    db.run(`DELETE FROM media_items WHERE drive_id = ?`, [driveId]);
    db.run(`DELETE FROM drives WHERE id = ?`, [driveId]);
    this.scheduleFlush();
  }

  async getMediaCountsByDrive(): Promise<Record<string, number>> {
    const rows = this.allRows(`SELECT drive_id, COUNT(*) AS cnt FROM media_items GROUP BY drive_id`);
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[String(row.drive_id)] = Number(row.cnt);
    }
    return counts;
  }

  async getExistingFileStatsForDrive(driveId: string): Promise<Map<string, ExistingFileStat>> {
    const rows = this.allRows(
      `SELECT id, file_path, modified_at, size_bytes FROM media_items WHERE drive_id = ?`,
      [driveId]
    );
    const map = new Map<string, ExistingFileStat>();
    for (const row of rows) {
      map.set(String(row.file_path), {
        id: Number(row.id),
        modifiedAt: Number(row.modified_at),
        sizeBytes: Number(row.size_bytes),
      });
    }
    return map;
  }

  async upsertMediaBatch(items: NewMediaItem[]): Promise<void> {
    if (items.length === 0) return;
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      const stmt = db.prepare(`
        INSERT INTO media_items (
          drive_id, file_path, folder_path, file_name, ext, media_type,
          size_bytes, width, height, duration_sec, taken_at, modified_at,
          camera_make, camera_model, exif_json,
          latitude, longitude, place_name, city, region, country, geocode_source
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file_path) DO UPDATE SET
          drive_id = excluded.drive_id,
          folder_path = excluded.folder_path,
          file_name = excluded.file_name,
          ext = excluded.ext,
          media_type = excluded.media_type,
          size_bytes = excluded.size_bytes,
          width = COALESCE(excluded.width, media_items.width),
          height = COALESCE(excluded.height, media_items.height),
          duration_sec = COALESCE(excluded.duration_sec, media_items.duration_sec),
          taken_at = excluded.taken_at,
          modified_at = excluded.modified_at,
          camera_make = COALESCE(excluded.camera_make, media_items.camera_make),
          camera_model = COALESCE(excluded.camera_model, media_items.camera_model),
          exif_json = COALESCE(excluded.exif_json, media_items.exif_json),
          latitude = COALESCE(excluded.latitude, media_items.latitude),
          longitude = COALESCE(excluded.longitude, media_items.longitude),
          place_name = CASE
            WHEN media_items.geocode_source = 'nominatim' AND media_items.place_name IS NOT NULL
            THEN media_items.place_name
            ELSE COALESCE(excluded.place_name, media_items.place_name)
          END,
          city = CASE
            WHEN media_items.geocode_source = 'nominatim' AND media_items.city IS NOT NULL
            THEN media_items.city
            ELSE COALESCE(excluded.city, media_items.city)
          END,
          region = CASE
            WHEN media_items.geocode_source = 'nominatim' AND media_items.region IS NOT NULL
            THEN media_items.region
            ELSE COALESCE(excluded.region, media_items.region)
          END,
          country = CASE
            WHEN media_items.geocode_source = 'nominatim' AND media_items.country IS NOT NULL
            THEN media_items.country
            ELSE COALESCE(excluded.country, media_items.country)
          END,
          geocode_source = CASE
            WHEN media_items.geocode_source = 'nominatim'
            THEN 'nominatim'
            ELSE COALESCE(excluded.geocode_source, media_items.geocode_source)
          END,
          file_hash = CASE
            WHEN excluded.modified_at != media_items.modified_at OR excluded.size_bytes != media_items.size_bytes
            THEN NULL
            ELSE media_items.file_hash
          END,
          dhash = CASE
            WHEN excluded.modified_at != media_items.modified_at OR excluded.size_bytes != media_items.size_bytes
            THEN NULL
            ELSE media_items.dhash
          END,
          hash_mtime = CASE
            WHEN excluded.modified_at != media_items.modified_at OR excluded.size_bytes != media_items.size_bytes
            THEN NULL
            ELSE media_items.hash_mtime
          END
      `);

      for (const item of items) {
        stmt.run([
          item.driveId,
          item.filePath,
          item.folderPath,
          item.fileName,
          item.ext,
          item.mediaType,
          item.sizeBytes,
          item.width ?? null,
          item.height ?? null,
          item.durationSec ?? null,
          item.takenAt,
          item.modifiedAt,
          item.cameraMake ?? null,
          item.cameraModel ?? null,
          item.exifJson ?? null,
          item.latitude ?? null,
          item.longitude ?? null,
          item.placeName ?? null,
          item.city ?? null,
          item.region ?? null,
          item.country ?? null,
          item.geocodeSource ?? null,
        ]);
      }
      stmt.free();
      db.run('COMMIT');
      this.scheduleFlush();
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  async pruneMissingMediaForDrive(driveId: string, seenPaths: Set<string>): Promise<number> {
    const existing = await this.getExistingFileStatsForDrive(driveId);
    const toDelete: number[] = [];
    for (const [filePath, stat] of existing.entries()) {
      if (!seenPaths.has(filePath)) {
        toDelete.push(stat.id);
      }
    }
    if (toDelete.length > 0) {
      await this.deleteMediaByIds(toDelete);
    }
    return toDelete.length;
  }

  async queryMedia(query: MediaQuery): Promise<MediaQueryResult> {
    const { whereClause, params } = buildMediaQueryWhere(query);

    const sortColumnMap: Record<MediaQuery['sortBy'], string> = {
      takenAt: 'taken_at',
      modifiedAt: 'modified_at',
      name: 'file_name COLLATE NOCASE',
      size: 'size_bytes',
    };
    const sortCol = sortColumnMap[query.sortBy] ?? 'taken_at';
    const sortDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';

    const countRow = this.getRow(
      `SELECT COUNT(*) AS cnt FROM media_items ${whereClause}`,
      params
    );
    const totalCount = Number(countRow?.cnt ?? 0);

    const limit = query.limit ?? 300;
    const offset = query.offset ?? 0;

    const rows = this.allRows(
      `SELECT id, drive_id, file_path, folder_path, file_name, ext, media_type,
              size_bytes, width, height, duration_sec, taken_at, modified_at, is_favorite,
              latitude, longitude, place_name, city, region, country, geocode_source,
              ocr_text, ocr_category, ocr_tags, ocr_scanned_at
       FROM media_items ${whereClause}
       ORDER BY ${sortCol} ${sortDir}, id DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return {
      items: rows.map(rowToMediaItem),
      totalCount,
    };
  }

  async getMediaById(id: number): Promise<MediaItem | null> {
    const row = this.getRow(`SELECT * FROM media_items WHERE id = ?`, [id]);
    return row ? rowToMediaItem(row) : null;
  }

  async getMediaByIds(ids: number[]): Promise<MediaItem[]> {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.allRows(
      `SELECT * FROM media_items WHERE id IN (${placeholders})`,
      ids
    );
    return rows.map(rowToMediaItem);
  }

  async getFoldersForDrive(driveId: string | 'all', driveMountPath?: string): Promise<FolderNode[]> {
    const where = driveId === 'all' ? '' : 'WHERE drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT folder_path, COUNT(*) AS cnt FROM media_items ${where} GROUP BY folder_path`,
      params
    );
    return buildFolderTree(
      rows.map((r) => ({
        folderPath: String(r.folder_path),
        count: Number(r.cnt),
      })),
      driveId === 'all' ? undefined : driveMountPath
    );
  }

  async toggleFavorite(id: number): Promise<MediaItem | null> {
    const db = this.getDb();
    db.run(
      `UPDATE media_items SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END WHERE id = ?`,
      [id]
    );
    this.scheduleFlush();
    return this.getMediaById(id);
  }

  async deleteMediaByIds(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    const db = this.getDb();
    const affectedPersonIds = new Set<number>();
    db.run('BEGIN TRANSACTION');
    try {
      const chunkSize = 400;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        const personRows = this.allRows(
          `SELECT DISTINCT person_id FROM face_detections WHERE media_id IN (${placeholders}) AND person_id IS NOT NULL`,
          chunk
        );
        for (const r of personRows) {
          affectedPersonIds.add(Number(r.person_id));
        }
        db.run(`DELETE FROM face_detections WHERE media_id IN (${placeholders})`, chunk);
        db.run(`DELETE FROM media_items WHERE id IN (${placeholders})`, chunk);
      }
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }

    for (const pid of affectedPersonIds) {
      await this.recomputePersonStats(pid);
    }
    await this.deleteEmptyUnnamedPersons();
    this.scheduleFlush();
  }

  async updateMediaThumbPath(id: number, thumbPath: string): Promise<void> {
    const db = this.getDb();
    db.run(`UPDATE media_items SET thumb_path = ? WHERE id = ?`, [thumbPath, id]);
    this.scheduleFlush();
  }

  async updateMediaVideoMetadata(
    id: number,
    meta: { width?: number; height?: number; durationSec?: number; thumbPath?: string }
  ): Promise<void> {
    const db = this.getDb();
    db.run(
      `UPDATE media_items
       SET width = COALESCE(?, width),
           height = COALESCE(?, height),
           duration_sec = COALESCE(?, duration_sec),
           thumb_path = COALESCE(?, thumb_path)
       WHERE id = ?`,
      [
        meta.width ?? null,
        meta.height ?? null,
        meta.durationSec ?? null,
        meta.thumbPath ?? null,
        id,
      ]
    );
    this.scheduleFlush();
  }

  async getMediaPendingFaceScan(options: {
    driveId?: string | 'all';
    includeVideos?: boolean;
    rescanAll?: boolean;
  }): Promise<PendingFaceMediaRow[]> {
    const conditions: string[] = [];
    const params: Array<string | number> = [];

    if (!options.rescanAll) {
      conditions.push('face_scanned_at IS NULL');
    }
    if (options.driveId && options.driveId !== 'all') {
      conditions.push('drive_id = ?');
      params.push(options.driveId);
    }
    if (!options.includeVideos) {
      conditions.push(`media_type = 'image'`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.allRows(
      `SELECT id, drive_id, file_path, media_type, ext, thumb_path
       FROM media_items ${where}
       ORDER BY taken_at DESC, id DESC`,
      params
    );
    return rows.map((r) => ({
      id: Number(r.id),
      driveId: String(r.drive_id),
      filePath: String(r.file_path),
      mediaType: r.media_type === 'video' ? 'video' : 'image',
      ext: String(r.ext),
      thumbPath: r.thumb_path != null ? String(r.thumb_path) : undefined,
    }));
  }

  async markMediaFaceScanned(mediaId: number, timestamp: number): Promise<void> {
    const db = this.getDb();
    db.run(`UPDATE media_items SET face_scanned_at = ? WHERE id = ?`, [timestamp, mediaId]);
    this.scheduleFlush();
  }

  async markMediaFaceScannedBatch(mediaIds: number[], timestamp: number): Promise<void> {
    if (mediaIds.length === 0) return;
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      const chunkSize = 400;
      for (let i = 0; i < mediaIds.length; i += chunkSize) {
        const chunk = mediaIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        db.run(
          `UPDATE media_items SET face_scanned_at = ? WHERE id IN (${placeholders})`,
          [timestamp, ...chunk]
        );
      }
      db.run('COMMIT');
      this.scheduleFlush();
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  async clearFacesForMedia(mediaIds: number[]): Promise<void> {
    if (mediaIds.length === 0) return;
    const db = this.getDb();
    const affectedPersonIds = new Set<number>();
    const chunkSize = 400;
    for (let i = 0; i < mediaIds.length; i += chunkSize) {
      const chunk = mediaIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.allRows(
        `SELECT DISTINCT person_id FROM face_detections WHERE media_id IN (${placeholders}) AND person_id IS NOT NULL`,
        chunk
      );
      for (const r of rows) affectedPersonIds.add(Number(r.person_id));
      db.run(`DELETE FROM face_detections WHERE media_id IN (${placeholders})`, chunk);
    }
    for (const pid of affectedPersonIds) {
      await this.recomputePersonStats(pid);
    }
    await this.deleteEmptyUnnamedPersons();
    this.scheduleFlush();
  }

  async insertFaceDetections(rows: NewFaceDetectionRow[]): Promise<number[]> {
    if (rows.length === 0) return [];
    const db = this.getDb();
    const ids: number[] = [];
    db.run('BEGIN TRANSACTION');
    try {
      const stmt = db.prepare(`
        INSERT INTO face_detections (
          media_id, person_id, box_x, box_y, box_w, box_h, score, embedding_blob, crop_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const row of rows) {
        stmt.run([
          row.mediaId,
          row.personId ?? null,
          row.boxX,
          row.boxY,
          row.boxW,
          row.boxH,
          row.score,
          new Uint8Array(float32ToBuffer(row.embedding)),
          row.cropPath ?? null,
          row.createdAt,
        ]);
        const idRow = this.getRow(`SELECT last_insert_rowid() AS id`);
        ids.push(Number(idRow?.id ?? 0));
      }
      stmt.free();
      db.run('COMMIT');
      this.scheduleFlush();
      return ids;
    } catch (err) {
      db.run('ROLLBACK');
      throw err;
    }
  }

  async updateFaceCropPath(detectionId: number, cropPath: string): Promise<void> {
    const db = this.getDb();
    db.run(`UPDATE face_detections SET crop_path = ? WHERE id = ?`, [cropPath, detectionId]);
    this.scheduleFlush();
  }

  async getFaceCropPath(detectionId: number): Promise<string | null> {
    const row = this.getRow(`SELECT crop_path FROM face_detections WHERE id = ?`, [detectionId]);
    return row?.crop_path != null ? String(row.crop_path) : null;
  }

  async getAllPersonClusters(): Promise<PersonClusterEntry[]> {
    const rows = this.allRows(`SELECT * FROM persons ORDER BY id ASC`);
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      isNamed: Number(r.is_named) === 1,
      coverDetectionId:
        r.cover_detection_id != null ? Number(r.cover_detection_id) : undefined,
      centroid: bufferToFloat32(r.centroid_blob as Uint8Array),
      faceCount: Number(r.face_count),
    }));
  }

  async listPeople(): Promise<PersonProfile[]> {
    const rows = this.allRows(
      `SELECT id, name, is_named, cover_detection_id, face_count, created_at, updated_at
       FROM persons
       WHERE face_count > 0 OR is_named = 1
       ORDER BY is_named DESC, face_count DESC, updated_at DESC`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      isNamed: Number(r.is_named) === 1,
      coverDetectionId:
        r.cover_detection_id != null ? Number(r.cover_detection_id) : undefined,
      faceCount: Number(r.face_count),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
  }

  async getPersonById(personId: number): Promise<PersonProfile | null> {
    const r = this.getRow(
      `SELECT id, name, is_named, cover_detection_id, face_count, created_at, updated_at
       FROM persons WHERE id = ?`,
      [personId]
    );
    if (!r) return null;
    return {
      id: Number(r.id),
      name: String(r.name),
      isNamed: Number(r.is_named) === 1,
      coverDetectionId:
        r.cover_detection_id != null ? Number(r.cover_detection_id) : undefined,
      faceCount: Number(r.face_count),
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    };
  }

  async createPerson(input: {
    name: string;
    isNamed: boolean;
    centroid: Float32Array;
    faceCount?: number;
    coverDetectionId?: number;
  }): Promise<PersonProfile> {
    const db = this.getDb();
    const now = Date.now();
    db.run(
      `INSERT INTO persons (name, is_named, cover_detection_id, centroid_blob, face_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        input.name,
        input.isNamed ? 1 : 0,
        input.coverDetectionId ?? null,
        new Uint8Array(float32ToBuffer(input.centroid)),
        input.faceCount ?? 0,
        now,
        now,
      ]
    );
    const idRow = this.getRow(`SELECT last_insert_rowid() AS id`);
    const id = Number(idRow?.id ?? 0);
    this.scheduleFlush();
    const created = await this.getPersonById(id);
    if (!created) throw new Error('Failed to create person record');
    return created;
  }

  async updatePerson(
    personId: number,
    patch: {
      name?: string;
      isNamed?: boolean;
      centroid?: Float32Array;
      faceCount?: number;
      coverDetectionId?: number | null;
    }
  ): Promise<void> {
    const sets: string[] = [];
    const params: Array<string | number | Uint8Array | null> = [];
    if (patch.name !== undefined) {
      sets.push('name = ?');
      params.push(patch.name);
    }
    if (patch.isNamed !== undefined) {
      sets.push('is_named = ?');
      params.push(patch.isNamed ? 1 : 0);
    }
    if (patch.centroid !== undefined) {
      sets.push('centroid_blob = ?');
      params.push(new Uint8Array(float32ToBuffer(patch.centroid)));
    }
    if (patch.faceCount !== undefined) {
      sets.push('face_count = ?');
      params.push(patch.faceCount);
    }
    if (patch.coverDetectionId !== undefined) {
      sets.push('cover_detection_id = ?');
      params.push(patch.coverDetectionId);
    }
    if (sets.length === 0) return;
    sets.push('updated_at = ?');
    params.push(Date.now());
    params.push(personId);
    this.getDb().run(`UPDATE persons SET ${sets.join(', ')} WHERE id = ?`, params);
    this.scheduleFlush();
  }

  async reassignPersonDetections(fromPersonId: number, toPersonId: number): Promise<number> {
    const db = this.getDb();
    const countRow = this.getRow(
      `SELECT COUNT(*) AS cnt FROM face_detections WHERE person_id = ?`,
      [fromPersonId]
    );
    const count = Number(countRow?.cnt ?? 0);
    db.run(`UPDATE face_detections SET person_id = ? WHERE person_id = ?`, [
      toPersonId,
      fromPersonId,
    ]);
    db.run(`DELETE FROM persons WHERE id = ?`, [fromPersonId]);
    this.scheduleFlush();
    return count;
  }

  async assignDetectionsToPerson(detectionIds: number[], personId: number): Promise<void> {
    if (detectionIds.length === 0) return;
    const db = this.getDb();
    const chunkSize = 400;
    for (let i = 0; i < detectionIds.length; i += chunkSize) {
      const chunk = detectionIds.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      db.run(
        `UPDATE face_detections SET person_id = ? WHERE id IN (${placeholders})`,
        [personId, ...chunk]
      );
    }
    this.scheduleFlush();
  }

  async getDetectionsByPerson(personId: number): Promise<StoredDetectionEmbedding[]> {
    const rows = this.allRows(
      `SELECT id, media_id, person_id, embedding_blob FROM face_detections WHERE person_id = ?`,
      [personId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      embedding: bufferToFloat32(r.embedding_blob as Uint8Array),
    }));
  }

  async getDetectionsByIds(detectionIds: number[]): Promise<StoredDetectionEmbedding[]> {
    if (detectionIds.length === 0) return [];
    const placeholders = detectionIds.map(() => '?').join(',');
    const rows = this.allRows(
      `SELECT id, media_id, person_id, embedding_blob FROM face_detections WHERE id IN (${placeholders})`,
      detectionIds
    );
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      embedding: bufferToFloat32(r.embedding_blob as Uint8Array),
    }));
  }

  async getUnnamedDetections(): Promise<StoredDetectionEmbedding[]> {
    const rows = this.allRows(
      `SELECT fd.id, fd.media_id, fd.person_id, fd.embedding_blob
       FROM face_detections fd
       LEFT JOIN persons p ON p.id = fd.person_id
       WHERE fd.person_id IS NULL OR p.is_named = 0`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      embedding: bufferToFloat32(r.embedding_blob as Uint8Array),
    }));
  }

  async getFacesForMedia(mediaId: number): Promise<FaceDetection[]> {
    const rows = this.allRows(
      `SELECT fd.id, fd.media_id, fd.person_id, fd.box_x, fd.box_y, fd.box_w, fd.box_h, fd.score,
              p.name AS person_name, p.is_named AS person_is_named
       FROM face_detections fd
       LEFT JOIN persons p ON p.id = fd.person_id
       WHERE fd.media_id = ?
       ORDER BY fd.box_x ASC`,
      [mediaId]
    );
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      personName: r.person_name != null ? String(r.person_name) : undefined,
      personIsNamed: r.person_is_named != null ? Number(r.person_is_named) === 1 : undefined,
      boxX: Number(r.box_x),
      boxY: Number(r.box_y),
      boxW: Number(r.box_w),
      boxH: Number(r.box_h),
      score: Number(r.score),
    }));
  }

  async unassignDetection(detectionId: number): Promise<number | undefined> {
    const row = this.getRow(`SELECT person_id FROM face_detections WHERE id = ?`, [detectionId]);
    const prevPersonId = row?.person_id != null ? Number(row.person_id) : undefined;
    this.getDb().run(`UPDATE face_detections SET person_id = NULL WHERE id = ?`, [detectionId]);
    if (prevPersonId != null) {
      await this.recomputePersonStats(prevPersonId);
    }
    this.scheduleFlush();
    return prevPersonId;
  }

  async recomputePersonStats(personId: number): Promise<PersonProfile | null> {
    const countRow = this.getRow(
      `SELECT COUNT(DISTINCT media_id) AS cnt FROM face_detections WHERE person_id = ?`,
      [personId]
    );
    const faceCount = Number(countRow?.cnt ?? 0);
    const coverRow = this.getRow(
      `SELECT id FROM face_detections WHERE person_id = ? ORDER BY score DESC, id ASC LIMIT 1`,
      [personId]
    );
    const coverDetectionId = coverRow?.id != null ? Number(coverRow.id) : null;
    await this.updatePerson(personId, { faceCount, coverDetectionId });
    return this.getPersonById(personId);
  }

  async deleteEmptyUnnamedPersons(): Promise<void> {
    this.getDb().run(`DELETE FROM persons WHERE is_named = 0 AND face_count <= 0`);
    this.scheduleFlush();
  }

  async getGeoPoints(driveId: string | 'all'): Promise<GeoMediaPoint[]> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT id, drive_id, latitude, longitude, place_name, city, country, taken_at
       FROM media_items
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL ${driveCond}
       ORDER BY taken_at DESC, id DESC`,
      params
    );
    return rows.map((row) => ({
      id: Number(row.id),
      driveId: String(row.drive_id),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      placeName: row.place_name != null ? String(row.place_name) : undefined,
      city: row.city != null ? String(row.city) : undefined,
      country: row.country != null ? String(row.country) : undefined,
      takenAt: Number(row.taken_at),
    }));
  }

  async getPlacesSummary(driveId: string | 'all'): Promise<PlacesSummaryResult> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT id, latitude, longitude, city, region, country, geocode_source
       FROM media_items
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL ${driveCond}
       ORDER BY taken_at DESC, id DESC`,
      params
    );
    return buildPlacesSummaryFromRows(
      rows as Array<{
        id: number;
        latitude: number;
        longitude: number;
        city?: string | null;
        region?: string | null;
        country?: string | null;
        geocode_source?: string | null;
      }>
    );
  }

  async getMediaMissingLatLonFromExif(): Promise<ExifBackfillRow[]> {
    const rows = this.allRows(
      `SELECT id, exif_json
       FROM media_items
       WHERE latitude IS NULL AND exif_json IS NOT NULL AND exif_json LIKE '%latitude%'`
    );
    return rows.map((row) => ({
      id: Number(row.id),
      exifJson: String(row.exif_json),
    }));
  }

  async getMediaMissingOfflinePlace(): Promise<PendingGeocodeMediaRow[]> {
    const rows = this.allRows(
      `SELECT id, drive_id, latitude, longitude, place_name, city, region, country
       FROM media_items
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND place_name IS NULL`
    );
    return rows.map((row) => ({
      id: Number(row.id),
      driveId: String(row.drive_id),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      placeName: row.place_name != null ? String(row.place_name) : undefined,
      city: row.city != null ? String(row.city) : undefined,
      region: row.region != null ? String(row.region) : undefined,
      country: row.country != null ? String(row.country) : undefined,
    }));
  }

  async getMediaPendingOnlineGeocode(
    driveId: string | 'all' = 'all'
  ): Promise<PendingGeocodeMediaRow[]> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT id, drive_id, latitude, longitude, place_name, city, region, country
       FROM media_items
       WHERE latitude IS NOT NULL AND longitude IS NOT NULL
         AND (geocode_source IS NULL OR geocode_source != 'nominatim')
         ${driveCond}
       ORDER BY taken_at DESC, id DESC`,
      params
    );
    return rows.map((row) => ({
      id: Number(row.id),
      driveId: String(row.drive_id),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      placeName: row.place_name != null ? String(row.place_name) : undefined,
      city: row.city != null ? String(row.city) : undefined,
      region: row.region != null ? String(row.region) : undefined,
      country: row.country != null ? String(row.country) : undefined,
    }));
  }

  async updateMediaGeoBatch(updates: MediaGeoUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      const stmt = db.prepare(`
        UPDATE media_items SET
          latitude = COALESCE(?, latitude),
          longitude = COALESCE(?, longitude),
          place_name = COALESCE(?, place_name),
          city = COALESCE(?, city),
          region = COALESCE(?, region),
          country = COALESCE(?, country),
          geocode_source = COALESCE(?, geocode_source)
        WHERE id = ?
      `);
      for (const u of updates) {
        stmt.run([
          u.latitude ?? null,
          u.longitude ?? null,
          u.placeName ?? null,
          u.city ?? null,
          u.region ?? null,
          u.country ?? null,
          u.geocodeSource ?? null,
          u.id,
        ]);
      }
      stmt.free();
      db.run('COMMIT');
      this.scheduleFlush();
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  async getGeocodeCache(coordKey: string): Promise<CachedGeocodeEntry | null> {
    const row = this.getRow(
      `SELECT coord_key, latitude, longitude, place_name, city, region, country, source, updated_at
       FROM geocode_cache WHERE coord_key = ?`,
      [coordKey]
    );
    if (!row) return null;
    return {
      coordKey: String(row.coord_key),
      latitude: Number(row.latitude),
      longitude: Number(row.longitude),
      placeName: row.place_name != null ? String(row.place_name) : undefined,
      city: row.city != null ? String(row.city) : undefined,
      region: row.region != null ? String(row.region) : undefined,
      country: row.country != null ? String(row.country) : undefined,
      source: row.source === 'nominatim' ? 'nominatim' : 'offline',
      updatedAt: Number(row.updated_at),
    };
  }

  async upsertGeocodeCache(entry: CachedGeocodeEntry): Promise<void> {
    this.getDb().run(
      `INSERT INTO geocode_cache (
        coord_key, latitude, longitude, place_name, city, region, country, source, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(coord_key) DO UPDATE SET
        place_name = excluded.place_name,
        city = excluded.city,
        region = excluded.region,
        country = excluded.country,
        source = excluded.source,
        updated_at = excluded.updated_at`,
      [
        entry.coordKey,
        entry.latitude,
        entry.longitude,
        entry.placeName ?? null,
        entry.city ?? null,
        entry.region ?? null,
        entry.country ?? null,
        entry.source,
        entry.updatedAt,
      ]
    );
    this.scheduleFlush();
  }

  async getFolderContents(
    driveId: string | 'all',
    folderPath: string | null
  ): Promise<FolderContentsResult> {
    const where = driveId === 'all' ? '' : 'WHERE drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const statRows = this.allRows(
      `SELECT drive_id, folder_path, COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes
       FROM media_items ${where}
       GROUP BY drive_id, folder_path`,
      params
    );
    const coverRows = this.allRows(
      `WITH ranked AS (
         SELECT id, folder_path,
                ROW_NUMBER() OVER (PARTITION BY folder_path ORDER BY taken_at DESC, id DESC) AS rn
         FROM media_items ${where}
       )
       SELECT folder_path, id FROM ranked WHERE rn <= 4 ORDER BY folder_path ASC, rn ASC`,
      params
    );
    const coverMap = new Map<string, number[]>();
    for (const r of coverRows) {
      const key = normalizeFolderKey(String(r.folder_path));
      const arr = coverMap.get(key) ?? [];
      arr.push(Number(r.id));
      coverMap.set(key, arr);
    }
    const drives = await this.getDrives();
    return buildFolderContentsFromRows(
      statRows.map((r) => ({
        driveId: String(r.drive_id),
        folderPath: String(r.folder_path),
        count: Number(r.cnt),
        totalBytes: Number(r.total_bytes),
      })),
      coverMap,
      drives,
      driveId,
      folderPath
    );
  }

  async getExactSizeCollisionCandidates(
    driveId: string | 'all'
  ): Promise<DuplicateHashCandidateRow[]> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId, driveId];
    const rows = this.allRows(
      `SELECT id, drive_id, file_path, file_name, media_type, size_bytes, modified_at,
              width, height, taken_at, file_hash, dhash, hash_mtime
       FROM media_items
       WHERE size_bytes > 0 ${driveCond}
         AND size_bytes IN (
           SELECT size_bytes FROM media_items
           WHERE size_bytes > 0 ${driveCond}
           GROUP BY size_bytes
           HAVING COUNT(*) > 1
         )
       ORDER BY size_bytes DESC, taken_at ASC, id ASC`,
      params
    );
    return rows.map(rowToDuplicateCandidate);
  }

  async getImagesForPerceptualHash(
    driveId: string | 'all'
  ): Promise<DuplicateHashCandidateRow[]> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT id, drive_id, file_path, file_name, media_type, size_bytes, modified_at,
              width, height, taken_at, thumb_path, file_hash, dhash, hash_mtime
       FROM media_items
       WHERE media_type = 'image' ${driveCond}
       ORDER BY taken_at DESC, id DESC`,
      params
    );
    return rows.map(rowToDuplicateCandidate);
  }

  async updateMediaHashesBatch(updates: MediaHashUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      const stmt = db.prepare(`
        UPDATE media_items SET
          file_hash = COALESCE(?, file_hash),
          dhash = COALESCE(?, dhash),
          hash_mtime = ?
        WHERE id = ?
      `);
      for (const u of updates) {
        stmt.run([u.fileHash ?? null, u.dhash ?? null, u.hashMtime, u.id]);
      }
      stmt.free();
      db.run('COMMIT');
      this.scheduleFlush();
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  async getDuplicateSummaryItems(
    driveId: string | 'all'
  ): Promise<DuplicateIndexedMediaItem[]> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT id, drive_id, file_path, folder_path, file_name, ext, media_type,
              size_bytes, width, height, duration_sec, taken_at, modified_at, is_favorite,
              latitude, longitude, place_name, city, region, country, geocode_source,
              file_hash, dhash
       FROM media_items
       WHERE (file_hash IS NOT NULL OR dhash IS NOT NULL) ${driveCond}
       ORDER BY taken_at ASC, id ASC`,
      params
    );
    return rows.map((row) => ({
      ...rowToMediaItem(row),
      fileHash: row.file_hash != null ? String(row.file_hash) : undefined,
      dhash: row.dhash != null ? String(row.dhash) : undefined,
    }));
  }

  async getAppSetting(key: string): Promise<string | null> {
    const row = this.getRow(`SELECT value FROM app_settings WHERE key = ?`, [key]);
    return row?.value != null ? String(row.value) : null;
  }

  async setAppSetting(key: string, value: string): Promise<void> {
    this.getDb().run(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
      [key, value, Date.now()]
    );
    this.scheduleFlush();
  }

  async getAllDetectionsWithScores(): Promise<StoredDetectionWithScore[]> {
    const rows = this.allRows(
      `SELECT fd.id, fd.media_id, fd.person_id, fd.score, fd.embedding_blob,
              COALESCE(p.is_named, 0) AS is_named_person
       FROM face_detections fd
       LEFT JOIN persons p ON p.id = fd.person_id
       ORDER BY fd.score DESC, fd.id ASC`
    );
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      score: Number(r.score),
      isNamedPerson: Number(r.is_named_person) === 1,
      embedding: bufferToFloat32(r.embedding_blob as Uint8Array),
    }));
  }

  async resetUnnamedPersonAssignments(): Promise<void> {
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      db.run(
        `UPDATE face_detections
         SET person_id = NULL
         WHERE person_id IS NOT NULL
           AND person_id IN (SELECT id FROM persons WHERE is_named = 0)`
      );
      db.run(`DELETE FROM persons WHERE is_named = 0`);
      db.run('COMMIT');
      this.scheduleFlush();
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  async getMediaPendingOcrScan(options: {
    driveId?: string | 'all';
    rescanAll?: boolean;
  }): Promise<PendingOcrMediaRow[]> {
    const conditions: string[] = ["media_type = 'image'", "ext != '.svg'"];
    const params: Array<string | number> = [];

    if (!options.rescanAll) {
      conditions.push('ocr_scanned_at IS NULL');
    }
    if (options.driveId && options.driveId !== 'all') {
      conditions.push('drive_id = ?');
      params.push(options.driveId);
    }

    const rows = this.allRows(
      `SELECT id, drive_id, file_path, ext, thumb_path
       FROM media_items
       WHERE ${conditions.join(' AND ')}
       ORDER BY taken_at DESC, id DESC`,
      params
    );

    return rows.map((r) => ({
      id: Number(r.id),
      driveId: String(r.drive_id),
      filePath: String(r.file_path),
      ext: String(r.ext),
      thumbPath: r.thumb_path != null ? String(r.thumb_path) : undefined,
    }));
  }

  async updateMediaOcrBatch(updates: MediaOcrUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const db = this.getDb();
    db.run('BEGIN TRANSACTION');
    try {
      const stmt = db.prepare(`
        UPDATE media_items SET
          ocr_text = ?,
          ocr_category = ?,
          ocr_tags = ?,
          ocr_scanned_at = ?
        WHERE id = ?
      `);
      for (const u of updates) {
        stmt.run([
          u.ocrText,
          u.ocrCategory ?? null,
          u.ocrTags && u.ocrTags.length > 0 ? JSON.stringify(u.ocrTags) : null,
          u.ocrScannedAt,
          u.id,
        ]);
      }
      stmt.free();
      db.run('COMMIT');
      this.scheduleFlush();
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
  }

  async clearOcrResults(driveId: string | 'all' = 'all'): Promise<void> {
    const db = this.getDb();
    if (driveId === 'all') {
      db.run(
        `UPDATE media_items SET ocr_text = NULL, ocr_category = NULL, ocr_tags = NULL, ocr_scanned_at = NULL`
      );
    } else {
      db.run(
        `UPDATE media_items SET ocr_text = NULL, ocr_category = NULL, ocr_tags = NULL, ocr_scanned_at = NULL WHERE drive_id = ?`,
        [driveId]
      );
    }
    this.scheduleFlush();
  }

  async getOcrCategoryCounts(driveId: string | 'all'): Promise<OcrCategoryCounts> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.allRows(
      `SELECT ocr_category, ocr_tags
       FROM media_items
       WHERE ocr_category = 'greeting' ${driveCond}`,
      params
    );
    return buildOcrCountsFromRows(
      rows as Array<{ ocr_category?: string | null; ocr_tags?: string | null }>
    );
  }
}

export async function createDatabaseAdapter(
  dbPath: string | ':memory:'
): Promise<IDatabaseAdapter> {
  try {
    const adapter = new BetterSqlite3DatabaseAdapter(dbPath);
    await adapter.init();
    return adapter;
  } catch (error) {
    console.warn(
      'Falling back to SqlJsDatabaseAdapter (better-sqlite3 unavailable):',
      error instanceof Error ? error.message : String(error)
    );
    const fallback = new SqlJsDatabaseAdapter(dbPath);
    await fallback.init();
    return fallback;
  }
}
