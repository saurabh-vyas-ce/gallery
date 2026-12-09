<p align="center">
  <img src="build/icon.png" alt="Gallery App Icon" width="96" height="96" />
</p>

<h1 align="center">Gallery</h1>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://saurabh-vyas-ce.github.io/gallery/"><img src="https://img.shields.io/badge/Website-GitHub%20Pages-0284c7.svg" alt="Website" /></a>
  <a href="https://github.com/saurabh-vyas-ce/gallery/actions/workflows/ci.yml"><img src="https://github.com/saurabh-vyas-ce/gallery/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.electronjs.org/"><img src="https://img.shields.io/badge/Electron-35-47848F.svg" alt="Electron" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.8-3178C6.svg" alt="TypeScript" /></a>
</p>

A fast, privacy-first, cross-platform desktop photo & video explorer built with **Electron**, **React 19**, **TypeScript**, **Tailwind CSS**, and **SQLite**. Browse internal drives, hot-plugged USB storage, and custom folders with local AI indexing, duplicate cleanup, interactive maps, and zero-cloud LAN sharing.

Website & Downloads: **https://saurabh-vyas-ce.github.io/gallery/**

---

## Key Features

- **Multi-Drive & Hot-Plug Storage Management**
  - Switch effortlessly between **All Drives**, internal partitions, external USB drives (with live plug/unplug detection), and custom folders.
  - Hierarchical **Folders** explorer with recursive file counts, byte totals, breadcrumbs, and 2×2 folder cover mosaics.
- **Fast Virtualized Timeline & Lightbox**
  - Concurrent media scanning (`MediaScanner`), EXIF metadata parsing (`exifr`), fast JPEG thumbnail caching (`sharp`), and video frame extraction.
  - Smooth timeline/grid rendering powered by `@tanstack/react-virtual` and full-screen **Lightbox** with EXIF & location inspector.
- **Offline Facial Recognition & Multi-Person Filtering**
  - On-demand downloadable ONNX models (`SCRFD-500M` + `MobileFaceNet ArcFace`) running via `onnxruntime-node` in Node `worker_threads`.
  - Tunable detection confidence, cosine distance, and minimum cluster size presets; save, rename, merge, separate, and filter photos containing multiple people (`AND` / `OR` matching).
- **Duplicate Utility (Exact + Perceptual)**
  - Fast two-stage **Exact Copy** detection (byte size + 64 KB head/tail digest + concurrent SHA-256) and **Visually Similar** detection (concurrent 64-bit `dHash` preferring cached thumbnails).
  - Paginated group viewer with smart **Keep Best / Keep Oldest / Keep Newest** selection and safe OS Recycle Bin / Trash cleanup.
- **Offline Reverse Geocoding & Interactive Map**
  - Instant offline city/country matching via spatial `all-the-cities` lookup + `world-atlas` boundaries (with composite India boundary accuracy via `@india-boundary-corrector/leaflet-layer`), `supercluster` photo markers, and optional rate-limited OpenStreetMap Nominatim enrichment cached in SQLite.
- **Greetings Classification (OCR)**
  - Background `tesseract.js` worker (`eng` + `hin`) targeting Greetings media (`Birthday`, `Festivals`, `Daily Wishes`) with speed/accuracy presets and system tray background execution.
- **Two-Way Local Network (LAN) Sharing**
  - Share selections, folders, person albums, or the library over local Wi-Fi without cloud uploads.
  - Connect via **QR Code**, **6-digit pairing PIN** (`HttpOnly` HMAC cookies + IP rate limiting), or automatic **UDP LAN Peer Discovery** across Gallery desktop instances.
  - Includes HTTP `206` Range video streaming, streaming `.zip` archives, phone-to-PC uploads, and configurable receive destination folders.

---

## Architecture Overview

```text
Gallery/
├── electron/
│   ├── main.ts                 # Electron lifecycle, window management, IPC handlers
│   ├── preload.ts              # Context-isolated window.galleryAPI bridge
│   ├── protocol.ts             # media://, thumb://, face-crop://, map-tile:// handlers
│   ├── tray.ts                 # System tray background scan controls
│   └── services/               # SQLite adapters, media/face/OCR/duplicate scanners, LAN share, geo
├── src/
│   ├── App.tsx                 # Root application shell & navigation state
│   ├── components/             # Sidebar, MediaGrid, FoldersView, PeopleView, MapPlacesView,
│   │                           # DuplicatesView, OcrView, LanShareModal, NetworkShareView, Lightbox
│   └── shared/                 # Shared TypeScript interfaces & OCR helpers
└── tests/                      # Vitest + React Testing Library unit & integration suites
```

---

## Tech Stack

- **Desktop Runtime**: Electron 35, Node.js worker threads (`worker_threads`)
- **Frontend**: React 19, TypeScript 5.8, Vite 6, Tailwind CSS 4, Lucide Icons
- **Database**: `better-sqlite3` (with automatic `sql.js` WebAssembly fallback)
- **Media & AI**: `sharp`, `exifr`, `onnxruntime-node`, `tesseract.js`, `qrcode`
- **Maps & Geo**: `leaflet`, `@india-boundary-corrector/leaflet-layer`, `supercluster`, `all-the-cities`, `world-atlas`
- **Testing & Packaging**: Vitest 3, Testing Library, `electron-builder` (NSIS, DMG, AppImage)

---

## Getting Started

### Prerequisites

- **Node.js 20+** and **npm**
- On Windows/macOS/Linux, native build tools may be required by `better-sqlite3` or `sharp` if prebuilt binaries are unavailable for your architecture.

### Installation & Development

```bash
git clone https://github.com/saurabh-vyas-ce/gallery.git
cd gallery
npm ci
npm run dev
```

### Testing & Production Build

```bash
# Typecheck and run all Vitest unit + UI suites
npx tsc --noEmit
npm test

# Build renderer, main process, and preload bundle
npm run build

# Package desktop installer into release/ (Windows NSIS, macOS DMG, or Linux AppImage)
npm run package
```

> **Windows Installer Note**: When running `npm run package` on Windows, if `electron-builder` encounters a symlink privilege error while extracting signing tools, enable **Developer Mode** in Windows Settings (`System -> For developers`) or run your terminal as Administrator.

---

## On-Demand Models & Third-Party Notices

To keep the installer small and avoid bundling large third-party weights directly in the repository, AI models are downloaded on demand only when you enable those features:

- **Face Recognition** (`det_500m.onnx`, `w600k_mbf.onnx` from InsightFace `buffalo_s`)
- **OCR** (`eng.traineddata.gz`, `hin.traineddata.gz` from Project Naptha / Tesseract)

Please review [NOTICE.md](NOTICE.md) for upstream licensing details and third-party data/map attributions.

---

## Contributing & Security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and PR guidelines.
- Participation is governed by our [Code of Conduct](CODE_OF_CONDUCT.md).
- To report a security issue privately, see [SECURITY.md](SECURITY.md).

---

## License

Licensed under the [MIT License](LICENSE) — Copyright (c) 2026 [saurabh-vyas-ce](https://github.com/saurabh-vyas-ce).
