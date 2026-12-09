import {
  Camera,
  Calendar,
  FileText,
  Folder,
  Globe2,
  HardDrive,
  Loader2,
  MapPin,
} from 'lucide-react';
import {
  formatOcrTagLabel,
  OCR_CATEGORY_LABELS,
} from '../shared/ocrUtils.ts';
import type { ExifMetadata, MediaItem, StorageDevice } from '../shared/types.ts';
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatExposureTime,
} from '../utils/format.ts';

interface ExifPanelProps {
  item: MediaItem;
  drive?: StorageDevice;
  onViewOnMap?: (loc: {
    latitude: number;
    longitude: number;
    mediaId: number;
    label?: string;
  }) => void;
  onScanOcr?: (mediaId: number) => Promise<void>;
  scanningOcr?: boolean;
  ocrNote?: string | null;
}

export function ExifPanel({
  item,
  drive,
  onViewOnMap,
  onScanOcr,
  scanningOcr = false,
  ocrNote = null,
}: ExifPanelProps) {
  let exif: ExifMetadata | null = null;
  if (item.exifJson) {
    try {
      exif = JSON.parse(item.exifJson) as ExifMetadata;
    } catch {
      exif = null;
    }
  }

  return (
    <aside className="w-80 shrink-0 border-l border-zinc-800 bg-zinc-950/95 p-4 overflow-y-auto text-xs space-y-5">
      <div>
        <h3 className="text-sm font-semibold text-zinc-100 break-all">
          {item.fileName}
        </h3>
        <p className="text-[11px] text-zinc-500 mt-0.5 uppercase">
          {item.ext.replace('.', '')} • {item.mediaType}
        </p>
      </div>

      {/* File & Storage Info */}
      <div className="space-y-2.5">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
          File Details
        </h4>
        <div className="space-y-2 text-zinc-300">
          <div className="flex items-start gap-2">
            <HardDrive className="w-3.5 h-3.5 text-zinc-500 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="text-zinc-200 font-medium">
                {drive?.name ?? item.driveId}
              </div>
              <div className="text-[11px] text-zinc-500 break-all font-mono">
                {item.filePath}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <span className="text-zinc-400 truncate" title={item.folderPath}>
              {item.folderPath}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Calendar className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            <div>
              <div>Taken: {formatDateTime(item.takenAt)}</div>
              <div className="text-[11px] text-zinc-500">
                Modified: {formatDateTime(item.modifiedAt)}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-800">
            <div className="text-[10px] text-zinc-500">Size</div>
            <div className="font-medium text-zinc-200 tabular-nums">
              {formatBytes(item.sizeBytes)}
            </div>
          </div>
          <div className="p-2 rounded-lg bg-zinc-900 border border-zinc-800">
            <div className="text-[10px] text-zinc-500">
              {item.mediaType === 'video' ? 'Duration / Res' : 'Dimensions'}
            </div>
            <div className="font-medium text-zinc-200 tabular-nums">
              {item.width && item.height
                ? `${item.width} × ${item.height}`
                : 'Unknown'}
              {item.durationSec ? ` • ${formatDuration(item.durationSec)}` : ''}
            </div>
          </div>
        </div>
      </div>

      {/* Camera / EXIF Info */}
      {exif && (exif.make || exif.model || exif.iso || exif.fNumber || exif.focalLength) && (
        <div className="space-y-2.5">
          <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
            Camera & Exposure
          </h4>
          <div className="p-3 rounded-lg bg-zinc-900 border border-zinc-800 space-y-2">
            {(exif.make || exif.model) && (
              <div className="flex items-center gap-2 text-zinc-200 font-medium">
                <Camera className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>{[exif.make, exif.model].filter(Boolean).join(' ')}</span>
              </div>
            )}
            {exif.lensModel && (
              <div className="text-[11px] text-zinc-400">{exif.lensModel}</div>
            )}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {exif.focalLength && (
                <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 tabular-nums">
                  {exif.focalLength}mm
                </span>
              )}
              {exif.fNumber && (
                <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 tabular-nums">
                  f/{exif.fNumber}
                </span>
              )}
              {exif.exposureTime && (
                <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 tabular-nums">
                  {formatExposureTime(exif.exposureTime)}
                </span>
              )}
              {exif.iso && (
                <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 tabular-nums">
                  ISO {exif.iso}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* GPS & Resolved Place */}
      {(item.latitude ?? exif?.latitude) != null &&
        (item.longitude ?? exif?.longitude) != null && (
          <div className="space-y-2">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              Location
            </h4>
            <div className="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 space-y-2">
              {item.placeName && (
                <div className="flex items-start gap-2 text-zinc-200">
                  <Globe2 className="w-3.5 h-3.5 text-sky-400 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-medium break-words">{item.placeName}</div>
                    {(item.region || item.country) && (
                      <div className="text-[11px] text-zinc-400">
                        {[item.city, item.region, item.country].filter(Boolean).join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 text-zinc-400 tabular-nums">
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="truncate">
                    {(item.latitude ?? exif!.latitude!).toFixed(5)},{' '}
                    {(item.longitude ?? exif!.longitude!).toFixed(5)}
                  </span>
                </div>
                {onViewOnMap && (
                  <button
                    type="button"
                    onClick={() =>
                      onViewOnMap({
                        latitude: item.latitude ?? exif!.latitude!,
                        longitude: item.longitude ?? exif!.longitude!,
                        mediaId: item.id,
                        label: item.placeName || item.fileName,
                      })
                    }
                    className="px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-medium shrink-0 cursor-pointer"
                  >
                    View on Map
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

      {/* Greetings Classification (OCR) */}
      {item.mediaType === 'image' && (
        <div className="space-y-2.5 pt-2 border-t border-zinc-800/80">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-sky-400" />
              <span>Greetings (OCR)</span>
            </h4>
            {onScanOcr && (
              <button
                type="button"
                disabled={scanningOcr}
                onClick={() => void onScanOcr(item.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 text-[11px] disabled:opacity-50 cursor-pointer"
              >
                {scanningOcr && <Loader2 className="w-3 h-3 animate-spin text-sky-400" />}
                <span>{item.ocrScannedAt != null ? 'Rescan' : 'Scan Greeting'}</span>
              </button>
            )}
          </div>

          {ocrNote && <p className="text-[11px] text-amber-300">{ocrNote}</p>}

          {item.ocrCategory === 'greeting' ? (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/25">
                {OCR_CATEGORY_LABELS[item.ocrCategory]}
              </span>
              {(item.ocrTags ?? []).map((tag) => (
                <span
                  key={tag}
                  className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300"
                >
                  {formatOcrTagLabel(tag)}
                </span>
              ))}
            </div>
          ) : item.ocrScannedAt != null ? (
            <p className="text-[11px] text-zinc-500">Not detected as a greeting.</p>
          ) : (
            <p className="text-[11px] text-zinc-500">Not scanned for greetings yet.</p>
          )}
        </div>
      )}
    </aside>
  );
}
