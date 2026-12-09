import fs from 'node:fs';
import path from 'node:path';
import type DatabaseType from 'better-sqlite3';
import { getNodeRequire } from './cjsRequire.ts';
import type {
  FaceDetection,
  FolderContentsResult,
  FolderNode,
  GeoMediaPoint,
  MediaItem,
  MediaQuery,
  MediaQueryResult,
  NewMediaItem,
  OcrCategoryCounts,
  PersonProfile,
  PlacesSummaryResult,
  StorageDevice,
} from '../../src/shared/types.ts';
import {
  buildFolderContentsFromRows,
  buildFolderTree,
  buildMediaQueryWhere,
  buildOcrCountsFromRows,
  buildPlacesSummaryFromRows,
  type CachedGeocodeEntry,
  type DriveRecord,
  type DuplicateHashCandidateRow,
  type DuplicateIndexedMediaItem,
  type ExifBackfillRow,
  type ExistingFileStat,
  GEO_INDEX_SQL,
  GEO_MIGRATION_COLUMNS,
  type IDatabaseAdapter,
  type MediaGeoUpdate,
  type MediaHashUpdate,
  type MediaOcrUpdate,
  type NewFaceDetectionRow,
  normalizeFolderKey,
  parseOcrRowFields,
  type PendingFaceMediaRow,
  type PendingGeocodeMediaRow,
  type PendingOcrMediaRow,
  rowToDuplicateCandidate,
  SCHEMA_SQL,
  type StoredDetectionEmbedding,
  type StoredDetectionWithScore,
} from './database.ts';
import {
  bufferToFloat32,
  float32ToBuffer,
  type PersonClusterEntry,
} from './faceMatcher.ts';

function rowToGridMediaItem(row: Record<string, unknown>): MediaItem {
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

function rowToFullMediaItem(row: Record<string, unknown>): MediaItem {
  return {
    ...rowToGridMediaItem(row),
    cameraMake: row.camera_make != null ? String(row.camera_make) : undefined,
    cameraModel: row.camera_model != null ? String(row.camera_model) : undefined,
    exifJson: row.exif_json != null ? String(row.exif_json) : undefined,
    thumbPath: row.thumb_path != null ? String(row.thumb_path) : undefined,
  };
}

/**
 * Disk-backed native SQLite adapter using `better-sqlite3` with WAL mode.
 * Keeps database pages on disk instead of holding the entire DB in RAM.
 */
export class BetterSqlite3DatabaseAdapter implements IDatabaseAdapter {
  private db: DatabaseType.Database | null = null;

  constructor(private readonly dbPath: string) {}

  async init(): Promise<void> {
    if (this.db) return;
    const req = getNodeRequire();
    const Database = req('better-sqlite3') as typeof DatabaseType;
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    // Cap SQLite page cache to ~16 MB in RAM
    this.db.pragma('cache_size = -16000');
    this.db.pragma('temp_store = FILE');
    this.db.exec(SCHEMA_SQL);
    const cols = this.db.prepare(`PRAGMA table_info(media_items)`).all() as Array<{ name: string }>;
    for (const col of GEO_MIGRATION_COLUMNS) {
      if (!cols.some((c) => c.name === col.name)) {
        this.db.exec(`ALTER TABLE media_items ADD COLUMN ${col.name} ${col.ddl}`);
      }
    }
    for (const indexSql of GEO_INDEX_SQL) {
      this.db.exec(indexSql);
    }
  }

  private getDb(): DatabaseType.Database {
    if (!this.db) {
      throw new Error('Database has not been initialized. Call init() first.');
    }
    return this.db;
  }

  async flush(): Promise<void> {
    if (!this.db || this.dbPath === ':memory:') return;
    try {
      this.db.pragma('wal_checkpoint(PASSIVE)');
    } catch {
      // Ignore checkpoint contention
    }
  }

  async close(): Promise<void> {
    if (!this.db) return;
    try {
      if (this.dbPath !== ':memory:') {
        this.db.pragma('wal_checkpoint(TRUNCATE)');
      }
    } catch {
      // Ignore
    }
    this.db.close();
    this.db = null;
  }

  async upsertDrive(drive: Omit<DriveRecord, 'mediaCount'>): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `INSERT INTO drives (id, name, mount_path, kind, total_bytes, free_bytes, last_scanned_at, is_custom)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         mount_path = excluded.mount_path,
         kind = excluded.kind,
         total_bytes = excluded.total_bytes,
         free_bytes = excluded.free_bytes,
         last_scanned_at = COALESCE(excluded.last_scanned_at, drives.last_scanned_at),
         is_custom = excluded.is_custom`
    ).run(
      drive.id,
      drive.name,
      drive.mountPath,
      drive.kind,
      drive.totalBytes,
      drive.freeBytes,
      drive.lastScannedAt ?? null,
      drive.isCustom ? 1 : 0
    );
  }

  async markDriveScanned(driveId: string, timestamp: number): Promise<void> {
    const db = this.getDb();
    db.prepare(`UPDATE drives SET last_scanned_at = ? WHERE id = ?`).run(
      timestamp,
      driveId
    );
  }

  async getDrives(): Promise<DriveRecord[]> {
    const db = this.getDb();
    const rows = db
      .prepare(
        `SELECT d.*, COALESCE(m.cnt, 0) AS media_count
         FROM drives d
         LEFT JOIN (
           SELECT drive_id, COUNT(*) AS cnt FROM media_items GROUP BY drive_id
         ) m ON m.drive_id = d.id
         ORDER BY d.is_custom ASC, d.name COLLATE NOCASE ASC`
      )
      .all() as Record<string, unknown>[];

    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      mountPath: String(row.mount_path),
      kind: String(row.kind) as StorageDevice['kind'],
      totalBytes: Number(row.total_bytes),
      freeBytes: Number(row.free_bytes),
      lastScannedAt:
        row.last_scanned_at != null ? Number(row.last_scanned_at) : undefined,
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
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM media_items WHERE drive_id = ?`).run(driveId);
      db.prepare(`DELETE FROM drives WHERE id = ?`).run(driveId);
    });
    tx();
  }

  async getMediaCountsByDrive(): Promise<Record<string, number>> {
    const db = this.getDb();
    const rows = db
      .prepare(`SELECT drive_id, COUNT(*) AS cnt FROM media_items GROUP BY drive_id`)
      .all() as Array<{ drive_id: string; cnt: number }>;
    const counts: Record<string, number> = {};
    for (const row of rows) {
      counts[row.drive_id] = Number(row.cnt);
    }
    return counts;
  }

  async getExistingFileStatsForDrive(
    driveId: string
  ): Promise<Map<string, ExistingFileStat>> {
    const db = this.getDb();
    const rows = db
      .prepare(
        `SELECT id, file_path, modified_at, size_bytes FROM media_items WHERE drive_id = ?`
      )
      .all(driveId) as Array<{
      id: number;
      file_path: string;
      modified_at: number;
      size_bytes: number;
    }>;

    const map = new Map<string, ExistingFileStat>();
    for (const row of rows) {
      map.set(row.file_path, {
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

    const tx = db.transaction((batch: NewMediaItem[]) => {
      for (const item of batch) {
        stmt.run(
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
          item.geocodeSource ?? null
        );
      }
    });
    tx(items);
  }

  async pruneMissingMediaForDrive(
    driveId: string,
    seenPaths: Set<string>
  ): Promise<number> {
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
    const db = this.getDb();
    const { whereClause, params } = buildMediaQueryWhere(query);

    const sortColumnMap: Record<MediaQuery['sortBy'], string> = {
      takenAt: 'taken_at',
      modifiedAt: 'modified_at',
      name: 'file_name COLLATE NOCASE',
      size: 'size_bytes',
    };
    const sortCol = sortColumnMap[query.sortBy] ?? 'taken_at';
    const sortDir = query.sortDir === 'asc' ? 'ASC' : 'DESC';

    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM media_items ${whereClause}`)
      .get(...params) as { cnt: number } | undefined;
    const totalCount = Number(countRow?.cnt ?? 0);

    const limit = query.limit ?? 300;
    const offset = query.offset ?? 0;

    // Select lightweight columns for the grid (omit large exif_json & thumb_path)
    const rows = db
      .prepare(
        `SELECT id, drive_id, file_path, folder_path, file_name, ext, media_type,
                size_bytes, width, height, duration_sec, taken_at, modified_at, is_favorite,
                latitude, longitude, place_name, city, region, country, geocode_source,
                ocr_text, ocr_category, ocr_tags, ocr_scanned_at
         FROM media_items ${whereClause}
         ORDER BY ${sortCol} ${sortDir}, id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset) as Record<string, unknown>[];

    return {
      items: rows.map(rowToGridMediaItem),
      totalCount,
    };
  }

  async getMediaById(id: number): Promise<MediaItem | null> {
    const db = this.getDb();
    const row = db
      .prepare(`SELECT * FROM media_items WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    return row ? rowToFullMediaItem(row) : null;
  }

  async getMediaByIds(ids: number[]): Promise<MediaItem[]> {
    if (ids.length === 0) return [];
    const db = this.getDb();
    const placeholders = ids.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT * FROM media_items WHERE id IN (${placeholders})`)
      .all(...ids) as Record<string, unknown>[];
    return rows.map(rowToFullMediaItem);
  }

  async getFoldersForDrive(
    driveId: string | 'all',
    driveMountPath?: string
  ): Promise<FolderNode[]> {
    const db = this.getDb();
    const where = driveId === 'all' ? '' : 'WHERE drive_id = ?';
    const rows = (
      driveId === 'all'
        ? db
            .prepare(
              `SELECT folder_path, COUNT(*) AS cnt FROM media_items GROUP BY folder_path`
            )
            .all()
        : db
            .prepare(
              `SELECT folder_path, COUNT(*) AS cnt FROM media_items ${where} GROUP BY folder_path`
            )
            .all(driveId)
    ) as Array<{ folder_path: string; cnt: number }>;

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
    db.prepare(
      `UPDATE media_items SET is_favorite = CASE WHEN is_favorite = 1 THEN 0 ELSE 1 END WHERE id = ?`
    ).run(id);
    return this.getMediaById(id);
  }

  async deleteMediaByIds(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    const db = this.getDb();
    const affectedPersonIds = new Set<number>();
    const tx = db.transaction(() => {
      const chunkSize = 400;
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        const personRows = db
          .prepare(
            `SELECT DISTINCT person_id FROM face_detections WHERE media_id IN (${placeholders}) AND person_id IS NOT NULL`
          )
          .all(...chunk) as Array<{ person_id: number }>;
        for (const r of personRows) {
          affectedPersonIds.add(Number(r.person_id));
        }
        db.prepare(`DELETE FROM face_detections WHERE media_id IN (${placeholders})`).run(
          ...chunk
        );
        db.prepare(`DELETE FROM media_items WHERE id IN (${placeholders})`).run(
          ...chunk
        );
      }
    });
    tx();
    for (const pid of affectedPersonIds) {
      await this.recomputePersonStats(pid);
    }
    await this.deleteEmptyUnnamedPersons();
  }

  async updateMediaThumbPath(id: number, thumbPath: string): Promise<void> {
    const db = this.getDb();
    db.prepare(`UPDATE media_items SET thumb_path = ? WHERE id = ?`).run(
      thumbPath,
      id
    );
  }

  async updateMediaVideoMetadata(
    id: number,
    meta: { width?: number; height?: number; durationSec?: number; thumbPath?: string }
  ): Promise<void> {
    const db = this.getDb();
    db.prepare(
      `UPDATE media_items
       SET width = COALESCE(?, width),
           height = COALESCE(?, height),
           duration_sec = COALESCE(?, duration_sec),
           thumb_path = COALESCE(?, thumb_path)
       WHERE id = ?`
    ).run(
      meta.width ?? null,
      meta.height ?? null,
      meta.durationSec ?? null,
      meta.thumbPath ?? null,
      id
    );
  }

  async getMediaPendingFaceScan(options: {
    driveId?: string | 'all';
    includeVideos?: boolean;
    rescanAll?: boolean;
  }): Promise<PendingFaceMediaRow[]> {
    const db = this.getDb();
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
    const rows = db
      .prepare(
        `SELECT id, drive_id, file_path, media_type, ext, thumb_path
         FROM media_items ${where}
         ORDER BY taken_at DESC, id DESC`
      )
      .all(...params) as Record<string, unknown>[];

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
    this.getDb()
      .prepare(`UPDATE media_items SET face_scanned_at = ? WHERE id = ?`)
      .run(timestamp, mediaId);
  }

  async markMediaFaceScannedBatch(mediaIds: number[], timestamp: number): Promise<void> {
    if (mediaIds.length === 0) return;
    const db = this.getDb();
    const tx = db.transaction(() => {
      const chunkSize = 400;
      for (let i = 0; i < mediaIds.length; i += chunkSize) {
        const chunk = mediaIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        db.prepare(
          `UPDATE media_items SET face_scanned_at = ? WHERE id IN (${placeholders})`
        ).run(timestamp, ...chunk);
      }
    });
    tx();
  }

  async clearFacesForMedia(mediaIds: number[]): Promise<void> {
    if (mediaIds.length === 0) return;
    const db = this.getDb();
    const affectedPersonIds = new Set<number>();
    const tx = db.transaction(() => {
      const chunkSize = 400;
      for (let i = 0; i < mediaIds.length; i += chunkSize) {
        const chunk = mediaIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        const rows = db
          .prepare(
            `SELECT DISTINCT person_id FROM face_detections WHERE media_id IN (${placeholders}) AND person_id IS NOT NULL`
          )
          .all(...chunk) as Array<{ person_id: number }>;
        for (const r of rows) affectedPersonIds.add(Number(r.person_id));
        db.prepare(`DELETE FROM face_detections WHERE media_id IN (${placeholders})`).run(
          ...chunk
        );
      }
    });
    tx();
    for (const pid of affectedPersonIds) {
      await this.recomputePersonStats(pid);
    }
    await this.deleteEmptyUnnamedPersons();
  }

  async insertFaceDetections(rows: NewFaceDetectionRow[]): Promise<number[]> {
    if (rows.length === 0) return [];
    const db = this.getDb();
    const stmt = db.prepare(`
      INSERT INTO face_detections (
        media_id, person_id, box_x, box_y, box_w, box_h, score, embedding_blob, crop_path, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ids: number[] = [];
    const tx = db.transaction((batch: NewFaceDetectionRow[]) => {
      for (const row of batch) {
        const info = stmt.run(
          row.mediaId,
          row.personId ?? null,
          row.boxX,
          row.boxY,
          row.boxW,
          row.boxH,
          row.score,
          float32ToBuffer(row.embedding),
          row.cropPath ?? null,
          row.createdAt
        );
        ids.push(Number(info.lastInsertRowid));
      }
    });
    tx(rows);
    return ids;
  }

  async updateFaceCropPath(detectionId: number, cropPath: string): Promise<void> {
    this.getDb()
      .prepare(`UPDATE face_detections SET crop_path = ? WHERE id = ?`)
      .run(cropPath, detectionId);
  }

  async getFaceCropPath(detectionId: number): Promise<string | null> {
    const row = this.getDb()
      .prepare(`SELECT crop_path FROM face_detections WHERE id = ?`)
      .get(detectionId) as { crop_path: string | null } | undefined;
    return row?.crop_path ?? null;
  }

  async getAllPersonClusters(): Promise<PersonClusterEntry[]> {
    const rows = this.getDb()
      .prepare(`SELECT * FROM persons ORDER BY id ASC`)
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      isNamed: Number(r.is_named) === 1,
      coverDetectionId:
        r.cover_detection_id != null ? Number(r.cover_detection_id) : undefined,
      centroid: bufferToFloat32(r.centroid_blob as Buffer),
      faceCount: Number(r.face_count),
    }));
  }

  async listPeople(): Promise<PersonProfile[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT id, name, is_named, cover_detection_id, face_count, created_at, updated_at
         FROM persons
         WHERE face_count > 0 OR is_named = 1
         ORDER BY is_named DESC, face_count DESC, updated_at DESC`
      )
      .all() as Record<string, unknown>[];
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
    const r = this.getDb()
      .prepare(
        `SELECT id, name, is_named, cover_detection_id, face_count, created_at, updated_at
         FROM persons WHERE id = ?`
      )
      .get(personId) as Record<string, unknown> | undefined;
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
    const info = db
      .prepare(
        `INSERT INTO persons (name, is_named, cover_detection_id, centroid_blob, face_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name,
        input.isNamed ? 1 : 0,
        input.coverDetectionId ?? null,
        float32ToBuffer(input.centroid),
        input.faceCount ?? 0,
        now,
        now
      );
    const created = await this.getPersonById(Number(info.lastInsertRowid));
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
    const params: Array<string | number | Buffer | null> = [];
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
      params.push(float32ToBuffer(patch.centroid));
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
    this.getDb()
      .prepare(`UPDATE persons SET ${sets.join(', ')} WHERE id = ?`)
      .run(...params);
  }

  async reassignPersonDetections(fromPersonId: number, toPersonId: number): Promise<number> {
    const db = this.getDb();
    const tx = db.transaction(() => {
      const info = db
        .prepare(`UPDATE face_detections SET person_id = ? WHERE person_id = ?`)
        .run(toPersonId, fromPersonId);
      db.prepare(`DELETE FROM persons WHERE id = ?`).run(fromPersonId);
      return Number(info.changes);
    });
    return tx();
  }

  async assignDetectionsToPerson(detectionIds: number[], personId: number): Promise<void> {
    if (detectionIds.length === 0) return;
    const db = this.getDb();
    const tx = db.transaction(() => {
      const chunkSize = 400;
      for (let i = 0; i < detectionIds.length; i += chunkSize) {
        const chunk = detectionIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(',');
        db.prepare(
          `UPDATE face_detections SET person_id = ? WHERE id IN (${placeholders})`
        ).run(personId, ...chunk);
      }
    });
    tx();
  }

  async getDetectionsByPerson(personId: number): Promise<StoredDetectionEmbedding[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT id, media_id, person_id, embedding_blob FROM face_detections WHERE person_id = ?`
      )
      .all(personId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      embedding: bufferToFloat32(r.embedding_blob as Buffer),
    }));
  }

  async getDetectionsByIds(detectionIds: number[]): Promise<StoredDetectionEmbedding[]> {
    if (detectionIds.length === 0) return [];
    const placeholders = detectionIds.map(() => '?').join(',');
    const rows = this.getDb()
      .prepare(
        `SELECT id, media_id, person_id, embedding_blob FROM face_detections WHERE id IN (${placeholders})`
      )
      .all(...detectionIds) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      embedding: bufferToFloat32(r.embedding_blob as Buffer),
    }));
  }

  async getUnnamedDetections(): Promise<StoredDetectionEmbedding[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT fd.id, fd.media_id, fd.person_id, fd.embedding_blob
         FROM face_detections fd
         LEFT JOIN persons p ON p.id = fd.person_id
         WHERE fd.person_id IS NULL OR p.is_named = 0`
      )
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      embedding: bufferToFloat32(r.embedding_blob as Buffer),
    }));
  }

  async getFacesForMedia(mediaId: number): Promise<FaceDetection[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT fd.id, fd.media_id, fd.person_id, fd.box_x, fd.box_y, fd.box_w, fd.box_h, fd.score,
                p.name AS person_name, p.is_named AS person_is_named
         FROM face_detections fd
         LEFT JOIN persons p ON p.id = fd.person_id
         WHERE fd.media_id = ?
         ORDER BY fd.box_x ASC`
      )
      .all(mediaId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      mediaId: Number(r.media_id),
      personId: r.person_id != null ? Number(r.person_id) : undefined,
      personName: r.person_name != null ? String(r.person_name) : undefined,
      personIsNamed:
        r.person_is_named != null ? Number(r.person_is_named) === 1 : undefined,
      boxX: Number(r.box_x),
      boxY: Number(r.box_y),
      boxW: Number(r.box_w),
      boxH: Number(r.box_h),
      score: Number(r.score),
    }));
  }

  async unassignDetection(detectionId: number): Promise<number | undefined> {
    const db = this.getDb();
    const row = db
      .prepare(`SELECT person_id FROM face_detections WHERE id = ?`)
      .get(detectionId) as { person_id: number | null } | undefined;
    const prevPersonId = row?.person_id != null ? Number(row.person_id) : undefined;
    db.prepare(`UPDATE face_detections SET person_id = NULL WHERE id = ?`).run(
      detectionId
    );
    if (prevPersonId != null) {
      await this.recomputePersonStats(prevPersonId);
    }
    return prevPersonId;
  }

  async recomputePersonStats(personId: number): Promise<PersonProfile | null> {
    const db = this.getDb();
    const countRow = db
      .prepare(
        `SELECT COUNT(DISTINCT media_id) AS cnt FROM face_detections WHERE person_id = ?`
      )
      .get(personId) as { cnt: number } | undefined;
    const faceCount = Number(countRow?.cnt ?? 0);
    const coverRow = db
      .prepare(
        `SELECT id FROM face_detections WHERE person_id = ? ORDER BY score DESC, id ASC LIMIT 1`
      )
      .get(personId) as { id: number } | undefined;
    const coverDetectionId = coverRow?.id != null ? Number(coverRow.id) : null;
    await this.updatePerson(personId, { faceCount, coverDetectionId });
    return this.getPersonById(personId);
  }

  async deleteEmptyUnnamedPersons(): Promise<void> {
    this.getDb()
      .prepare(`DELETE FROM persons WHERE is_named = 0 AND face_count <= 0`)
      .run();
  }

  async getGeoPoints(driveId: string | 'all'): Promise<GeoMediaPoint[]> {
    const db = this.getDb();
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = db
      .prepare(
        `SELECT id, drive_id, latitude, longitude, place_name, city, country, taken_at
         FROM media_items
         WHERE latitude IS NOT NULL AND longitude IS NOT NULL ${driveCond}
         ORDER BY taken_at DESC, id DESC`
      )
      .all(...params) as Record<string, unknown>[];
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
    const db = this.getDb();
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = db
      .prepare(
        `SELECT id, latitude, longitude, city, region, country, geocode_source
         FROM media_items
         WHERE latitude IS NOT NULL AND longitude IS NOT NULL ${driveCond}
         ORDER BY taken_at DESC, id DESC`
      )
      .all(...params) as Array<{
      id: number;
      latitude: number;
      longitude: number;
      city?: string | null;
      region?: string | null;
      country?: string | null;
      geocode_source?: string | null;
    }>;
    return buildPlacesSummaryFromRows(rows);
  }

  async getMediaMissingLatLonFromExif(): Promise<ExifBackfillRow[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT id, exif_json
         FROM media_items
         WHERE latitude IS NULL AND exif_json IS NOT NULL AND exif_json LIKE '%latitude%'`
      )
      .all() as Array<{ id: number; exif_json: string }>;
    return rows.map((row) => ({
      id: Number(row.id),
      exifJson: String(row.exif_json),
    }));
  }

  async getMediaMissingOfflinePlace(): Promise<PendingGeocodeMediaRow[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT id, drive_id, latitude, longitude, place_name, city, region, country
         FROM media_items
         WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND place_name IS NULL`
      )
      .all() as Record<string, unknown>[];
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
    const db = this.getDb();
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = db
      .prepare(
        `SELECT id, drive_id, latitude, longitude, place_name, city, region, country
         FROM media_items
         WHERE latitude IS NOT NULL AND longitude IS NOT NULL
           AND (geocode_source IS NULL OR geocode_source != 'nominatim')
           ${driveCond}
         ORDER BY taken_at DESC, id DESC`
      )
      .all(...params) as Record<string, unknown>[];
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
    const tx = db.transaction((batch: MediaGeoUpdate[]) => {
      for (const u of batch) {
        stmt.run(
          u.latitude ?? null,
          u.longitude ?? null,
          u.placeName ?? null,
          u.city ?? null,
          u.region ?? null,
          u.country ?? null,
          u.geocodeSource ?? null,
          u.id
        );
      }
    });
    tx(updates);
  }

  async getGeocodeCache(coordKey: string): Promise<CachedGeocodeEntry | null> {
    const row = this.getDb()
      .prepare(
        `SELECT coord_key, latitude, longitude, place_name, city, region, country, source, updated_at
         FROM geocode_cache WHERE coord_key = ?`
      )
      .get(coordKey) as Record<string, unknown> | undefined;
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
    this.getDb()
      .prepare(
        `INSERT INTO geocode_cache (
          coord_key, latitude, longitude, place_name, city, region, country, source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(coord_key) DO UPDATE SET
          place_name = excluded.place_name,
          city = excluded.city,
          region = excluded.region,
          country = excluded.country,
          source = excluded.source,
          updated_at = excluded.updated_at`
      )
      .run(
        entry.coordKey,
        entry.latitude,
        entry.longitude,
        entry.placeName ?? null,
        entry.city ?? null,
        entry.region ?? null,
        entry.country ?? null,
        entry.source,
        entry.updatedAt
      );
  }

  async getFolderContents(
    driveId: string | 'all',
    folderPath: string | null
  ): Promise<FolderContentsResult> {
    const db = this.getDb();
    const where = driveId === 'all' ? '' : 'WHERE drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const statRows = db
      .prepare(
        `SELECT drive_id, folder_path, COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes
         FROM media_items ${where}
         GROUP BY drive_id, folder_path`
      )
      .all(...params) as Array<{
      drive_id: string;
      folder_path: string;
      cnt: number;
      total_bytes: number;
    }>;

    const coverRows = db
      .prepare(
        `WITH ranked AS (
           SELECT id, folder_path,
                  ROW_NUMBER() OVER (PARTITION BY folder_path ORDER BY taken_at DESC, id DESC) AS rn
           FROM media_items ${where}
         )
         SELECT folder_path, id FROM ranked WHERE rn <= 4 ORDER BY folder_path ASC, rn ASC`
      )
      .all(...params) as Array<{ folder_path: string; id: number }>;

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
    const db = this.getDb();
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId, driveId];
    const rows = db
      .prepare(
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
         ORDER BY size_bytes DESC, taken_at ASC, id ASC`
      )
      .all(...params) as Record<string, unknown>[];
    return rows.map(rowToDuplicateCandidate);
  }

  async getImagesForPerceptualHash(
    driveId: string | 'all'
  ): Promise<DuplicateHashCandidateRow[]> {
    const db = this.getDb();
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = db
      .prepare(
        `SELECT id, drive_id, file_path, file_name, media_type, size_bytes, modified_at,
                width, height, taken_at, thumb_path, file_hash, dhash, hash_mtime
         FROM media_items
         WHERE media_type = 'image' ${driveCond}
         ORDER BY taken_at DESC, id DESC`
      )
      .all(...params) as Record<string, unknown>[];
    return rows.map(rowToDuplicateCandidate);
  }

  async updateMediaHashesBatch(updates: MediaHashUpdate[]): Promise<void> {
    if (updates.length === 0) return;
    const db = this.getDb();
    const stmt = db.prepare(`
      UPDATE media_items SET
        file_hash = COALESCE(?, file_hash),
        dhash = COALESCE(?, dhash),
        hash_mtime = ?
      WHERE id = ?
    `);
    const tx = db.transaction((batch: MediaHashUpdate[]) => {
      for (const u of batch) {
        stmt.run(u.fileHash ?? null, u.dhash ?? null, u.hashMtime, u.id);
      }
    });
    tx(updates);
  }

  async getDuplicateSummaryItems(
    driveId: string | 'all'
  ): Promise<DuplicateIndexedMediaItem[]> {
    const db = this.getDb();
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = db
      .prepare(
        `SELECT id, drive_id, file_path, folder_path, file_name, ext, media_type,
                size_bytes, width, height, duration_sec, taken_at, modified_at, is_favorite,
                latitude, longitude, place_name, city, region, country, geocode_source,
                file_hash, dhash
         FROM media_items
         WHERE (file_hash IS NOT NULL OR dhash IS NOT NULL) ${driveCond}
         ORDER BY taken_at ASC, id ASC`
      )
      .all(...params) as Record<string, unknown>[];
    return rows.map((row) => ({
      ...rowToFullMediaItem(row),
      fileHash: row.file_hash != null ? String(row.file_hash) : undefined,
      dhash: row.dhash != null ? String(row.dhash) : undefined,
    }));
  }

  async getAppSetting(key: string): Promise<string | null> {
    const row = this.getDb()
      .prepare(`SELECT value FROM app_settings WHERE key = ?`)
      .get(key) as { value: string } | undefined;
    return row?.value != null ? String(row.value) : null;
  }

  async setAppSetting(key: string, value: string): Promise<void> {
    this.getDb()
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`
      )
      .run(key, value, Date.now());
  }

  async getAllDetectionsWithScores(): Promise<StoredDetectionWithScore[]> {
    const rows = this.getDb()
      .prepare(
        `SELECT fd.id, fd.media_id, fd.person_id, fd.score, fd.embedding_blob,
                COALESCE(p.is_named, 0) AS is_named_person
         FROM face_detections fd
         LEFT JOIN persons p ON p.id = fd.person_id
         ORDER BY fd.score DESC, fd.id ASC`
      )
      .all() as Record<string, unknown>[];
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
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE face_detections
         SET person_id = NULL
         WHERE person_id IS NOT NULL
           AND person_id IN (SELECT id FROM persons WHERE is_named = 0)`
      ).run();
      db.prepare(`DELETE FROM persons WHERE is_named = 0`).run();
    });
    tx();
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

    const rows = this.getDb()
      .prepare(
        `SELECT id, drive_id, file_path, ext, thumb_path
         FROM media_items
         WHERE ${conditions.join(' AND ')}
         ORDER BY taken_at DESC, id DESC`
      )
      .all(...params) as Record<string, unknown>[];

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
    const stmt = db.prepare(`
      UPDATE media_items SET
        ocr_text = ?,
        ocr_category = ?,
        ocr_tags = ?,
        ocr_scanned_at = ?
      WHERE id = ?
    `);
    const tx = db.transaction((batch: MediaOcrUpdate[]) => {
      for (const u of batch) {
        stmt.run(
          u.ocrText,
          u.ocrCategory ?? null,
          u.ocrTags && u.ocrTags.length > 0 ? JSON.stringify(u.ocrTags) : null,
          u.ocrScannedAt,
          u.id
        );
      }
    });
    tx(updates);
  }

  async clearOcrResults(driveId: string | 'all' = 'all'): Promise<void> {
    const db = this.getDb();
    if (driveId === 'all') {
      db.prepare(
        `UPDATE media_items SET ocr_text = NULL, ocr_category = NULL, ocr_tags = NULL, ocr_scanned_at = NULL`
      ).run();
    } else {
      db.prepare(
        `UPDATE media_items SET ocr_text = NULL, ocr_category = NULL, ocr_tags = NULL, ocr_scanned_at = NULL WHERE drive_id = ?`
      ).run(driveId);
    }
  }

  async getOcrCategoryCounts(driveId: string | 'all'): Promise<OcrCategoryCounts> {
    const driveCond = driveId === 'all' ? '' : 'AND drive_id = ?';
    const params = driveId === 'all' ? [] : [driveId];
    const rows = this.getDb()
      .prepare(
        `SELECT ocr_category, ocr_tags
         FROM media_items
         WHERE ocr_category = 'greeting' ${driveCond}`
      )
      .all(...params) as Array<{ ocr_category?: string | null; ocr_tags?: string | null }>;
    return buildOcrCountsFromRows(rows);
  }
}
