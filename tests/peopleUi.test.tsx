// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PeopleView } from '../src/components/PeopleView.tsx';
import type { FaceScanProgress, PersonProfile } from '../src/shared/types.ts';

describe('PeopleView UI', () => {
  const samplePeople: PersonProfile[] = [
    {
      id: 1,
      name: 'Alice',
      isNamed: true,
      faceCount: 12,
      createdAt: 1000,
      updatedAt: 2000,
    },
    {
      id: 2,
      name: 'Person 1',
      isNamed: false,
      faceCount: 4,
      createdAt: 1000,
      updatedAt: 2000,
    },
  ];

  const runningProgress: FaceScanProgress = {
    status: 'scanning',
    totalMedia: 100,
    scannedMedia: 40,
    facesDetected: 16,
    namedMatches: 12,
    unnamedClusters: 1,
    currentPath: 'D:\\Photos\\trip.jpg',
  };

  it('renders pause/stop controls during scan and allows saving a face profile live mid-scan', async () => {
    const onPauseScan = vi.fn();
    const onStopScan = vi.fn();
    const onSaveProfile = vi.fn(async () => {});
    const onOpenPerson = vi.fn();

    render(
      <PeopleView
        people={samplePeople}
        scanProgress={runningProgress}
        activeDriveId="all"
        onStartScan={vi.fn()}
        onPauseScan={onPauseScan}
        onResumeScan={vi.fn()}
        onStopScan={onStopScan}
        onOpenPerson={onOpenPerson}
        onSaveProfile={onSaveProfile}
        onRenamePerson={vi.fn(async () => {})}
        onMergePeople={vi.fn(async () => {})}
      />
    );

    expect(screen.getByText('Alice')).toBeInTheDocument();
    expect(screen.getByText('Person 1')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Pause Scan'));
    expect(onPauseScan).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Stop'));
    expect(onStopScan).toHaveBeenCalledTimes(1);

    // Save unnamed cluster mid-scan
    fireEvent.click(screen.getByText('Save Profile'));
    const input = screen.getByPlaceholderText('Enter name...');
    fireEvent.change(input, { target: { value: 'Bob' } });
    fireEvent.click(screen.getByLabelText('Confirm save profile'));

    await waitFor(() => {
      expect(onSaveProfile).toHaveBeenCalledWith({
        name: 'Bob',
        sourcePersonId: 2,
      });
    });

    fireEvent.click(screen.getByText('Alice'));
    expect(onOpenPerson).toHaveBeenCalledWith(1);
    expect(screen.getByText('Run in Tray')).toBeInTheDocument();
    expect(screen.getByText('Saved Profiles Only')).toBeInTheDocument();
    expect(screen.getByText('Fast Thumb Scan')).toBeInTheDocument();
  });

  it('prompts user to download models on demand when not installed', () => {
    const onDownloadModels = vi.fn();
    render(
      <PeopleView
        people={[]}
        scanProgress={{
          status: 'idle',
          totalMedia: 0,
          scannedMedia: 0,
          facesDetected: 0,
          namedMatches: 0,
          unnamedClusters: 0,
          currentPath: '',
        }}
        modelStatus={{
          status: 'not_installed',
          downloadedBytes: 0,
          totalBytes: 16140916,
          modelsDir: 'C:\\models',
        }}
        onDownloadModels={onDownloadModels}
        activeDriveId="all"
        onStartScan={vi.fn()}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onOpenPerson={vi.fn()}
        onSaveProfile={vi.fn(async () => {})}
        onRenamePerson={vi.fn(async () => {})}
        onMergePeople={vi.fn(async () => {})}
      />
    );

    const downloadBtn = screen.getByText(/Download Face Models/i);
    expect(downloadBtn).toBeInTheDocument();
    fireEvent.click(downloadBtn);
    expect(onDownloadModels).toHaveBeenCalledTimes(1);
  });

  it('opens Face Settings, applies settings & re-group, filters below min faces, and batch groups clusters', async () => {
    const onRegroupFaces = vi.fn(async () => ({
      namedMatches: 2,
      unnamedClusters: 1,
      hiddenBelowMin: 1,
    }));
    const onMergePeople = vi.fn(async () => {});
    const onSaveProfile = vi.fn(async () => {});

    const clusters: PersonProfile[] = [
      { id: 1, name: 'Alice', isNamed: true, faceCount: 5, createdAt: 1, updatedAt: 1 },
      { id: 2, name: 'Person 1', isNamed: false, faceCount: 4, createdAt: 1, updatedAt: 1 },
      { id: 3, name: 'Person 2', isNamed: false, faceCount: 3, createdAt: 1, updatedAt: 1 },
      { id: 4, name: 'Person 3', isNamed: false, faceCount: 1, createdAt: 1, updatedAt: 1 },
    ];

    render(
      <PeopleView
        people={clusters}
        scanProgress={{
          status: 'idle',
          totalMedia: 0,
          scannedMedia: 0,
          facesDetected: 0,
          namedMatches: 0,
          unnamedClusters: 3,
          currentPath: '',
        }}
        faceSettings={{
          minDetectionScore: 0.5,
          maxRecognitionDistance: 0.58,
          minRecognizedFaces: 2,
        }}
        onSaveFaceSettings={vi.fn(async () => {})}
        onRegroupFaces={onRegroupFaces}
        activeDriveId="all"
        onStartScan={vi.fn()}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onOpenPerson={vi.fn()}
        onSaveProfile={onSaveProfile}
        onRenamePerson={vi.fn(async () => {})}
        onMergePeople={onMergePeople}
      />
    );

    expect(screen.getByText('Person 1')).toBeInTheDocument();
    expect(screen.queryByText('Person 3')).toBeNull();
    expect(screen.getByRole('button', { name: /Show smaller groups \(1\)/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Face Settings/i }));
    expect(screen.getByRole('dialog', { name: /Facial Recognition Tuning/i })).toBeInTheDocument();
    const minScoreSlider = screen.getByLabelText('Minimum Detection Score');
    fireEvent.change(minScoreSlider, { target: { value: '0.65' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply & Re-group Faces/i }));

    await waitFor(() => {
      expect(onRegroupFaces).toHaveBeenCalledWith({
        minDetectionScore: 0.65,
        maxRecognitionDistance: 0.58,
        minRecognizedFaces: 2,
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Close facial recognition settings/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Select & Group/i }));
    fireEvent.click(screen.getByLabelText('Select cluster Person 1'));
    fireEvent.click(screen.getByLabelText('Select cluster Person 2'));
    fireEvent.change(screen.getByPlaceholderText('Optional profile name...'), {
      target: { value: 'Friends' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Group Selected/i }));

    await waitFor(() => {
      expect(onMergePeople).toHaveBeenCalledWith(3, 2);
      expect(onSaveProfile).toHaveBeenCalledWith({
        name: 'Friends',
        sourcePersonId: 2,
      });
    });
  });

  it('supports Face Settings presets/steppers and multi-person Group Photo filtering (Person 1 AND Person 2)', async () => {
    const onOpenPeopleGroup = vi.fn();
    const onSaveFaceSettings = vi.fn(async () => {});

    const samplePeople: PersonProfile[] = [
      { id: 1, name: 'Alice', isNamed: true, faceCount: 5, createdAt: 1, updatedAt: 1 },
      { id: 2, name: 'Bob', isNamed: true, faceCount: 3, createdAt: 1, updatedAt: 1 },
      { id: 3, name: 'Person 1', isNamed: false, faceCount: 4, createdAt: 1, updatedAt: 1 },
    ];

    render(
      <PeopleView
        people={samplePeople}
        scanProgress={{
          status: 'idle',
          totalMedia: 0,
          scannedMedia: 0,
          facesDetected: 0,
          namedMatches: 0,
          unnamedClusters: 1,
          currentPath: '',
        }}
        onSaveFaceSettings={onSaveFaceSettings}
        activeDriveId="all"
        onStartScan={vi.fn()}
        onPauseScan={vi.fn()}
        onResumeScan={vi.fn()}
        onStopScan={vi.fn()}
        onOpenPerson={vi.fn()}
        onOpenPeopleGroup={onOpenPeopleGroup}
        onSaveProfile={vi.fn(async () => {})}
        onRenamePerson={vi.fn(async () => {})}
        onMergePeople={vi.fn(async () => {})}
      />
    );

    // Settings quick preset inside modal popup + close
    fireEvent.click(screen.getByRole('button', { name: /Face Settings/i }));
    expect(screen.getByRole('dialog', { name: /Facial Recognition Tuning/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Strict \(High Precision\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Settings/i }));
    await waitFor(() => {
      expect(onSaveFaceSettings).toHaveBeenCalledWith({
        minDetectionScore: 0.7,
        maxRecognitionDistance: 0.48,
        minRecognizedFaces: 3,
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Multi-person "Find Group Photos" filter (Alice AND Bob together)
    fireEvent.click(screen.getByRole('button', { name: /Find Group Photos/i }));
    fireEvent.click(screen.getByLabelText('Include Alice in group filter'));
    fireEvent.click(screen.getByLabelText('Include Bob in group filter'));

    fireEvent.click(screen.getByRole('button', { name: /Show Photos \(2 together\)/i }));
    expect(onOpenPeopleGroup).toHaveBeenCalledWith([1, 2], 'all');
  });
});
