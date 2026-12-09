import { Menu, nativeImage, Tray, type BrowserWindow } from 'electron';
import type { FaceScanProgress, OcrScanProgress } from '../src/shared/types.ts';
import { getNodeRequire } from './services/cjsRequire.ts';

const TRAY_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bgGrad" x1="120" y1="80" x2="904" y2="944" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#0ea5e9"/>
      <stop offset="52%" stop-color="#2563eb"/>
      <stop offset="100%" stop-color="#4338ca"/>
    </linearGradient>
    <linearGradient id="lensGrad" x1="390" y1="400" x2="640" y2="650" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="55%" stop-color="#818cf8"/>
      <stop offset="100%" stop-color="#c084fc"/>
    </linearGradient>
  </defs>
  <rect x="64" y="64" width="896" height="896" rx="220" fill="url(#bgGrad)"/>
  <g transform="rotate(9 532 492)">
    <rect x="276" y="218" width="516" height="516" rx="84" fill="#ffffff" fill-opacity="0.24"/>
  </g>
  <rect x="220" y="254" width="544" height="544" rx="92" fill="#09090b" stroke="#ffffff" stroke-opacity="0.92" stroke-width="24"/>
  <circle cx="492" cy="500" r="142" fill="#09090b" stroke="url(#lensGrad)" stroke-width="32"/>
  <circle cx="492" cy="500" r="62" fill="url(#lensGrad)"/>
  <path d="M362 346 L374 374 L402 386 L374 398 L362 426 L350 398 L322 386 L350 374 Z" fill="#ffffff"/>
</svg>`;

async function buildTrayNativeImage(): Promise<Electron.NativeImage> {
  try {
    const sharpFn = getNodeRequire()('sharp') as typeof import('sharp').default;
    const pngBuffer = await sharpFn(Buffer.from(TRAY_ICON_SVG))
      .resize(32, 32)
      .png()
      .toBuffer();
    return nativeImage.createFromBuffer(pngBuffer);
  } catch {
    return nativeImage.createEmpty();
  }
}

export interface TrayCallbacks {
  getMainWindow: () => BrowserWindow | null;
  showMainWindow: () => void;
  pauseFaceScan: () => void;
  resumeFaceScan: () => void;
  stopFaceScan: () => void;
  pauseOcrScan: () => void;
  resumeOcrScan: () => void;
  stopOcrScan: () => void;
  quitApp: () => void;
}

export class GalleryTrayManager {
  private tray: Tray | null = null;
  private latestProgress: FaceScanProgress = {
    status: 'idle',
    totalMedia: 0,
    scannedMedia: 0,
    facesDetected: 0,
    namedMatches: 0,
    unnamedClusters: 0,
    currentPath: '',
  };
  private latestOcrProgress: OcrScanProgress = {
    status: 'idle',
    totalMedia: 0,
    scannedMedia: 0,
    textFound: 0,
    documentsFound: 0,
    greetingsFound: 0,
    currentPath: '',
  };

  constructor(private readonly callbacks: TrayCallbacks) {}

  async init(): Promise<void> {
    if (this.tray) return;
    const icon = await buildTrayNativeImage();
    this.tray = new Tray(icon);
    this.tray.setToolTip('Gallery — Multi-Drive Media');
    this.tray.on('click', () => {
      this.callbacks.showMainWindow();
    });
    this.tray.on('double-click', () => {
      this.callbacks.showMainWindow();
    });
    this.refreshMenu();
  }

  updateFaceProgress(progress: FaceScanProgress): void {
    this.latestProgress = progress;
    if (!this.tray) return;
    this.updateTooltip();
    this.refreshMenu();
  }

  updateOcrProgress(progress: OcrScanProgress): void {
    this.latestOcrProgress = progress;
    if (!this.tray) return;
    this.updateTooltip();
    this.refreshMenu();
  }

  private updateTooltip(): void {
    if (!this.tray) return;
    const f = this.latestProgress;
    const o = this.latestOcrProgress;
    const fActive = f.status === 'scanning' || f.status === 'paused';
    const oActive = o.status === 'scanning' || o.status === 'paused';
    const fPct = f.totalMedia > 0 ? Math.round((f.scannedMedia / f.totalMedia) * 100) : 0;
    const oPct = o.totalMedia > 0 ? Math.round((o.scannedMedia / o.totalMedia) * 100) : 0;

    if (fActive && oActive) {
      this.tray.setToolTip(`Gallery — Faces ${fPct}% & OCR ${oPct}%`);
    } else if (o.status === 'scanning') {
      this.tray.setToolTip(
        `Gallery — Scanning text (OCR) ${oPct}% (${o.scannedMedia}/${o.totalMedia})`
      );
    } else if (o.status === 'paused') {
      this.tray.setToolTip(
        `Gallery — OCR scan paused (${o.scannedMedia}/${o.totalMedia})`
      );
    } else if (f.status === 'scanning') {
      this.tray.setToolTip(
        `Gallery — Scanning faces ${fPct}% (${f.scannedMedia}/${f.totalMedia})`
      );
    } else if (f.status === 'paused') {
      this.tray.setToolTip(
        `Gallery — Face scan paused (${f.scannedMedia}/${f.totalMedia})`
      );
    } else {
      this.tray.setToolTip('Gallery — Multi-Drive Media');
    }
  }

  notifyMinimizedToTray(
    options: boolean | { isFaceScanning?: boolean; isOcrScanning?: boolean } = false
  ): void {
    if (!this.tray) return;
    const isFaceScanning =
      typeof options === 'boolean' ? options : Boolean(options.isFaceScanning);
    const isOcrScanning =
      typeof options === 'boolean' ? false : Boolean(options.isOcrScanning);

    let content = 'Click the system tray icon anytime to reopen Gallery.';
    if (isFaceScanning && isOcrScanning) {
      content =
        'Facial recognition and OCR background scans continue in the system tray. Click the tray icon to reopen or pause/stop.';
    } else if (isOcrScanning) {
      content =
        'OCR text & document scan continues in the system tray. Click the tray icon to reopen or pause/stop.';
    } else if (isFaceScanning) {
      content =
        'Facial recognition scan continues in the system tray. Click the tray icon to reopen or pause/stop.';
    }

    if (process.platform === 'win32') {
      this.tray.displayBalloon({
        title: 'Gallery is running in the background',
        content,
      });
    }
  }

  private refreshMenu(): void {
    if (!this.tray) return;
    const p = this.latestProgress;
    const isFaceScanning = p.status === 'scanning';
    const isFacePaused = p.status === 'paused';
    const isFaceActive = isFaceScanning || isFacePaused;
    const facePct =
      p.totalMedia > 0 ? Math.round((p.scannedMedia / p.totalMedia) * 100) : 0;

    const o = this.latestOcrProgress;
    const isOcrScanning = o.status === 'scanning';
    const isOcrPaused = o.status === 'paused';
    const isOcrActive = isOcrScanning || isOcrPaused;
    const ocrPct =
      o.totalMedia > 0 ? Math.round((o.scannedMedia / o.totalMedia) * 100) : 0;

    const faceStatusLabel = isFaceScanning
      ? `Scanning faces: ${facePct}% (${p.scannedMedia}/${p.totalMedia}) • ${p.facesDetected} faces`
      : isFacePaused
        ? `Face scan paused (${p.scannedMedia}/${p.totalMedia})`
        : 'Face Scan: Idle';

    const ocrStatusLabel = isOcrScanning
      ? `OCR scanning: ${ocrPct}% (${o.scannedMedia}/${o.totalMedia}) • ${o.documentsFound} docs, ${o.greetingsFound} greetings`
      : isOcrPaused
        ? `OCR scan paused (${o.scannedMedia}/${o.totalMedia})`
        : 'OCR Scan: Idle';

    const template: Electron.MenuItemConstructorOptions[] = [
      { label: faceStatusLabel, enabled: false },
      { label: ocrStatusLabel, enabled: false },
      { type: 'separator' },
      {
        label: 'Open Gallery',
        click: () => this.callbacks.showMainWindow(),
      },
    ];

    if (isFaceActive) {
      template.push(
        isFacePaused
          ? {
              label: 'Resume Face Scan',
              click: () => this.callbacks.resumeFaceScan(),
            }
          : {
              label: 'Pause Face Scan',
              click: () => this.callbacks.pauseFaceScan(),
            },
        {
          label: 'Stop Face Scan',
          click: () => this.callbacks.stopFaceScan(),
        }
      );
    }

    if (isOcrActive) {
      template.push(
        isOcrPaused
          ? {
              label: 'Resume OCR Scan',
              click: () => this.callbacks.resumeOcrScan(),
            }
          : {
              label: 'Pause OCR Scan',
              click: () => this.callbacks.pauseOcrScan(),
            },
        {
          label: 'Stop OCR Scan',
          click: () => this.callbacks.stopOcrScan(),
        }
      );
    }

    template.push(
      { type: 'separator' },
      {
        label: 'Quit Gallery',
        click: () => this.callbacks.quitApp(),
      }
    );

    this.tray.setContextMenu(Menu.buildFromTemplate(template));
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
