// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExifPanel } from '../src/components/ExifPanel.tsx';
import { OcrView } from '../src/components/OcrView.tsx';
import type {
  MediaItem,
  OcrCategoryCounts,
  OcrModelStatus,
  OcrScanProgress,
} from '../src/shared/types.ts';

const baseCounts: OcrCategoryCounts = {
  totalWithText: 1,
  categories: {
    document: 0,
    greeting: 1,
    receipt: 0,
    ticket: 0,
    note: 0,
    screenshot: 0,
    other: 0,
  },
  tags: { festival: 1 },
};

const baseProgress: OcrScanProgress = {
  status: 'idle',
  totalMedia: 0,
  scannedMedia: 0,
  textFound: 0,
  documentsFound: 0,
  greetingsFound: 0,
  currentPath: '',
};

const sampleItems: MediaItem[] = [
  {
    id: 101,
    driveId: 'd1',
    filePath: 'C:\\Docs\\aadhaar.jpg',
    folderPath: 'C:\\Docs',
    fileName: 'aadhaar.jpg',
    ext: '.jpg',
    mediaType: 'image',
    sizeBytes: 2048,
    takenAt: 1700000000000,
    modifiedAt: 1700000000000,
    isFavorite: false,
    ocrText: 'Mera Aadhaar 4567 8912 3456',
    ocrCategory: 'document',
    ocrTags: ['aadhaar'],
    ocrScannedAt: 1700000000000,
  },
  {
    id: 102,
    driveId: 'd1',
    filePath: 'C:\\WhatsApp\\diwali.jpg',
    folderPath: 'C:\\WhatsApp',
    fileName: 'diwali.jpg',
    ext: '.jpg',
    mediaType: 'image',
    sizeBytes: 1024,
    takenAt: 1700000000000,
    modifiedAt: 1700000000000,
    isFavorite: false,
    ocrText: 'Happy Diwali Greetings',
    ocrCategory: 'greeting',
    ocrTags: ['festival'],
    ocrScannedAt: 1700000000000,
  },
];

describe('OcrView UI', () => {
  afterEach(() => {
    cleanup();
    delete (window as unknown as { galleryAPI?: unknown }).galleryAPI;
  });

  it('displays greetings-only OCR classification without Govt. document tabs, Copy Text, or text dumps', async () => {
    const queryMock = vi.fn(async () => ({ items: [sampleItems[1]], totalCount: 1 }));
    (window as unknown as { galleryAPI: unknown }).galleryAPI = {
      media: { query: queryMock },
    };

    const onDownloadModels = vi.fn();
    const onMinimizeToTray = vi.fn();
    const onStartScan = vi.fn();

    const notInstalled: OcrModelStatus = {
      status: 'not_installed',
      downloadedBytes: 0,
      totalBytes: 2907031,
      modelsDir: 'C:\\Users\\test\\models\\ocr',
    };

    const { rerender } = render(
      <OcrView
        activeDriveId="all"
        modelStatus={notInstalled}
        scanProgress={baseProgress}
        counts={baseCounts}
        refreshToken={0}
        onDownloadModels={onDownloadModels}
        onCancelModelDownload={vi.fn()}
        onDeleteModels={vi.fn()}
        onStartScan={onStartScan}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onMinimizeToTray={onMinimizeToTray}
        onOpenMedia={vi.fn()}
        onRevealInFolder={vi.fn()}
        onMoveToTrash={vi.fn(async () => {})}
      />
    );

    // Download CTA shown before models installed
    const downloadBtn = await screen.findByRole('button', {
      name: /Download OCR Models/i,
    });
    fireEvent.click(downloadBtn);
    expect(onDownloadModels).toHaveBeenCalledTimes(1);

    // Renders simple greetings classification & sub-tags without Govt. Documents, Copy Text, or raw text previews
    await waitFor(() => {
      expect(screen.getByText('diwali.jpg')).toBeInTheDocument();
    });
    expect(screen.getByText('Greetings Media')).toBeInTheDocument();
    expect(screen.getByText('Festivals (1)')).toBeInTheDocument();
    expect(screen.queryByText('Govt. Documents')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copy Text/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Happy Diwali Greetings/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Receipts & Bills/i })).not.toBeInTheDocument();

    // Run in Tray button triggers minimize callback
    fireEvent.click(screen.getByRole('button', { name: /Run in Tray/i }));
    expect(onMinimizeToTray).toHaveBeenCalledTimes(1);

    // Once installed, Scan Unscanned starts OCR
    rerender(
      <OcrView
        activeDriveId="all"
        modelStatus={{ ...notInstalled, status: 'installed', downloadedBytes: 2907031 }}
        scanProgress={baseProgress}
        counts={baseCounts}
        refreshToken={0}
        onDownloadModels={onDownloadModels}
        onCancelModelDownload={vi.fn()}
        onDeleteModels={vi.fn()}
        onStartScan={onStartScan}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onMinimizeToTray={onMinimizeToTray}
        onOpenMedia={vi.fn()}
        onRevealInFolder={vi.fn()}
        onMoveToTrash={vi.fn(async () => {})}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Scan Unscanned/i }));
    expect(onStartScan).toHaveBeenCalledWith({
      driveId: 'all',
      languages: 'eng+hin',
      rescanAll: false,
      accuracyPreset: 'balanced',
      concurrency: 4,
      maxEdgePx: 1150,
      preferCachedThumbnails: false,
      minConfidence: 52,
      enhanceContrast: false,
      psmMode: '3',
    });

    // Open Speed & Accuracy tuning modal popup, switch to Fast Speed preset, close, and verify scan payload
    fireEvent.click(screen.getByRole('button', { name: /Speed & Accuracy/i }));
    expect(
      screen.getByRole('dialog', { name: /OCR Speed Boost and Accuracy Tuning/i })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Fast Speed$/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Done$/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Scan Unscanned/i }));

    expect(onStartScan).toHaveBeenLastCalledWith({
      driveId: 'all',
      languages: 'eng+hin',
      rescanAll: false,
      accuracyPreset: 'fast',
      concurrency: 6,
      maxEdgePx: 880,
      preferCachedThumbnails: true,
      minConfidence: 58,
      enhanceContrast: false,
      psmMode: '6',
    });
  });

  it('renders simple Greetings OCR badges in ExifPanel with rescan button and no Copy Text', async () => {
    const onScanOcr = vi.fn(async () => {});

    render(
      <ExifPanel
        item={sampleItems[1]}
        onScanOcr={onScanOcr}
      />
    );

    expect(screen.getByText(/Greetings \(OCR\)/i)).toBeInTheDocument();
    expect(screen.getByText('Greetings Media')).toBeInTheDocument();
    expect(screen.getByText('Festivals')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Copy Text/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/Happy Diwali Greetings/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Rescan/i }));
    expect(onScanOcr).toHaveBeenCalledWith(102);
  });
});
