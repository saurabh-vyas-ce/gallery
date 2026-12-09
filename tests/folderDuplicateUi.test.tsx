// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DuplicatesView } from '../src/components/DuplicatesView.tsx';
import { FoldersView } from '../src/components/FoldersView.tsx';
import type {
  DuplicateScanProgress,
  DuplicateScanResult,
  FolderContentsResult,
  MediaItem,
} from '../src/shared/types.ts';

describe('FoldersView & DuplicatesView UI', () => {
  it('renders breadcrumbs and subfolder cards and navigates on click', () => {
    const onNavigateFolder = vi.fn();
    const contents: FolderContentsResult = {
      currentPath: 'C:\\Pictures',
      breadcrumbs: [
        { name: 'All Drives', path: '' },
        { name: 'Local Disk (C:)', path: 'C:\\' },
        { name: 'Pictures', path: 'C:\\Pictures' },
      ],
      subfolders: [
        {
          path: 'C:\\Pictures\\2025',
          name: '2025',
          driveId: 'drive-c',
          directCount: 2,
          totalCount: 14,
          totalBytes: 2_500_000,
          coverMediaIds: [1, 2],
        },
      ],
    };

    render(
      <FoldersView
        activeDrive={null}
        activeDriveId="all"
        contents={contents}
        includeSubfolders={false}
        onToggleIncludeSubfolders={vi.fn()}
        onNavigateFolder={onNavigateFolder}
        items={[]}
        loading={false}
        hasMore={false}
        loadingMore={false}
        onLoadMore={vi.fn()}
        tileSize={180}
        groupByTimeline={true}
        selectedIds={new Set()}
        onStartScan={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleSelect={vi.fn()}
        onClearSelection={vi.fn()}
        onTrashSelected={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    );

    expect(screen.getByText('2025')).toBeTruthy();
    expect(screen.getByText('14 items')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /2025/i }));
    expect(onNavigateFolder).toHaveBeenCalledWith('C:\\Pictures\\2025');

    fireEvent.click(screen.getByRole('button', { name: 'Up one folder' }));
    expect(onNavigateFolder).toHaveBeenCalledWith('C:\\');
  });

  it('collapses long subfolder strips cleanly into a single row and expands on demand', () => {
    const folders = Array.from({ length: 8 }, (_, idx) => ({
      path: `C:\\Folder\\Sub${idx + 1}`,
      name: `Sub${idx + 1}`,
      driveId: 'drive-c',
      directCount: 2,
      totalCount: 2,
      totalBytes: 1000,
      coverMediaIds: [idx + 1],
    }));
    const item: MediaItem = {
      id: 99,
      driveId: 'drive-c',
      filePath: 'C:\\Folder\\photo.jpg',
      folderPath: 'C:\\Folder',
      fileName: 'photo.jpg',
      ext: '.jpg',
      mediaType: 'image',
      sizeBytes: 1024,
      takenAt: Date.now(),
      modifiedAt: Date.now(),
      isFavorite: false,
    };

    render(
      <FoldersView
        activeDrive={null}
        activeDriveId="drive-c"
        contents={{
          currentPath: 'C:\\Folder',
          breadcrumbs: [{ name: 'Folder', path: 'C:\\Folder' }],
          subfolders: folders,
        }}
        includeSubfolders={false}
        onToggleIncludeSubfolders={vi.fn()}
        onNavigateFolder={vi.fn()}
        items={[item]}
        loading={false}
        hasMore={false}
        loadingMore={false}
        onLoadMore={vi.fn()}
        tileSize={180}
        groupByTimeline={true}
        selectedIds={new Set()}
        onStartScan={vi.fn()}
        onOpenItem={vi.fn()}
        onToggleSelect={vi.fn()}
        onClearSelection={vi.fn()}
        onTrashSelected={vi.fn()}
        onToggleFavorite={vi.fn()}
      />
    );

    expect(screen.getByText('Sub1')).toBeTruthy();
    expect(screen.queryByText('Sub7')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Show all 8 folders/i }));
    expect(screen.getByText('Sub7')).toBeTruthy();
    expect(screen.getByText('Sub8')).toBeTruthy();
  });

  it('auto-selects keeping best copy and safely moves duplicate selection to Trash', async () => {
    const onMoveToTrash = vi.fn(async () => {});
    const now = Date.now();
    const highRes: MediaItem = {
      id: 1,
      driveId: 'drive-c',
      filePath: 'C:\\Pictures\\orig.jpg',
      folderPath: 'C:\\Pictures',
      fileName: 'orig.jpg',
      ext: '.jpg',
      mediaType: 'image',
      sizeBytes: 5_000_000,
      width: 4000,
      height: 3000,
      takenAt: now - 5000,
      modifiedAt: now - 5000,
      isFavorite: false,
    };
    const compressedCopy: MediaItem = {
      id: 2,
      driveId: 'drive-c',
      filePath: 'C:\\Downloads\\orig_wa.jpg',
      folderPath: 'C:\\Downloads',
      fileName: 'orig_wa.jpg',
      ext: '.jpg',
      mediaType: 'image',
      sizeBytes: 300_000,
      width: 1200,
      height: 900,
      takenAt: now,
      modifiedAt: now,
      isFavorite: false,
    };

    const result: DuplicateScanResult = {
      exactGroups: [],
      similarGroups: [
        {
          id: 'similar-1-2',
          kind: 'similar',
          similarityPct: 95,
          reclaimableBytes: 300_000,
          items: [highRes, compressedCopy],
        },
      ],
      totalReclaimableBytes: 300_000,
    };

    const idleProgress: DuplicateScanProgress = {
      status: 'completed',
      phase: 'done',
      totalCandidates: 2,
      processed: 2,
      exactGroupsFound: 0,
      similarGroupsFound: 1,
      currentPath: '',
    };

    render(
      <DuplicatesView
        activeDriveId="all"
        progress={idleProgress}
        result={result}
        similarityThreshold={6}
        onSimilarityThresholdChange={vi.fn()}
        onStartScan={vi.fn()}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onOpenMedia={vi.fn()}
        onRevealInFolder={vi.fn()}
        onMoveToTrash={onMoveToTrash}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Auto-Select \(Keep Best\)/i }));

    // Only the compressed copy (id: 2) should be selected for Trash; orig (id: 1) kept safe
    const trashActionBtn = screen.getByRole('button', { name: /Move 1 to Trash/i });
    fireEvent.click(trashActionBtn);

    fireEvent.click(screen.getByRole('button', { name: 'Move to Trash' }));

    await waitFor(() => {
      expect(onMoveToTrash).toHaveBeenCalledWith([2]);
    });
  });

  it('paginates large duplicate group lists and caps initial cards inside oversized groups', () => {
    const now = Date.now();
    const makeItem = (id: number, name: string): MediaItem => ({
      id,
      driveId: 'drive-c',
      filePath: `C:\\Dup\\${name}`,
      folderPath: 'C:\\Dup',
      fileName: name,
      ext: '.jpg',
      mediaType: 'image',
      sizeBytes: 100_000,
      width: 1000,
      height: 1000,
      takenAt: now + id,
      modifiedAt: now + id,
      isFavorite: false,
    });

    const hugeItems = Array.from({ length: 16 }, (_, idx) =>
      makeItem(idx + 1, `burst_${idx + 1}.jpg`)
    );
    const groups = [
      {
        id: 'exact-huge',
        kind: 'exact' as const,
        similarityPct: 100,
        reclaimableBytes: 1_500_000,
        items: hugeItems,
      },
      ...Array.from({ length: 24 }, (_, idx) => ({
        id: `exact-g-${idx + 2}`,
        kind: 'exact' as const,
        similarityPct: 100,
        reclaimableBytes: 100_000,
        items: [
          makeItem(1000 + idx * 2, `grp_${idx + 2}_a.jpg`),
          makeItem(1001 + idx * 2, `grp_${idx + 2}_b.jpg`),
        ],
      })),
    ];

    render(
      <DuplicatesView
        activeDriveId="all"
        progress={{
          status: 'stopped',
          phase: 'done',
          totalCandidates: 100,
          processed: 60,
          exactGroupsFound: 25,
          similarGroupsFound: 0,
          currentPath: '',
        }}
        result={{
          exactGroups: groups,
          similarGroups: [],
          totalReclaimableBytes: 3_900_000,
        }}
        similarityThreshold={6}
        onSimilarityThresholdChange={vi.fn()}
        onStartScan={vi.fn()}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onOpenMedia={vi.fn()}
        onRevealInFolder={vi.fn()}
        onMoveToTrash={vi.fn(async () => {})}
      />
    );

    // Oversized group caps initial DOM cards at 12 and offers expand toggle
    expect(screen.getByText('burst_1.jpg')).toBeTruthy();
    expect(screen.queryByText('burst_16.jpg')).toBeNull();
    fireEvent.click(screen.getByText(/Show all 16 files/i));
    expect(screen.getByText('burst_16.jpg')).toBeTruthy();

    // Only first 20 groups rendered initially; remaining 5 loaded on click
    expect(screen.queryByText('grp_25_a.jpg')).toBeNull();
    fireEvent.click(screen.getByText(/Show next 5 groups \(5 remaining\)/i));
    expect(screen.getByText('grp_25_a.jpg')).toBeTruthy();
  });
});
