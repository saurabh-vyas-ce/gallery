# Third-Party Notices & Attributions

The source code of **Gallery** is licensed under the [MIT License](LICENSE). This project also relies on open-source libraries, geographic datasets, and optional user-downloaded AI models governed by their respective upstream licenses.

---

## On-Demand Downloaded AI Models (Not Bundled)

Models below are **not** included in this repository or packaged installers. They are downloaded only when explicitly requested by the user inside the application:

1. **InsightFace `buffalo_s` ONNX Models** (`det_500m.onnx`, `w600k_mbf.onnx`)
   - Source: `https://huggingface.co/deepghs/insightface`
   - Note: Pre-trained InsightFace models are generally subject to upstream **non-commercial research** license terms. Users and redistributors are responsible for complying with InsightFace's model terms when downloading or deploying those weights.

2. **Tesseract OCR Trained Data (`eng.traineddata.gz`, `hin.traineddata.gz`)**
   - Source: Project Naptha (`https://tessdata.projectnaptha.com`)
   - License: Apache License 2.0

---

## Geographic & Map Data Attributions

- **OpenStreetMap Contributors**: Online map tiles (`tile.openstreetmap.org`) and Nominatim reverse geocoding queries (`nominatim.openstreetmap.org`) are governed by the Open Database License (ODbL) and OSM Nominatim Usage Policy.
- **Natural Earth / `world-atlas`**: Base country polygon data used for offline spatial visualization.
- **`all-the-cities`**: Global city population & coordinate dataset bundled for offline city lookup.
- **`@india-boundary-corrector/leaflet-layer`**: Composite India boundary alignment layer for Leaflet maps.

---

## Major Open-Source Libraries

- **Electron**, **React**, **TypeScript**, **Vite**, **Tailwind CSS**, **Lucide React**
- **`better-sqlite3`**, **`sql.js`**
- **`sharp`** (libvips)
- **`onnxruntime-node`**
- **`tesseract.js`**
- **`leaflet`**, **`supercluster`**, **`topojson-client`**
- **`exifr`**, **`qrcode`**, **`@tanstack/react-virtual`**
