// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LanShareModal } from '../src/components/LanShareModal.tsx';
import { NetworkShareView } from '../src/components/NetworkShareView.tsx';
import type {
  LanPeerDevice,
  LanReceiveProgress,
  LanShareSessionInfo,
} from '../src/shared/types.ts';

const baseSession: LanShareSessionInfo = {
  active: true,
  sessionId: 'sess-1',
  title: '3 Selected Items',
  code: '482917',
  url: 'http://192.168.1.42:54321',
  joinUrl: 'http://192.168.1.42:54321/join?c=482917',
  qrDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  availableHosts: ['192.168.1.42'],
  selectedHost: '192.168.1.42',
  port: 54321,
  scope: 'selection',
  itemCount: 3,
  allowUpload: true,
  uploadDir: 'C:\\Pictures\\Gallery Received\\Web Uploads',
  receivedUploadsCount: 0,
  connectedClients: [],
  startedAt: Date.now(),
};

const peers: LanPeerDevice[] = [
  {
    instanceId: 'peer-1',
    deviceName: 'LivingRoom-PC',
    host: '192.168.1.88',
    sharePort: 54000,
    activeShareCount: 5,
    platform: 'win32',
    lastSeenAt: Date.now(),
  },
];

const idleReceive: LanReceiveProgress = {
  status: 'idle',
  totalFiles: 0,
  completedFiles: 0,
  totalBytes: 0,
  downloadedBytes: 0,
  currentFile: '',
  destDir: 'C:\\Pictures\\Gallery Received',
};

describe('LAN Share UI (LanShareModal & NetworkShareView)', () => {
  afterEach(() => {
    cleanup();
  });

  it('displays QR code, 6-digit code, upload folder picker, and sends invite to discovered LAN device', async () => {
    const onSendOfferToPeer = vi.fn(async () => {});
    const onPickUploadFolder = vi.fn(async () => {});

    render(
      <LanShareModal
        open={true}
        session={baseSession}
        peers={peers}
        onClose={vi.fn()}
        onRegenerateCode={vi.fn(async () => {})}
        onSelectHost={vi.fn(async () => {})}
        onUpdateUploadConfig={vi.fn(async () => {})}
        onPickUploadFolder={onPickUploadFolder}
        onSendOfferToPeer={onSendOfferToPeer}
        onStopShare={vi.fn(async () => {})}
      />
    );

    expect(
      screen.getByAltText(/QR code to open shared Gallery on local network/i)
    ).toBeInTheDocument();
    expect(screen.getByText('482 917')).toBeInTheDocument();
    expect(screen.getByText('LivingRoom-PC')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Change Folder/i }));
    await waitFor(() => {
      expect(onPickUploadFolder).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: /Send to Device/i }));
    await waitFor(() => {
      expect(onSendOfferToPeer).toHaveBeenCalledWith('peer-1');
    });
  });

  it('requires confirmation before sharing Full Library and supports destination folder change + code connect in Receive tab', async () => {
    const onStartShare = vi.fn(async () => {});
    const onChangeReceiveFolder = vi.fn(async () => {});
    const onJoinByCode = vi.fn(async () => {});

    render(
      <NetworkShareView
        activeDriveId="all"
        selectedFolder={null}
        people={[]}
        session={{ ...baseSession, active: false }}
        peers={peers}
        incomingOffers={[]}
        receiveProgress={idleReceive}
        receiveDestDir="C:\\Pictures\\Gallery Received"
        onStartShare={onStartShare}
        onStopShare={vi.fn(async () => {})}
        onRegenerateCode={vi.fn(async () => {})}
        onSelectHost={vi.fn(async () => {})}
        onUpdateUploadConfig={vi.fn(async () => {})}
        onPickUploadFolder={vi.fn(async () => {})}
        onSendOfferToPeer={vi.fn(async () => {})}
        onRespondToOffer={vi.fn(async () => {})}
        onJoinByCode={onJoinByCode}
        onChangeReceiveFolder={onChangeReceiveFolder}
      />
    );

    // Attempting Full Library start without confirming shows warning & does not start
    fireEvent.click(screen.getByRole('button', { name: /Start Local Share/i }));
    expect(onStartShare).not.toHaveBeenCalled();
    expect(screen.getByText(/Please confirm exposing the full library/i)).toBeInTheDocument();

    // Confirm and start
    fireEvent.click(
      screen.getByLabelText(/Confirm sharing the entire library/i)
    );
    fireEvent.click(screen.getByRole('button', { name: /Start Local Share/i }));
    await waitFor(() => {
      expect(onStartShare).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'library', allowUpload: true })
      );
    });

    // Switch to Receive tab
    fireEvent.click(screen.getByRole('button', { name: /Receive \/ Connect/i }));
    fireEvent.click(screen.getByRole('button', { name: /Change Destination Folder/i }));
    await waitFor(() => {
      expect(onChangeReceiveFolder).toHaveBeenCalledTimes(1);
    });

    // Clicking Select Device fills host input cleanly and Connect submits code
    fireEvent.click(screen.getByRole('button', { name: /Select Device/i }));
    fireEvent.change(screen.getByPlaceholderText('482917'), {
      target: { value: '482917' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Connect & Download/i }));
    await waitFor(() => {
      expect(onJoinByCode).toHaveBeenCalledWith('http://192.168.1.88:54000', '482917');
    });
  });
});
