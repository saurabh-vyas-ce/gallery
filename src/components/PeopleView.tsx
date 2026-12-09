import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  Check,
  CheckSquare,
  Download,
  GitMerge,
  Loader2,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanFace,
  SlidersHorizontal,
  Square,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  FaceModelStatus,
  FaceRecognitionSettings,
  FaceRegroupResult,
  FaceScanOptions,
  FaceScanProgress,
  PersonProfile,
  SaveFaceProfileInput,
} from '../shared/types.ts';
import { formatBytes } from '../utils/format.ts';

interface PeopleViewProps {
  people: PersonProfile[];
  scanProgress: FaceScanProgress;
  modelStatus?: FaceModelStatus;
  faceSettings?: FaceRecognitionSettings;
  onSaveFaceSettings?: (settings: FaceRecognitionSettings) => Promise<void>;
  onRegroupFaces?: (
    settings: FaceRecognitionSettings
  ) => Promise<FaceRegroupResult | undefined>;
  onDownloadModels?: () => void;
  onCancelModelDownload?: () => void;
  onDeleteModels?: () => void;
  activeDriveId: string | 'all';
  activeDriveName?: string;
  onStartScan: (options: FaceScanOptions) => void;
  onPauseScan: () => void;
  onResumeScan: () => void;
  onStopScan: () => void;
  onOpenPerson: (personId: number) => void;
  onOpenPeopleGroup?: (personIds: number[], matchMode: 'all' | 'any') => void;
  onSaveProfile: (input: SaveFaceProfileInput) => Promise<void>;
  onRenamePerson: (personId: number, name: string) => Promise<void>;
  onMergePeople: (sourcePersonId: number, targetPersonId: number) => Promise<void>;
}

const DEFAULT_FACE_SETTINGS: FaceRecognitionSettings = {
  minDetectionScore: 0.5,
  maxRecognitionDistance: 0.58,
  minRecognizedFaces: 1,
};

const FACE_SETTINGS_PRESETS: Array<{
  id: string;
  label: string;
  desc: string;
  settings: FaceRecognitionSettings;
}> = [
  {
    id: 'strict',
    label: 'Strict (High Precision)',
    desc: 'Fewer false positives, tighter matching',
    settings: {
      minDetectionScore: 0.7,
      maxRecognitionDistance: 0.48,
      minRecognizedFaces: 3,
    },
  },
  {
    id: 'balanced',
    label: 'Balanced (Default)',
    desc: 'Recommended everyday balance',
    settings: DEFAULT_FACE_SETTINGS,
  },
  {
    id: 'loose',
    label: 'Loose (Max Recall)',
    desc: 'Includes side angles & more clusters',
    settings: {
      minDetectionScore: 0.4,
      maxRecognitionDistance: 0.68,
      minRecognizedFaces: 1,
    },
  },
];

function clampSetting(val: number, min: number, max: number, decimals = 2): number {
  const clamped = Math.min(max, Math.max(min, val));
  return Number(clamped.toFixed(decimals));
}

function FaceAvatar({
  coverDetectionId,
  name,
}: {
  coverDetectionId?: number;
  name: string;
}) {
  const [failed, setFailed] = useState(false);

  if (coverDetectionId == null || failed) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-zinc-800 text-zinc-500">
        <User className="w-10 h-10" />
      </div>
    );
  }

  return (
    <img
      src={`face-crop://item/${coverDetectionId}`}
      alt={name}
      onError={() => setFailed(true)}
      className="w-full h-full object-cover"
    />
  );
}

export function PeopleView({
  people,
  scanProgress,
  modelStatus = {
    status: 'installed',
    downloadedBytes: 0,
    totalBytes: 0,
    modelsDir: '',
  },
  faceSettings = DEFAULT_FACE_SETTINGS,
  onSaveFaceSettings,
  onRegroupFaces,
  onDownloadModels,
  onCancelModelDownload,
  onDeleteModels,
  activeDriveId,
  activeDriveName,
  onStartScan,
  onPauseScan,
  onResumeScan,
  onStopScan,
  onOpenPerson,
  onOpenPeopleGroup,
  onSaveProfile,
  onRenamePerson,
  onMergePeople,
}: PeopleViewProps) {
  const [includeVideos, setIncludeVideos] = useState(false);
  const [savedProfilesOnly, setSavedProfilesOnly] = useState(false);
  const [preferCachedThumbnails, setPreferCachedThumbnails] = useState(true);
  const [faceSizePreset, setFaceSizePreset] = useState<'normal' | 'large' | 'all'>('normal');
  const [editingPersonId, setEditingPersonId] = useState<number | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [mergingSourceId, setMergingSourceId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [draftSettings, setDraftSettings] =
    useState<FaceRecognitionSettings>(faceSettings);
  const [regrouping, setRegrouping] = useState(false);
  const [regroupSummary, setRegroupSummary] = useState<string | null>(null);
  const [showBelowMinClusters, setShowBelowMinClusters] = useState(false);

  const [groupSelectMode, setGroupSelectMode] = useState(false);
  const [selectedClusterIds, setSelectedClusterIds] = useState<Set<number>>(new Set());
  const [batchGroupName, setBatchGroupName] = useState('');
  const [groupingBusy, setGroupingBusy] = useState(false);

  const [photoFilterMode, setPhotoFilterMode] = useState(false);
  const [filterPersonIds, setFilterPersonIds] = useState<number[]>([]);
  const [filterMatchMode, setFilterMatchMode] = useState<'all' | 'any'>('all');

  useEffect(() => {
    setDraftSettings(faceSettings);
  }, [faceSettings]);

  useEffect(() => {
    if (!showSettings) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSettings]);

  const toggleFilterPerson = (personId: number) => {
    setFilterPersonIds((prev) =>
      prev.includes(personId)
        ? prev.filter((id) => id !== personId)
        : [...prev, personId]
    );
  };

  const selectedFilterPeople = filterPersonIds
    .map((id) => people.find((p) => p.id === id))
    .filter((p): p is PersonProfile => Boolean(p));

  const namedPeople = people.filter((p) => p.isNamed);
  const allUnnamedClusters = people.filter((p) => !p.isNamed && p.faceCount > 0);
  const minFacesCutoff = faceSettings.minRecognizedFaces;
  const qualifiedUnnamed = allUnnamedClusters.filter(
    (c) => c.faceCount >= minFacesCutoff
  );
  const belowMinUnnamed = allUnnamedClusters.filter(
    (c) => c.faceCount < minFacesCutoff
  );
  const unnamedClusters = showBelowMinClusters
    ? allUnnamedClusters
    : qualifiedUnnamed;
  const modelsInstalled = modelStatus.status === 'installed';
  const modelsDownloading = modelStatus.status === 'downloading';
  const modelPct =
    modelStatus.totalBytes > 0
      ? Math.min(
          100,
          Math.round((modelStatus.downloadedBytes / modelStatus.totalBytes) * 100)
        )
      : 0;

  const isScanning = scanProgress.status === 'scanning';
  const isPaused = scanProgress.status === 'paused';
  const isActive = isScanning || isPaused;
  const pct =
    scanProgress.totalMedia > 0
      ? Math.min(
          100,
          Math.round((scanProgress.scannedMedia / scanProgress.totalMedia) * 100)
        )
      : 0;

  const submitSaveProfile = async (person: PersonProfile) => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setBusyId(person.id);
    try {
      await onSaveProfile({ name: trimmed, sourcePersonId: person.id });
      setEditingPersonId(null);
      setNameInput('');
    } finally {
      setBusyId(null);
    }
  };

  const submitRename = async (person: PersonProfile) => {
    const trimmed = nameInput.trim();
    if (!trimmed) return;
    setBusyId(person.id);
    try {
      await onRenamePerson(person.id, trimmed);
      setEditingPersonId(null);
      setNameInput('');
    } finally {
      setBusyId(null);
    }
  };

  const getSizeOptions = () => {
    if (faceSizePreset === 'large') return { minFacePx: 64, minFaceRatio: 0.12 };
    if (faceSizePreset === 'all') return { minFacePx: 18, minFaceRatio: 0.02 };
    return { minFacePx: 36, minFaceRatio: 0.06 };
  };

  const handleSaveSettingsOnly = async () => {
    await onSaveFaceSettings?.(draftSettings);
    setRegroupSummary('Settings saved for future face scans.');
  };

  const handleApplyAndRegroup = async () => {
    setRegrouping(true);
    setRegroupSummary(null);
    try {
      const res = await onRegroupFaces?.(draftSettings);
      if (res) {
        setRegroupSummary(
          `Grouped into ${res.unnamedClusters} clusters (${res.namedMatches} matched saved profiles${
            res.hiddenBelowMin > 0 ? `, ${res.hiddenBelowMin} below min faces` : ''
          }).`
        );
      }
    } finally {
      setRegrouping(false);
    }
  };

  const toggleClusterSelection = (id: number) => {
    setSelectedClusterIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchGroupSelected = async () => {
    const ids = [...selectedClusterIds];
    if (ids.length === 0) return;
    setGroupingBusy(true);
    try {
      const [primaryId, ...restIds] = ids;
      for (const sourceId of restIds) {
        await onMergePeople(sourceId, primaryId);
      }
      const trimmedName = batchGroupName.trim();
      if (trimmedName) {
        await onSaveProfile({ name: trimmedName, sourcePersonId: primaryId });
      }
      setSelectedClusterIds(new Set());
      setBatchGroupName('');
      setGroupSelectMode(false);
    } finally {
      setGroupingBusy(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-y-auto bg-zinc-950 p-6 space-y-8">
      {/* Header & Face Scan Controls */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
              <ScanFace className="w-5 h-5 text-sky-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-100">
                People & Face Albums
              </h2>
              <p className="text-xs text-zinc-400">
                Scope:{' '}
                <span className="text-zinc-200 font-medium">
                  {activeDriveId === 'all'
                    ? 'All Connected Drives'
                    : activeDriveName ?? activeDriveId}
                </span>{' '}
                • Save a face profile anytime—even mid-scan—to auto-group past and incoming photos.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <select
              value={faceSizePreset}
              disabled={isActive}
              onChange={(e) =>
                setFaceSizePreset(e.target.value as 'normal' | 'large' | 'all')
              }
              title="Minimum face size to scan"
              aria-label="Minimum face size"
              className="text-xs text-zinc-200 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 focus:outline-none cursor-pointer disabled:opacity-50"
            >
              <option value="normal">Skip Small Faces (≥ 36px)</option>
              <option value="large">Close-ups Only (≥ 64px)</option>
              <option value="all">Include Tiny Faces (≥ 18px)</option>
            </select>

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              aria-expanded={showSettings}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                showSettings
                  ? 'bg-sky-500/20 text-sky-200 border-sky-500/40'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-zinc-800'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400" />
              <span>Face Settings</span>
            </button>

            <button
              type="button"
              onClick={() => void window.galleryAPI?.app.minimizeToTray()}
              title="Hide window and keep scanning in the System Tray"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5 text-sky-400" />
              <span>Run in Tray</span>
            </button>

            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-300 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeVideos}
                disabled={isActive}
                onChange={(e) => setIncludeVideos(e.target.checked)}
                className="accent-sky-500 cursor-pointer"
              />
              <span>Include Videos</span>
            </label>

            <label
              title={
                namedPeople.length === 0
                  ? 'Save at least one face profile first to use Saved Profiles Only mode'
                  : 'Only store faces matching your saved profiles (skips creating unnamed clusters)'
              }
              className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 select-none ${
                namedPeople.length === 0
                  ? 'text-zinc-500 cursor-not-allowed'
                  : 'text-zinc-300 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={savedProfilesOnly && namedPeople.length > 0}
                disabled={isActive || namedPeople.length === 0}
                onChange={(e) => setSavedProfilesOnly(e.target.checked)}
                className="accent-sky-500 cursor-pointer"
              />
              <span>Saved Profiles Only</span>
            </label>

            <label
              title="Scan local cached thumbnails when available (much faster on external/USB drives)"
              className="inline-flex items-center gap-1.5 text-xs text-zinc-300 px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={preferCachedThumbnails}
                disabled={isActive}
                onChange={(e) => setPreferCachedThumbnails(e.target.checked)}
                className="accent-sky-500 cursor-pointer"
              />
              <span>Fast Thumb Scan</span>
            </label>

            {isActive ? (
              <>
                <button
                  type="button"
                  onClick={isPaused ? onResumeScan : onPauseScan}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-amber-500/20 text-amber-200 border border-amber-500/40 hover:bg-amber-500/30 cursor-pointer"
                >
                  {isPaused ? (
                    <Play className="w-3.5 h-3.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                  {isPaused ? 'Resume Scan' : 'Pause Scan'}
                </button>
                <button
                  type="button"
                  onClick={onStopScan}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                  Stop
                </button>
              </>
            ) : !modelsInstalled ? (
              modelsDownloading ? (
                <button
                  type="button"
                  onClick={onCancelModelDownload}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-rose-500/20 text-rose-200 border border-rose-500/40 hover:bg-rose-500/30 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Cancel Download
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onDownloadModels}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Face Models ({formatBytes(modelStatus.totalBytes || 16140916)})
                </button>
              )
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    onStartScan({
                      driveId: activeDriveId,
                      includeVideos,
                      rescanAll: false,
                      savedProfilesOnly:
                        savedProfilesOnly && namedPeople.length > 0,
                      preferCachedThumbnails,
                      minDetectionScore: draftSettings.minDetectionScore,
                      maxRecognitionDistance: draftSettings.maxRecognitionDistance,
                      ...getSizeOptions(),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                >
                  <ScanFace className="w-3.5 h-3.5" />
                  Scan Unscanned Media
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onStartScan({
                      driveId: activeDriveId,
                      includeVideos,
                      rescanAll: true,
                      savedProfilesOnly:
                        savedProfilesOnly && namedPeople.length > 0,
                      preferCachedThumbnails,
                      minDetectionScore: draftSettings.minDetectionScore,
                      maxRecognitionDistance: draftSettings.maxRecognitionDistance,
                      ...getSizeOptions(),
                    })
                  }
                  title="Re-detect faces across all scanned media"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Rescan All
                </button>
                {onDeleteModels && (
                  <button
                    type="button"
                    onClick={onDeleteModels}
                    title="Remove downloaded ONNX face models from disk"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-rose-300 bg-zinc-900 border border-zinc-800 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove Models</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Facial Recognition Settings Popup Modal */}
        {showSettings && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Facial Recognition Tuning"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowSettings(false);
            }}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950 p-6 space-y-5 shadow-2xl">
              <div className="flex items-start justify-between gap-4 border-b border-zinc-800/80 pb-4">
                <div>
                  <h3 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                    Facial Recognition Tuning
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Fine-tune SCRFD detection confidence, ArcFace embedding matching distance, and cluster thresholds.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  aria-label="Close facial recognition settings"
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-medium text-zinc-400 mr-1">
                  Quick Presets:
                </span>
                {FACE_SETTINGS_PRESETS.map((preset) => {
                  const isCurrentPreset =
                    Math.abs(
                      draftSettings.minDetectionScore - preset.settings.minDetectionScore
                    ) < 0.01 &&
                    Math.abs(
                      draftSettings.maxRecognitionDistance -
                        preset.settings.maxRecognitionDistance
                    ) < 0.01 &&
                    draftSettings.minRecognizedFaces ===
                      preset.settings.minRecognizedFaces;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.desc}
                      onClick={() => setDraftSettings(preset.settings)}
                      className={`px-3 py-1.5 rounded-lg text-[11px] border transition-colors cursor-pointer ${
                        isCurrentPreset
                          ? 'bg-sky-500/20 text-sky-200 border-sky-500/40 font-medium'
                          : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:bg-zinc-800'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                {/* 1. Minimum Detection Score */}
                <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-4 space-y-3 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <label
                      htmlFor="min-detection-score"
                      className="font-semibold text-zinc-100 leading-snug"
                    >
                      Minimum Detection Score
                    </label>
                    <span className="font-mono text-sm font-bold text-sky-300 tabular-nums shrink-0">
                      {draftSettings.minDetectionScore.toFixed(2)}
                    </span>
                  </div>

                  <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/25 font-medium whitespace-nowrap">
                    {draftSettings.minDetectionScore >= 0.65
                      ? 'Strict filter'
                      : draftSettings.minDetectionScore <= 0.42
                        ? 'Sensitive capture'
                        : 'Standard quality'}
                  </span>

                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      aria-label="Decrease minimum detection score"
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          minDetectionScore: clampSetting(s.minDetectionScore - 0.05, 0.35, 0.9),
                        }))
                      }
                      className="p-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 cursor-pointer shrink-0"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      id="min-detection-score"
                      type="range"
                      min={0.35}
                      max={0.9}
                      step={0.05}
                      value={draftSettings.minDetectionScore}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          minDetectionScore: Number(e.target.value),
                        }))
                      }
                      className="min-w-0 flex-1 w-full accent-sky-500 cursor-pointer"
                    />
                    <button
                      type="button"
                      aria-label="Increase minimum detection score"
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          minDetectionScore: clampSetting(s.minDetectionScore + 0.05, 0.35, 0.9),
                        }))
                      }
                      className="p-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex justify-between text-[10px] text-zinc-500">
                    <span>0.35 (More faces)</span>
                    <span>0.90 (Crisp frontal)</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Filters weak or blurry background detections before embedding.
                  </p>
                </div>

                {/* 2. Max Recognition Distance */}
                <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-4 space-y-3 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <label
                      htmlFor="max-recognition-distance"
                      className="font-semibold text-zinc-100 leading-snug"
                    >
                      Max Recognition Distance
                    </label>
                    <span className="font-mono text-sm font-bold text-sky-300 tabular-nums shrink-0">
                      {draftSettings.maxRecognitionDistance.toFixed(2)}
                    </span>
                  </div>

                  <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 font-medium tabular-nums whitespace-nowrap">
                    {Math.round((1 - draftSettings.maxRecognitionDistance) * 100)}% min similarity
                  </span>

                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      aria-label="Decrease max recognition distance"
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          maxRecognitionDistance: clampSetting(
                            s.maxRecognitionDistance - 0.02,
                            0.2,
                            0.85
                          ),
                        }))
                      }
                      className="p-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 cursor-pointer shrink-0"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      id="max-recognition-distance"
                      type="range"
                      min={0.2}
                      max={0.85}
                      step={0.02}
                      value={draftSettings.maxRecognitionDistance}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          maxRecognitionDistance: Number(e.target.value),
                        }))
                      }
                      className="min-w-0 flex-1 w-full accent-sky-500 cursor-pointer"
                    />
                    <button
                      type="button"
                      aria-label="Increase max recognition distance"
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          maxRecognitionDistance: clampSetting(
                            s.maxRecognitionDistance + 0.02,
                            0.2,
                            0.85
                          ),
                        }))
                      }
                      className="p-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex justify-between text-[10px] text-zinc-500">
                    <span>0.20 (Very strict)</span>
                    <span>0.85 (Loose merge)</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Cosine distance cutoff for matching two faces as the same person.
                  </p>
                </div>

                {/* 3. Minimum Recognized Faces */}
                <div className="rounded-xl border border-zinc-800/90 bg-zinc-900/50 p-4 space-y-3 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <label
                      htmlFor="min-recognized-faces"
                      className="font-semibold text-zinc-100 leading-snug"
                    >
                      Minimum Recognized Faces
                    </label>
                    <span className="font-mono text-sm font-bold text-sky-300 tabular-nums shrink-0">
                      {draftSettings.minRecognizedFaces}
                    </span>
                  </div>

                  <span className="inline-block text-[10px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/25 font-medium tabular-nums whitespace-nowrap">
                    {allUnnamedClusters.filter((c) => c.faceCount >= draftSettings.minRecognizedFaces).length}{' '}
                    shown / {allUnnamedClusters.filter((c) => c.faceCount < draftSettings.minRecognizedFaces).length}{' '}
                    hidden
                  </span>

                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      aria-label="Decrease minimum recognized faces"
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          minRecognizedFaces: clampSetting(s.minRecognizedFaces - 1, 1, 20, 0),
                        }))
                      }
                      className="p-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 cursor-pointer shrink-0"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      id="min-recognized-faces"
                      type="range"
                      min={1}
                      max={20}
                      step={1}
                      value={draftSettings.minRecognizedFaces}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          minRecognizedFaces: Number(e.target.value),
                        }))
                      }
                      className="min-w-0 flex-1 w-full accent-sky-500 cursor-pointer"
                    />
                    <button
                      type="button"
                      aria-label="Increase minimum recognized faces"
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          minRecognizedFaces: clampSetting(s.minRecognizedFaces + 1, 1, 20, 0),
                        }))
                      }
                      className="p-1 rounded-md bg-zinc-950 border border-zinc-800 text-zinc-300 hover:bg-zinc-800 cursor-pointer shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  <div className="flex justify-between text-[10px] text-zinc-500">
                    <span>1 (Show everyone)</span>
                    <span>20 (Frequent only)</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Minimum detections needed before displaying an unnamed person group.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-800/80 text-xs">
                <div className="text-[11px] text-emerald-300">
                  {regroupSummary ?? ''}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setDraftSettings(DEFAULT_FACE_SETTINGS)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Defaults
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveSettingsOnly()}
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer"
                  >
                    Save Settings
                  </button>
                  <button
                    type="button"
                    disabled={regrouping || isActive}
                    onClick={() => void handleApplyAndRegroup()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer disabled:opacity-50"
                  >
                    {regrouping && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Apply &amp; Re-group Faces
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSettings(false)}
                    className="px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* On-Demand Model Download Prompt / Progress */}
        {!modelsInstalled && (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-zinc-200">
                {modelsDownloading ? (
                  <span className="inline-flex items-center gap-2 font-medium text-sky-300">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Downloading {modelStatus.currentFile ?? 'face models'}...
                  </span>
                ) : (
                  <span>
                    <strong className="text-sky-300">Face models not downloaded.</strong>{' '}
                    Models are downloaded on demand ({formatBytes(modelStatus.totalBytes || 16140916)}) and run 100% locally via ONNX Runtime.
                  </span>
                )}
              </div>
              {modelsDownloading && (
                <span className="text-zinc-300 tabular-nums font-medium">
                  {formatBytes(modelStatus.downloadedBytes)} /{' '}
                  {formatBytes(modelStatus.totalBytes)} ({modelPct}%)
                </span>
              )}
            </div>

            {modelsDownloading && (
              <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-sky-500 transition-all duration-150"
                  style={{ width: `${modelPct}%` }}
                />
              </div>
            )}

            {modelStatus.status === 'error' && modelStatus.error && (
              <p className="text-xs text-rose-400">
                Download failed: {modelStatus.error}
              </p>
            )}
          </div>
        )}

        {/* Live Progress Strip */}
        {(isActive ||
          scanProgress.status === 'completed' ||
          scanProgress.status === 'stopped' ||
          scanProgress.status === 'error') && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-zinc-300">
                {isScanning && (
                  <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
                )}
                <span className="font-medium capitalize">
                  {scanProgress.status === 'scanning'
                    ? 'Scanning faces in background'
                    : scanProgress.status}
                </span>
                <span className="text-zinc-500 tabular-nums">
                  ({scanProgress.scannedMedia.toLocaleString()} /{' '}
                  {scanProgress.totalMedia.toLocaleString()} media •{' '}
                  {scanProgress.facesDetected.toLocaleString()} faces •{' '}
                  {scanProgress.namedMatches.toLocaleString()} auto-matched)
                </span>
              </div>
              <span className="text-zinc-400 tabular-nums font-medium">{pct}%</span>
            </div>

            <div className="h-1.5 w-full rounded-full bg-zinc-800 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  scanProgress.status === 'error'
                    ? 'bg-rose-500'
                    : isPaused
                      ? 'bg-amber-400'
                      : 'bg-sky-500'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>

            {scanProgress.currentPath && isActive && (
              <p className="text-[11px] text-zinc-500 font-mono truncate">
                {scanProgress.currentPath}
              </p>
            )}
            {scanProgress.error && (
              <p className="text-xs text-rose-400">{scanProgress.error}</p>
            )}
          </div>
        )}
      </section>

      {/* Saved Face Profiles (Albums) & Multi-Person Group Filter */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-200">
              Saved Face Profiles ({namedPeople.length})
            </h3>
            <p className="text-[11px] text-zinc-500">
              Open any person&apos;s album, or select multiple people to find photos where they appear together.
            </p>
          </div>
          {people.length > 1 && onOpenPeopleGroup && (
            <button
              type="button"
              onClick={() => {
                setPhotoFilterMode((v) => !v);
                if (photoFilterMode) setFilterPersonIds([]);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                photoFilterMode
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40 font-medium'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-800'
              }`}
            >
              <Users className="w-3.5 h-3.5 text-emerald-400" />
              <span>{photoFilterMode ? 'Exit Group Filter' : 'Find Group Photos'}</span>
            </button>
          )}
        </div>

        {photoFilterMode && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-emerald-200 font-medium">
                {selectedFilterPeople.length === 0
                  ? 'Click 2 or more people below to find photos containing them:'
                  : 'Group Filter:'}
              </span>
              {selectedFilterPeople.map((person, idx) => (
                <span key={person.id} className="inline-flex items-center gap-1.5">
                  {idx > 0 && (
                    <span className="text-[10px] font-semibold uppercase text-emerald-300">
                      {filterMatchMode === 'all' ? 'AND' : 'OR'}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-zinc-900 border border-emerald-500/40 text-zinc-100">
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
                      onClick={() => toggleFilterPerson(person.id)}
                      aria-label={`Remove ${person.name} from group filter`}
                      className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                </span>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="inline-flex rounded-lg bg-zinc-950 border border-zinc-800 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setFilterMatchMode('all')}
                  className={`px-2 py-1 rounded-md cursor-pointer ${
                    filterMatchMode === 'all'
                      ? 'bg-emerald-600 text-white font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Together (ALL)
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMatchMode('any')}
                  className={`px-2 py-1 rounded-md cursor-pointer ${
                    filterMatchMode === 'any'
                      ? 'bg-emerald-600 text-white font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Either (ANY)
                </button>
              </div>

              {selectedFilterPeople.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenPeopleGroup?.(filterPersonIds, filterMatchMode)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>
                    Show Photos ({selectedFilterPeople.length}{' '}
                    {filterMatchMode === 'all' ? 'together' : 'any'})
                  </span>
                </button>
              )}
            </div>
          </div>
        )}

        {namedPeople.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
            No saved face profiles yet. Start a face scan and save any detected person below—or tag a face in the Lightbox.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {namedPeople.map((person) => {
              const isEditing = editingPersonId === person.id;
              const isMerging = mergingSourceId === person.id;
              const isPickedForFilter = filterPersonIds.includes(person.id);

              return (
                <div
                  key={person.id}
                  className={`group relative rounded-2xl border p-3 flex flex-col items-center text-center transition-colors ${
                    photoFilterMode && isPickedForFilter
                      ? 'border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/40'
                      : 'border-zinc-800/80 bg-zinc-900/60 hover:border-sky-500/50'
                  }`}
                >
                  {photoFilterMode && (
                    <button
                      type="button"
                      onClick={() => toggleFilterPerson(person.id)}
                      aria-label={`Include ${person.name} in group filter`}
                      className={`absolute top-2 left-2 p-1 rounded border cursor-pointer ${
                        isPickedForFilter
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-zinc-950/90 text-zinc-400 border-zinc-700'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      photoFilterMode
                        ? toggleFilterPerson(person.id)
                        : onOpenPerson(person.id)
                    }
                    className="w-24 h-24 rounded-full overflow-hidden ring-2 ring-zinc-800 group-hover:ring-sky-500/60 transition-all cursor-pointer"
                  >
                    <FaceAvatar
                      coverDetectionId={person.coverDetectionId}
                      name={person.name}
                    />
                  </button>

                  {isEditing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitRename(person);
                      }}
                      className="mt-2.5 w-full flex items-center gap-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        placeholder="Name..."
                        className="w-full px-2 py-1 text-xs rounded bg-zinc-950 border border-sky-500 text-zinc-100 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busyId === person.id}
                        className="p-1 rounded bg-sky-600 text-white cursor-pointer"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingPersonId(null)}
                        className="p-1 rounded bg-zinc-800 text-zinc-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          photoFilterMode
                            ? toggleFilterPerson(person.id)
                            : onOpenPerson(person.id)
                        }
                        className="mt-2.5 text-xs font-semibold text-zinc-100 hover:text-sky-300 truncate max-w-full cursor-pointer"
                      >
                        {person.name}
                      </button>
                      <span className="text-[11px] text-zinc-500 tabular-nums">
                        {person.faceCount.toLocaleString()} photos
                      </span>
                    </>
                  )}

                  {isMerging && namedPeople.length > 1 && (
                    <div className="mt-2 w-full">
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const targetId = Number(e.target.value);
                          if (targetId > 0) {
                            void onMergePeople(person.id, targetId);
                            setMergingSourceId(null);
                          }
                        }}
                        className="w-full text-[11px] rounded bg-zinc-950 border border-zinc-700 text-zinc-200 px-1.5 py-1"
                      >
                        <option value="" disabled>
                          Merge into...
                        </option>
                        {namedPeople
                          .filter((other) => other.id !== person.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.name}
                            </option>
                          ))}
                      </select>
                    </div>
                  )}

                  {/* Quick Hover Actions */}
                  <div className="opacity-0 group-hover:opacity-100 absolute top-2 right-2 flex gap-1 transition-opacity">
                    <button
                      type="button"
                      title="Rename profile"
                      onClick={() => {
                        setEditingPersonId(person.id);
                        setNameInput(person.name);
                        setMergingSourceId(null);
                      }}
                      className="p-1 rounded-md bg-zinc-950/90 text-zinc-400 hover:text-zinc-100 border border-zinc-800 cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    {namedPeople.length > 1 && (
                      <button
                        type="button"
                        title="Merge with another profile"
                        onClick={() =>
                          setMergingSourceId((v) =>
                            v === person.id ? null : person.id
                          )
                        }
                        className="p-1 rounded-md bg-zinc-950/90 text-zinc-400 hover:text-sky-300 border border-zinc-800 cursor-pointer"
                      >
                        <GitMerge className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Unnamed Detected People (Live Clusters During Scan) */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-zinc-200">
              Detected Faces ({unnamedClusters.length})
            </h3>
            <p className="text-[11px] text-zinc-500">
              Click &ldquo;Save Profile&rdquo; on any face, or select multiple clusters to group/merge them together.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {belowMinUnnamed.length > 0 && (
              <button
                type="button"
                onClick={() => setShowBelowMinClusters((v) => !v)}
                className="px-2.5 py-1 rounded-lg text-xs bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
              >
                {showBelowMinClusters
                  ? `Hide smaller groups (${belowMinUnnamed.length})`
                  : `Show smaller groups (${belowMinUnnamed.length})`}
              </button>
            )}
            {unnamedClusters.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  setGroupSelectMode((v) => !v);
                  setSelectedClusterIds(new Set());
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs border cursor-pointer ${
                  groupSelectMode
                    ? 'bg-sky-500/20 text-sky-200 border-sky-500/40'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-800'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {groupSelectMode ? 'Done Selecting' : 'Select & Group'}
              </button>
            )}
          </div>
        </div>

        {groupSelectMode && selectedClusterIds.size > 0 && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-sky-200 font-medium">
              {selectedClusterIds.size} cluster(s) selected for grouping
            </span>
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="text"
                value={batchGroupName}
                onChange={(e) => setBatchGroupName(e.target.value)}
                placeholder="Optional profile name..."
                className="px-2.5 py-1 rounded bg-zinc-950 border border-zinc-700 text-zinc-100 text-xs focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                disabled={groupingBusy}
                onClick={() => void handleBatchGroupSelected()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg font-medium bg-sky-600 hover:bg-sky-500 text-white cursor-pointer disabled:opacity-50"
              >
                {groupingBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                Group Selected
              </button>
            </div>
          </div>
        )}

        {unnamedClusters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500">
            {isScanning
              ? 'Detecting faces... unnamed clusters will appear here live as photos are processed.'
              : belowMinUnnamed.length > 0
                ? `${belowMinUnnamed.length} smaller cluster(s) hidden below minimum (${minFacesCutoff} faces).`
                : 'No unnamed face clusters right now.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {unnamedClusters.map((cluster) => {
              const isSaving = editingPersonId === cluster.id;
              const isClusterSelected = selectedClusterIds.has(cluster.id);
              const isPickedForFilter = filterPersonIds.includes(cluster.id);

              return (
                <div
                  key={cluster.id}
                  className={`relative rounded-2xl border p-3 flex flex-col items-center text-center transition-colors ${
                    photoFilterMode && isPickedForFilter
                      ? 'border-emerald-500 bg-emerald-500/15'
                      : isClusterSelected
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'border-zinc-800/80 bg-zinc-900/40 hover:border-zinc-700'
                  }`}
                >
                  {photoFilterMode && (
                    <button
                      type="button"
                      onClick={() => toggleFilterPerson(cluster.id)}
                      aria-label={`Include ${cluster.name} in group filter`}
                      className={`absolute top-2 left-2 p-1 rounded border cursor-pointer ${
                        isPickedForFilter
                          ? 'bg-emerald-600 text-white border-emerald-400'
                          : 'bg-zinc-950/90 text-zinc-400 border-zinc-700'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                  {groupSelectMode && (
                    <button
                      type="button"
                      onClick={() => toggleClusterSelection(cluster.id)}
                      aria-label={`Select cluster ${cluster.name}`}
                      className={`absolute top-2 right-2 p-1 rounded border cursor-pointer ${
                        isClusterSelected
                          ? 'bg-sky-600 text-white border-sky-400'
                          : 'bg-zinc-950/90 text-zinc-400 border-zinc-700'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      photoFilterMode
                        ? toggleFilterPerson(cluster.id)
                        : groupSelectMode
                          ? toggleClusterSelection(cluster.id)
                          : onOpenPerson(cluster.id)
                    }
                    className="w-20 h-20 rounded-full overflow-hidden ring-2 ring-zinc-800 hover:ring-sky-500/50 transition-all cursor-pointer"
                  >
                    <FaceAvatar
                      coverDetectionId={cluster.coverDetectionId}
                      name={cluster.name}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onOpenPerson(cluster.id)}
                    className="mt-2 text-xs font-medium text-zinc-300 hover:text-zinc-100 cursor-pointer"
                  >
                    {cluster.name}
                  </button>
                  <span className="text-[11px] text-zinc-500 tabular-nums">
                    {cluster.faceCount.toLocaleString()} photos
                  </span>

                  {isSaving ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submitSaveProfile(cluster);
                      }}
                      className="mt-2 w-full space-y-1.5"
                    >
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          autoFocus
                          value={nameInput}
                          onChange={(e) => setNameInput(e.target.value)}
                          placeholder="Enter name..."
                          className="w-full px-2 py-1 text-xs rounded bg-zinc-950 border border-sky-500 text-zinc-100 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={busyId === cluster.id}
                          aria-label="Confirm save profile"
                          className="p-1 rounded bg-sky-600 text-white cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPersonId(null)}
                          className="p-1 rounded bg-zinc-800 text-zinc-400 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>

                      {namedPeople.length > 0 && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const targetId = Number(e.target.value);
                            if (targetId > 0) {
                              const target = namedPeople.find(
                                (p) => p.id === targetId
                              );
                              if (target) {
                                void onSaveProfile({
                                  name: target.name,
                                  sourcePersonId: cluster.id,
                                  mergeIntoPersonId: target.id,
                                });
                                setEditingPersonId(null);
                              }
                            }
                          }}
                          className="w-full text-[11px] rounded bg-zinc-950 border border-zinc-700 text-zinc-300 px-1.5 py-1"
                        >
                          <option value="" disabled>
                            Or add to existing...
                          </option>
                          {namedPeople.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPersonId(cluster.id);
                        setNameInput('');
                      }}
                      className="mt-2.5 w-full inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-sky-600/20 text-sky-300 border border-sky-500/30 hover:bg-sky-600/30 cursor-pointer"
                    >
                      <UserPlus className="w-3 h-3" />
                      Save Profile
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
