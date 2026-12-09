import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  FolderOpen,
  Heart,
  Info,
  Loader2,
  RotateCcw,
  ScanFace,
  Share2,
  Trash2,
  UserMinus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  FaceDetection,
  MediaItem,
  PersonProfile,
  SaveFaceProfileInput,
  StorageDevice,
} from '../shared/types.ts';
import { ExifPanel } from './ExifPanel.tsx';

interface LightboxProps {
  item: MediaItem;
  drive?: StorageDevice;
  people?: PersonProfile[];
  hasPrev: boolean;
  hasNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onToggleFavorite: (id: number) => void;
  onRevealInFolder: (id: number) => void;
  onShareItem?: (id: number) => void;
  onMoveToTrash: (id: number) => void;
  onSaveFaceProfile?: (input: SaveFaceProfileInput) => Promise<void>;
  onUnassignFace?: (detectionId: number) => Promise<void>;
  onSeparateFace?: (detectionId: number, newName?: string) => Promise<void>;
  onOpenPersonAlbum?: (personId: number) => void;
  onViewOnMap?: (loc: {
    latitude: number;
    longitude: number;
    mediaId: number;
    label?: string;
  }) => void;
}

export function Lightbox({
  item,
  drive,
  people = [],
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  onToggleFavorite,
  onRevealInFolder,
  onShareItem,
  onMoveToTrash,
  onSaveFaceProfile,
  onUnassignFace,
  onSeparateFace,
  onOpenPersonAlbum,
  onViewOnMap,
}: LightboxProps) {
  const [showInfo, setShowInfo] = useState(true);
  const [showFaces, setShowFaces] = useState(true);
  const [faces, setFaces] = useState<FaceDetection[]>([]);
  const [scanningFaces, setScanningFaces] = useState(false);
  const [faceScanNote, setFaceScanNote] = useState<string | null>(null);
  const [scanningOcr, setScanningOcr] = useState(false);
  const [ocrScanNote, setOcrScanNote] = useState<string | null>(null);
  const [activeFaceId, setActiveFaceId] = useState<number | null>(null);
  const [faceNameInput, setFaceNameInput] = useState('');
  const [detailedItem, setDetailedItem] = useState<MediaItem>(item);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const dragOrigin = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const refreshFaces = async (mediaId: number) => {
    const faceApi = window.galleryAPI?.faces;
    if (!faceApi) return;
    const list = await faceApi.getForMedia(mediaId);
    setFaces(list);
  };

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setConfirmTrash(false);
    setActiveFaceId(null);
    setFaceNameInput('');
    setFaceScanNote(null);
    setScanningFaces(false);
    setOcrScanNote(null);
    setScanningOcr(false);
    setDetailedItem(item);
    setFaces([]);

    let cancelled = false;
    const mediaApi = window.galleryAPI?.media;
    if (mediaApi?.getDetails) {
      void mediaApi.getDetails(item.id).then((full) => {
        if (!cancelled && full) setDetailedItem(full);
      });
    }
    const faceApi = window.galleryAPI?.faces;
    if (faceApi?.getForMedia) {
      void faceApi.getForMedia(item.id).then((list) => {
        if (!cancelled) setFaces(list);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [item]);

  const handleScanOcr = async (mediaId: number) => {
    const ocrApi = window.galleryAPI?.ocr;
    if (!ocrApi || scanningOcr) return;
    setScanningOcr(true);
    setOcrScanNote(null);
    try {
      const status = await ocrApi.getModelStatus();
      if (status.status !== 'installed') {
        setOcrScanNote('Download OCR models in Greetings first');
        setTimeout(() => setOcrScanNote(null), 4000);
        return;
      }
      const updated = await ocrApi.scanMedia(mediaId);
      if (updated) {
        setDetailedItem(updated);
        if (updated.ocrCategory !== 'greeting') {
          setOcrScanNote('No greeting detected');
          setTimeout(() => setOcrScanNote(null), 3000);
        }
      }
    } catch (err) {
      setOcrScanNote(err instanceof Error ? err.message : 'OCR scan failed');
      setTimeout(() => setOcrScanNote(null), 4000);
    } finally {
      setScanningOcr(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        if (e.key === 'Escape') setActiveFaceId(null);
        return;
      }
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && hasPrev) onPrev();
      else if (e.key === 'ArrowRight' && hasNext) onNext();
      else if (e.key.toLowerCase() === 'i') setShowInfo((v) => !v);
      else if (e.key.toLowerCase() === 'o') setShowFaces((v) => !v);
      else if (e.key.toLowerCase() === 'f') onToggleFavorite(item.id);
      else if (e.key === 'Delete') setConfirmTrash(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasNext, hasPrev, item.id, onClose, onNext, onPrev, onToggleFavorite]);

  const handleWheel = (e: React.WheelEvent) => {
    if (item.mediaType !== 'image') return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => {
      const next = Math.min(8, Math.max(1, Number((z * factor).toFixed(2))));
      if (next === 1) setPan({ x: 0, y: 0 });
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-[2000] bg-black/95 flex flex-col">
      {/* Top Bar */}
      <div className="h-12 px-4 border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xs font-medium text-zinc-100 truncate">
            {item.fileName}
          </span>
          {drive && (
            <span className="text-[11px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 shrink-0">
              {drive.name}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {item.mediaType === 'image' && (
            <>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z / 1.25).toFixed(2))))}
                title="Zoom Out"
                className="p-2 rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs text-zinc-400 w-12 text-center tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(8, Number((z * 1.25).toFixed(2))))}
                title="Zoom In"
                className="p-2 rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {zoom > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  title="Reset Zoom"
                  className="p-2 rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
              <div className="h-4 w-px bg-zinc-800 mx-1" />
            </>
          )}

          <button
            type="button"
            onClick={() => onToggleFavorite(item.id)}
            title="Favorite (F)"
            className={`p-2 rounded-lg hover:bg-zinc-800 cursor-pointer ${
              item.isFavorite ? 'text-rose-400' : 'text-zinc-300'
            }`}
          >
            <Heart className={`w-4 h-4 ${item.isFavorite ? 'fill-rose-400' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => onRevealInFolder(item.id)}
            title="Open in File Manager"
            className="p-2 rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setConfirmTrash(true)}
            title="Move to Trash (Delete)"
            className="p-2 rounded-lg text-zinc-300 hover:text-rose-400 hover:bg-zinc-800 cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          {item.mediaType === 'image' && (
            <button
              type="button"
              disabled={scanningFaces}
              onClick={async () => {
                const faceApi = window.galleryAPI?.faces;
                if (!faceApi || scanningFaces) return;
                setScanningFaces(true);
                setFaceScanNote(null);
                try {
                  const status = await faceApi.getModelStatus();
                  if (status.status !== 'installed') {
                    setFaceScanNote('Download face models in People & Faces first');
                    setTimeout(() => setFaceScanNote(null), 4000);
                    return;
                  }
                  const found = await faceApi.scanMedia(item.id);
                  setFaces(found);
                  setShowFaces(true);
                  if (found.length === 0) {
                    setFaceScanNote('No faces found');
                    setTimeout(() => setFaceScanNote(null), 3000);
                  }
                } catch (err) {
                  setFaceScanNote(
                    err instanceof Error ? err.message : 'Face scan failed'
                  );
                  setTimeout(() => setFaceScanNote(null), 4000);
                } finally {
                  setScanningFaces(false);
                }
              }}
              title="Scan faces on this photo"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              {scanningFaces ? (
                <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
              ) : (
                <ScanFace className="w-3.5 h-3.5 text-sky-400" />
              )}
              <span>{faces.length > 0 ? 'Rescan Faces' : 'Scan Faces'}</span>
            </button>
          )}

          {item.mediaType === 'image' && (
            <button
              type="button"
              disabled={scanningOcr}
              onClick={() => void handleScanOcr(item.id)}
              title="Scan photo for greetings classification (OCR)"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 disabled:opacity-50 cursor-pointer"
            >
              {scanningOcr ? (
                <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
              ) : (
                <FileText className="w-3.5 h-3.5 text-sky-400" />
              )}
              <span>{detailedItem.ocrScannedAt != null ? 'Rescan Greeting' : 'Scan Greeting'}</span>
            </button>
          )}

          {(faceScanNote || ocrScanNote) && (
            <span className="text-[11px] text-zinc-400 px-1.5">
              {faceScanNote || ocrScanNote}
            </span>
          )}

          {faces.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFaces((v) => !v)}
              title="Toggle Face Boxes (O)"
              className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs hover:bg-zinc-800 cursor-pointer ${
                showFaces ? 'bg-zinc-800 text-sky-400' : 'text-zinc-300'
              }`}
            >
              <ScanFace className="w-4 h-4" />
              <span className="tabular-nums">{faces.length}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            title="Toggle Info (I)"
            className={`p-2 rounded-lg hover:bg-zinc-800 cursor-pointer ${
              showInfo ? 'bg-zinc-800 text-sky-400' : 'text-zinc-300'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>

          {onShareItem && (
            <button
              type="button"
              onClick={() => onShareItem(item.id)}
              title="Share on Local Network"
              className="p-2 rounded-lg text-sky-400 hover:bg-zinc-800 cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            className="p-2 rounded-lg text-zinc-300 hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 relative">
        <div
          className="flex-1 relative flex items-center justify-center overflow-hidden select-none"
          onWheel={handleWheel}
          onMouseDown={(e) => {
            if (item.mediaType !== 'image' || zoom <= 1) return;
            setDragging(true);
            dragOrigin.current = {
              x: e.clientX,
              y: e.clientY,
              panX: pan.x,
              panY: pan.y,
            };
          }}
          onMouseMove={(e) => {
            if (!dragging) return;
            setPan({
              x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
              y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
            });
          }}
          onMouseUp={() => setDragging(false)}
          onMouseLeave={() => setDragging(false)}
        >
          {item.mediaType === 'image' ? (
            <div
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                cursor: zoom > 1 ? (dragging ? 'grabbing' : 'grab') : 'default',
              }}
              className="relative inline-flex items-center justify-center max-w-full max-h-full transition-transform duration-75"
            >
              <img
                src={`media://item/${item.id}`}
                alt={item.fileName}
                draggable={false}
                className="max-w-full max-h-[calc(100vh-3.5rem)] object-contain block"
              />

              {showFaces &&
                faces.map((face) => {
                  const isActive = activeFaceId === face.id;
                  const namedPeople = people.filter((p) => p.isNamed);
                  return (
                    <div
                      key={face.id}
                      style={{
                        left: `${face.boxX * 100}%`,
                        top: `${face.boxY * 100}%`,
                        width: `${face.boxW * 100}%`,
                        height: `${face.boxH * 100}%`,
                      }}
                      className="absolute z-10"
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveFaceId(isActive ? null : face.id);
                          setFaceNameInput(face.personIsNamed ? face.personName ?? '' : '');
                        }}
                        title={
                          face.personName
                            ? `${face.personName} — Click to tag or open album`
                            : 'Click to save face profile'
                        }
                        className={`w-full h-full rounded-md border-2 transition-colors cursor-pointer ${
                          isActive || face.personIsNamed
                            ? 'border-sky-400/90 hover:border-sky-300'
                            : 'border-amber-300/80 hover:border-amber-200'
                        }`}
                      />

                      {face.personName && (
                        <span className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-medium text-zinc-100 border border-zinc-700/70">
                          {face.personName}
                        </span>
                      )}

                      {isActive && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-full left-1/2 -translate-x-1/2 mt-2 w-60 rounded-xl bg-zinc-900/95 border border-zinc-700 p-3 shadow-2xl z-20 space-y-2.5 text-left"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-semibold text-zinc-200">
                              {face.personIsNamed ? face.personName : 'Save Face Profile'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveFaceId(null)}
                              className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {onSaveFaceProfile && (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                const trimmed = faceNameInput.trim();
                                if (!trimmed) return;
                                await onSaveFaceProfile({
                                  name: trimmed,
                                  detectionIds: [face.id],
                                });
                                await refreshFaces(item.id);
                                setActiveFaceId(null);
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={faceNameInput}
                                onChange={(e) => setFaceNameInput(e.target.value)}
                                placeholder="Person name..."
                                className="flex-1 px-2 py-1 text-xs rounded bg-zinc-950 border border-zinc-700 focus:border-sky-500 text-zinc-100 focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="p-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                            </form>
                          )}

                          {onSaveFaceProfile && namedPeople.length > 0 && (
                            <select
                              defaultValue=""
                              onChange={async (e) => {
                                const targetId = Number(e.target.value);
                                const target = namedPeople.find((p) => p.id === targetId);
                                if (target) {
                                  await onSaveFaceProfile({
                                    name: target.name,
                                    detectionIds: [face.id],
                                    mergeIntoPersonId: target.id,
                                  });
                                  await refreshFaces(item.id);
                                  setActiveFaceId(null);
                                }
                              }}
                              className="w-full text-[11px] rounded bg-zinc-950 border border-zinc-700 text-zinc-300 px-2 py-1"
                            >
                              <option value="" disabled>
                                Assign to existing profile...
                              </option>
                              {namedPeople.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-800">
                            {face.personId != null && onOpenPersonAlbum && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenPersonAlbum(face.personId!);
                                }}
                                className="text-[11px] text-sky-400 hover:text-sky-300 font-medium cursor-pointer"
                              >
                                Open Album
                              </button>
                            )}
                            {face.personId != null && onSeparateFace && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await onSeparateFace(face.id);
                                  await refreshFaces(item.id);
                                  setActiveFaceId(null);
                                }}
                                title="Split this face into its own separate group"
                                className="text-[11px] text-amber-300 hover:text-amber-200 cursor-pointer"
                              >
                                Separate
                              </button>
                            )}
                            {face.personId != null && onUnassignFace && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await onUnassignFace(face.id);
                                  await refreshFaces(item.id);
                                  setActiveFaceId(null);
                                }}
                                className="inline-flex items-center gap-1 text-[11px] text-rose-400 hover:text-rose-300 cursor-pointer ml-auto"
                              >
                                <UserMinus className="w-3 h-3" />
                                Remove
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          ) : (
            <video
              key={item.id}
              src={`media://item/${item.id}`}
              controls
              autoPlay
              className="max-w-full max-h-full outline-none"
            />
          )}

          {hasPrev && (
            <button
              type="button"
              onClick={onPrev}
              aria-label="Previous media"
              className="absolute left-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/60 hover:bg-black/85 text-zinc-200 border border-zinc-700/60 cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          {hasNext && (
            <button
              type="button"
              onClick={onNext}
              aria-label="Next media"
              className="absolute right-4 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/60 hover:bg-black/85 text-zinc-200 border border-zinc-700/60 cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}

          {/* Trash Confirmation Overlay */}
          {confirmTrash && (
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-10">
              <div className="w-80 rounded-xl bg-zinc-900 border border-zinc-700 p-5 shadow-2xl space-y-3">
                <h4 className="text-sm font-semibold text-zinc-100">
                  Move to Trash?
                </h4>
                <p className="text-xs text-zinc-400 break-words">
                  "{item.fileName}" will be moved to your system Recycle Bin / Trash.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setConfirmTrash(false)}
                    className="px-3 py-1.5 rounded-lg text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => onMoveToTrash(item.id)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white cursor-pointer"
                  >
                    Move to Trash
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {showInfo && (
          <ExifPanel
            item={detailedItem}
            drive={drive}
            onScanOcr={handleScanOcr}
            scanningOcr={scanningOcr}
            ocrNote={ocrScanNote}
            onViewOnMap={
              onViewOnMap
                ? (loc) => {
                    onClose();
                    onViewOnMap(loc);
                  }
                : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
