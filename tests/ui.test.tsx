// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App.tsx';
import type { GalleryAPI, MediaItem, StorageDevice } from '../src/shared/types.ts';

const mockDrives: StorageDevice[] = [
  {
    id: 'drive-c',
    name: 'Local Disk (C:)',
    mountPath: 'C:\\',
    kind: 'internal',
    busType: 'NVMe',
    totalBytes: 500_000_000_000,
    freeBytes: 200_000_000_000,
    isConnected: true,
    mediaCount: 1,
  },
  {
    id: 'drive-e',
    name: 'External HDD (E:)',
    mountPath: 'E:\\',
    kind: 'external',
    busType: 'USB',
    totalBytes: 2_000_000_000_000,
    freeBytes: 1_200_000_000_000,
    isConnected: true,
    mediaCount: 1,
  },
];

const mockItems: MediaItem[] = [
  {
    id: 1,
    driveId: 'drive-c',
    filePath: 'C:\\Pictures\\mountain.jpg',
    folderPath: 'C:\\Pictures',
    fileName: 'mountain.jpg',
    ext: '.jpg',
    mediaType: 'image',
    sizeBytes: 2048,
    takenAt: Date.now(),
    modifiedAt: Date.now(),
    isFavorite: false,
  },
  {
    id: 2,
    driveId: 'drive-e',
    filePath: 'E:\\Backup\\drone.mp4',
    folderPath: 'E:\\Backup',
    fileName: 'drone.mp4',
    ext: '.mp4',
    mediaType: 'video',
    sizeBytes: 102400,
    durationSec: 42,
    takenAt: Date.now() - 86400000,
    modifiedAt: Date.now() - 86400000,
    isFavorite: true,
  },
];

describe('Gallery App UI — Storage Device Switching', () => {
  beforeEach(() => {
    const queryMock = vi.fn(async (params) => {
      const filtered =
        params.driveId === 'all'
          ? mockItems
          : mockItems.filter((i) => i.driveId === params.driveId);
      return { items: filtered, totalCount: filtered.length };
    });

    const mockApi: GalleryAPI = {
      drives: {
        list: vi.fn(async () => mockDrives),
        addCustomFolder: vi.fn(async () => null),
        removeCustomFolder: vi.fn(async () => {}),
        onChanged: vi.fn(() => () => {}),
      },
      scanner: {
        start: vi.fn(async () => {}),
        pause: vi.fn(async () => {}),
        resume: vi.fn(async () => {}),
        cancel: vi.fn(async () => {}),
        getProgress: vi.fn(async () => ({})),
        onProgress: vi.fn(() => () => {}),
      },
      media: {
        query: queryMock,
        getFolders: vi.fn(async () => []),
        getDetails: vi.fn(async () => null),
        toggleFavorite: vi.fn(async () => null),
        revealInFolder: vi.fn(async () => true),
        moveToTrash: vi.fn(async () => ({ trashedIds: [], errors: [] })),
      },
      thumbnails: {
        onVideoRequest: vi.fn(() => () => {}),
        submitVideoResult: vi.fn(async () => {}),
        reportVideoError: vi.fn(async () => {}),
      },
      faces: {
        getModelStatus: vi.fn(async () => ({
          status: 'not_installed' as const,
          downloadedBytes: 0,
          totalBytes: 16140916,
          modelsDir: '',
        })),
        onModelStatus: vi.fn(() => () => {}),
        downloadModels: vi.fn(async () => ({
          status: 'installed' as const,
          downloadedBytes: 16140916,
          totalBytes: 16140916,
          modelsDir: '',
        })),
        cancelModelDownload: vi.fn(async () => {}),
        deleteModels: vi.fn(async () => ({
          status: 'not_installed' as const,
          downloadedBytes: 0,
          totalBytes: 16140916,
          modelsDir: '',
        })),
        startScan: vi.fn(async () => {}),
        pauseScan: vi.fn(async () => {}),
        resumeScan: vi.fn(async () => {}),
        stopScan: vi.fn(async () => {}),
        getProgress: vi.fn(async () => ({
          status: 'idle' as const,
          totalMedia: 0,
          scannedMedia: 0,
          facesDetected: 0,
          namedMatches: 0,
          unnamedClusters: 0,
          currentPath: '',
        })),
        onProgress: vi.fn(() => () => {}),
        listPeople: vi.fn(async () => []),
        onPeopleUpdated: vi.fn(() => () => {}),
        getForMedia: vi.fn(async () => []),
        scanMedia: vi.fn(async () => []),
        saveProfile: vi.fn(),
        renamePerson: vi.fn(async () => null),
        mergePeople: vi.fn(async () => null),
        unassignDetection: vi.fn(async () => {}),
        getSettings: vi.fn(async () => ({
          minDetectionScore: 0.5,
          maxRecognitionDistance: 0.58,
          minRecognizedFaces: 1,
        })),
        updateSettings: vi.fn(async (s) => s),
        regroup: vi.fn(async () => ({
          namedMatches: 0,
          unnamedClusters: 0,
          hiddenBelowMin: 0,
        })),
        separateDetections: vi.fn(async () => null),
      },
      geo: {
        getPoints: vi.fn(async () => []),
        getPlaces: vi.fn(async () => ({
          totalGeotagged: 0,
          pendingEnrichment: 0,
          countries: [],
          cities: [],
        })),
        getMapCities: vi.fn(async () => []),
        startEnrichment: vi.fn(async () => {}),
        pauseEnrichment: vi.fn(async () => {}),
        resumeEnrichment: vi.fn(async () => {}),
        stopEnrichment: vi.fn(async () => {}),
        getProgress: vi.fn(async () => ({
          status: 'idle' as const,
          totalPending: 0,
          processed: 0,
          cachedHits: 0,
          apiRequests: 0,
          currentPlace: '',
        })),
        onProgress: vi.fn(() => () => {}),
        onUpdated: vi.fn(() => () => {}),
      },
      folders: {
        getContents: vi.fn(async () => ({
          currentPath: null,
          breadcrumbs: [{ name: 'All Drives', path: '' }],
          subfolders: [],
        })),
      },
      duplicates: {
        startScan: vi.fn(async () => {}),
        pauseScan: vi.fn(async () => {}),
        resumeScan: vi.fn(async () => {}),
        stopScan: vi.fn(async () => {}),
        getProgress: vi.fn(async () => ({
          status: 'idle' as const,
          phase: 'idle' as const,
          totalCandidates: 0,
          processed: 0,
          exactGroupsFound: 0,
          similarGroupsFound: 0,
          currentPath: '',
        })),
        getGroups: vi.fn(async () => ({
          exactGroups: [],
          similarGroups: [],
          totalReclaimableBytes: 0,
        })),
        onProgress: vi.fn(() => () => {}),
        onUpdated: vi.fn(() => () => {}),
      },
      ocr: {
        getModelStatus: vi.fn(async () => ({
          status: 'not_installed' as const,
          downloadedBytes: 0,
          totalBytes: 2907031,
          modelsDir: '',
        })),
        onModelStatus: vi.fn(() => () => {}),
        downloadModels: vi.fn(async () => ({
          status: 'installed' as const,
          downloadedBytes: 2907031,
          totalBytes: 2907031,
          modelsDir: '',
        })),
        cancelModelDownload: vi.fn(async () => {}),
        deleteModels: vi.fn(async () => ({
          status: 'not_installed' as const,
          downloadedBytes: 0,
          totalBytes: 2907031,
          modelsDir: '',
        })),
        startScan: vi.fn(async () => {}),
        pauseScan: vi.fn(async () => {}),
        resumeScan: vi.fn(async () => {}),
        stopScan: vi.fn(async () => {}),
        getProgress: vi.fn(async () => ({
          status: 'idle' as const,
          totalMedia: 0,
          scannedMedia: 0,
          textFound: 0,
          documentsFound: 0,
          greetingsFound: 0,
          currentPath: '',
        })),
        onProgress: vi.fn(() => () => {}),
        scanMedia: vi.fn(async () => null),
        getCounts: vi.fn(async () => ({
          totalWithText: 0,
          categories: {
            document: 0,
            greeting: 0,
            receipt: 0,
            ticket: 0,
            note: 0,
            screenshot: 0,
            other: 0,
          },
          tags: {},
        })),
        onUpdated: vi.fn(() => () => {}),
      },
      app: {
        minimizeToTray: vi.fn(async () => {}),
      },
    };

    window.galleryAPI = mockApi;
    window.localStorage?.removeItem('gallery:sidebar-collapsed');
  });

  it('lists storage devices and switches active drive queries on click', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Local Disk (C:)')).toBeInTheDocument();
      expect(screen.getByText('External HDD (E:)')).toBeInTheDocument();
    });

    expect(window.galleryAPI?.media.query).toHaveBeenCalledWith(
      expect.objectContaining({ driveId: 'all' })
    );

    fireEvent.click(screen.getByText('External HDD (E:)'));

    await waitFor(() => {
      expect(window.galleryAPI?.media.query).toHaveBeenCalledWith(
        expect.objectContaining({ driveId: 'drive-e' })
      );
    });
  });

  it('collapses and expands the sidebar cleanly while preserving drive/nav controls', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByLabelText('Sidebar expanded')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(screen.getByLabelText('Sidebar collapsed')).toBeInTheDocument();
    expect(screen.queryByText('Storage Devices')).not.toBeInTheDocument();

    // Compact icon rail still allows switching drives
    fireEvent.click(screen.getByRole('button', { name: 'External HDD (E:)' }));
    await waitFor(() => {
      expect(window.galleryAPI?.media.query).toHaveBeenCalledWith(
        expect.objectContaining({ driveId: 'drive-e' })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(screen.getByLabelText('Sidebar expanded')).toBeInTheDocument();
    expect(screen.getByText('Storage Devices')).toBeInTheDocument();
  });
});
