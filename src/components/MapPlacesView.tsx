import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { extendLeaflet } from '@india-boundary-corrector/leaflet-layer';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import Supercluster from 'supercluster';
import {
  Globe2,
  Layers,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Pause,
  Play,
  Sparkles,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  GeoMediaPoint,
  GeocodeProgress,
  MapCityLabel,
  MediaItem,
  PlaceSummary,
  PlacesSummaryResult,
} from '../shared/types.ts';
import {
  type CountryFeatureProperties,
  getOfflineCountriesGeoJson,
  getOfflineGraticuleGeoJson,
} from '../utils/offlineWorldMap.ts';

type MapTileMode =
  | 'google-roadmap'
  | 'google-hybrid'
  // | 'osm-corrected'
  // | 'offline-dark'
  // | 'offline-light'
  ;
type MapSubTab = 'map' | 'places';

export interface MapFocusLocation {
  latitude: number;
  longitude: number;
  mediaId?: number;
  label?: string;
}

interface GeoPointProperties {
  cluster?: false;
  mediaId: number;
  point: GeoMediaPoint;
}

interface MapPlacesViewProps {
  activeDriveId: string | 'all';
  activeDriveName?: string;
  points: GeoMediaPoint[];
  places: PlacesSummaryResult;
  geocodeProgress: GeocodeProgress;
  focusLocation?: MapFocusLocation | null;
  onClearFocusLocation?: () => void;
  onStartEnrichment: () => void;
  onPauseEnrichment: () => void;
  onResumeEnrichment: () => void;
  onStopEnrichment: () => void;
  onOpenMedia: (mediaId: number) => void;
  onBrowsePlaceInLibrary: (filter: { country?: string; city?: string }) => void;
}

const EMPTY_TILE_DATA_URL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const MAP_MODE_CONFIG: Record<
  MapTileMode,
  {
    label: string;
    badge: string;
    isOnlineOverlay: boolean;
    tileStyle?: 'google-roadmap' | 'google-hybrid' | 'osm';
    isLight: boolean;
    oceanBg: string;
    landFill: string;
    landBorder: string;
    graticuleColor: string;
  }
> = {
  'google-roadmap': {
    label: 'Google Maps',
    badge: 'Google Streets (Cached) • Offline fallback ready',
    isOnlineOverlay: true,
    tileStyle: 'google-roadmap',
    isLight: true,
    oceanBg: '#aadaff',
    landFill: '#f1f5f9',
    landBorder: '#94a3b8',
    graticuleColor: '#bfdbfe',
  },
  'google-hybrid': {
    label: 'Satellite',
    badge: 'Google Satellite (Cached) • Offline fallback ready',
    isOnlineOverlay: true,
    tileStyle: 'google-hybrid',
    isLight: false,
    oceanBg: '#090d16',
    landFill: '#182234',
    landBorder: '#334155',
    graticuleColor: '#1e293b',
  }
};
// 'osm-corrected': {
//   label: 'OSM (India Corrected)',
//   badge: 'OSM India-Corrected Cache • No API Key',
//   isOnlineOverlay: true,
//   tileStyle: 'osm',
//   isLight: true,
//   oceanBg: '#dbeafe',
//   landFill: '#f1f5f9',
//   landBorder: '#94a3b8',
//   graticuleColor: '#bfdbfe',
// },
// 'offline-dark': {
//   label: 'Offline Dark',
//   badge: '100% Offline India-Accurate Map',
//   isOnlineOverlay: false,
//   isLight: false,
//   oceanBg: '#090d16',
//   landFill: '#182234',
//   landBorder: '#334155',
//   graticuleColor: '#1e293b',
// },
// 'offline-light': {
//   label: 'Offline Light',
//   badge: '100% Offline India-Accurate Map',
//   isOnlineOverlay: false,
//   isLight: true,
//   oceanBg: '#dbeafe',
//   landFill: '#f8fafc',
//   landBorder: '#94a3b8',
//   graticuleColor: '#bfdbfe',
// },

const MAP_MODE_ORDER: MapTileMode[] = [
  'google-roadmap',
  'google-hybrid',
  // 'osm-corrected',
  // 'offline-dark',
  // 'offline-light',
];

function formatClusterCount(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}k`;
  return String(count);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function MapPlacesView({
  activeDriveId,
  activeDriveName,
  points,
  places,
  geocodeProgress,
  focusLocation,
  onClearFocusLocation,
  onStartEnrichment,
  onPauseEnrichment,
  onResumeEnrichment,
  onStopEnrichment,
  onOpenMedia,
  onBrowsePlaceInLibrary,
}: MapPlacesViewProps) {
  const [subTab, setSubTab] = useState<MapSubTab>('map');
  const [mapMode, setMapMode] = useState<MapTileMode>('google-roadmap');
  const [drawerTitle, setDrawerTitle] = useState<string | null>(null);
  const [drawerFilter, setDrawerFilter] = useState<{ country?: string; city?: string } | null>(
    null
  );
  const [drawerItems, setDrawerItems] = useState<MediaItem[]>([]);
  const [drawerLoading, setDrawerLoading] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const vectorLayerRef = useRef<L.LayerGroup | null>(null);
  const labelsLayerRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const hasFittedInitialBoundsRef = useRef(false);
  const labelsGenRef = useRef(0);
  const mapModeRef = useRef<MapTileMode>(mapMode);
  mapModeRef.current = mapMode;

  const api = window.galleryAPI;
  const modeCfg = MAP_MODE_CONFIG[mapMode];

  const isEnriching = geocodeProgress.status === 'running';
  const isEnrichPaused = geocodeProgress.status === 'paused';
  const isEnrichActive = isEnriching || isEnrichPaused;

  const clusterIndex = useMemo(() => {
    const index = new Supercluster<GeoPointProperties>({
      radius: 56,
      maxZoom: 16,
      minZoom: 0,
    });
    index.load(
      points.map((pt) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [pt.longitude, pt.latitude],
        },
        properties: {
          mediaId: pt.id,
          point: pt,
        },
      }))
    );
    return index;
  }, [points]);

  const openDrawerForIds = useCallback(
    async (
      title: string,
      targetPoints: GeoMediaPoint[],
      filter?: { country?: string; city?: string }
    ) => {
      setDrawerTitle(title);
      setDrawerFilter(filter ?? null);
      setDrawerLoading(true);
      try {
        if (filter && api?.media) {
          const res = await api.media.query({
            driveId: activeDriveId,
            country: filter.country,
            city: filter.city,
            hasLocation: true,
            sortBy: 'takenAt',
            sortDir: 'desc',
            limit: 120,
            offset: 0,
          });
          setDrawerItems(res.items);
          return;
        }
        if (api?.media && targetPoints.length > 0) {
          let south = 90;
          let north = -90;
          let west = 180;
          let east = -180;
          for (const p of targetPoints) {
            if (p.latitude < south) south = p.latitude;
            if (p.latitude > north) north = p.latitude;
            if (p.longitude < west) west = p.longitude;
            if (p.longitude > east) east = p.longitude;
          }
          const pad = 0.005;
          const res = await api.media.query({
            driveId: activeDriveId,
            hasLocation: true,
            bounds: {
              south: south - pad,
              north: north + pad,
              west: west - pad,
              east: east + pad,
            },
            sortBy: 'takenAt',
            sortDir: 'desc',
            limit: 120,
            offset: 0,
          });
          setDrawerItems(res.items);
        } else {
          setDrawerItems([]);
        }
      } finally {
        setDrawerLoading(false);
      }
    },
    [activeDriveId, api]
  );

  const renderCityLabels = useCallback(async () => {
    const map = mapRef.current;
    const labelsLayer = labelsLayerRef.current;
    if (!map || !labelsLayer) return;

    const currentMode = mapModeRef.current;
    if (MAP_MODE_CONFIG[currentMode].isOnlineOverlay) {
      labelsLayer.clearLayers();
      return;
    }

    if (!api?.geo?.getMapCities) return;

    const gen = ++labelsGenRef.current;
    const bounds = map.getBounds();
    const zoom = Math.round(map.getZoom());

    let cities: MapCityLabel[] = [];
    try {
      cities = await api.geo.getMapCities(
        {
          north: Math.min(85, bounds.getNorth()),
          south: Math.max(-85, bounds.getSouth()),
          east: Math.min(180, bounds.getEast()),
          west: Math.max(-180, bounds.getWest()),
        },
        zoom
      );
    } catch {
      return;
    }

    if (gen !== labelsGenRef.current || !labelsLayerRef.current) return;
    labelsLayer.clearLayers();

    const isLight = MAP_MODE_CONFIG[mapModeRef.current].isLight;
    const textCls = isLight
      ? 'text-slate-700 drop-shadow-[0_1px_1px_rgba(255,255,255,0.9)]'
      : 'text-slate-300/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.95)]';
    const dotCls = isLight ? 'bg-slate-600' : 'bg-sky-400/75';

    for (const city of cities) {
      const icon = L.divIcon({
        className: 'gallery-map-city-label',
        iconSize: [120, 18],
        iconAnchor: [6, 9],
        html: `
          <div class="inline-flex items-center gap-1 whitespace-nowrap text-[10px] font-medium ${textCls} select-none">
            <span class="w-1.5 h-1.5 rounded-full ${dotCls} shrink-0"></span>
            <span>${escapeHtml(city.name)}</span>
          </div>
        `,
      });
      L.marker([city.latitude, city.longitude], {
        icon,
        interactive: false,
        pane: 'offlineLabelsPane',
      }).addTo(labelsLayer);
    }
  }, [api]);

  const renderClusters = useCallback(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const bounds = map.getBounds();
    const zoom = Math.round(map.getZoom());
    const west = Math.max(-180, bounds.getWest());
    const south = Math.max(-85, bounds.getSouth());
    const east = Math.min(180, bounds.getEast());
    const north = Math.min(85, bounds.getNorth());

    const clusters = clusterIndex.getClusters([west, south, east, north], zoom);

    for (const feature of clusters) {
      const [lon, lat] = feature.geometry.coordinates;
      const props = feature.properties as
        | { cluster: true; cluster_id: number; point_count: number }
        | (GeoPointProperties & { cluster?: false });

      if ('cluster' in props && props.cluster) {
        const leaves = clusterIndex.getLeaves(props.cluster_id, 1);
        const repId = leaves[0]?.properties.mediaId;
        const countLabel = formatClusterCount(props.point_count);

        const icon = L.divIcon({
          className: 'gallery-map-marker',
          iconSize: [52, 52],
          iconAnchor: [26, 26],
          html: `
            <div class="relative w-[52px] h-[52px] rounded-xl bg-zinc-900 border-2 border-sky-400/90 shadow-lg overflow-visible cursor-pointer group">
              ${repId != null
              ? `<img src="thumb://item/${repId}" alt="" class="w-full h-full object-cover rounded-[10px]" />`
              : '<div class="w-full h-full bg-zinc-800 rounded-[10px]"></div>'
            }
              <span class="absolute -top-2 -right-2 min-w-[22px] h-[22px] px-1.5 rounded-full bg-sky-500 text-white text-[11px] font-bold flex items-center justify-center shadow ring-2 ring-zinc-950">${countLabel}</span>
            </div>
          `,
        });

        const marker = L.marker([lat, lon], { icon });
        marker.on('click', () => {
          const expansionZoom = Math.min(
            18,
            clusterIndex.getClusterExpansionZoom(props.cluster_id)
          );
          if (zoom < 15 && expansionZoom > zoom) {
            map.setView([lat, lon], expansionZoom, { animate: true });
          } else {
            const allLeaves = clusterIndex
              .getLeaves(props.cluster_id, 120)
              .map((leaf) => leaf.properties.point);
            const firstPlace =
              allLeaves.find((p) => p.placeName)?.placeName ??
              `${props.point_count} photos here`;
            void openDrawerForIds(firstPlace, allLeaves);
          }
        });
        marker.addTo(layer);
      } else {
        const pt = (props as GeoPointProperties).point;
        const tooltipLabel =
          pt.placeName || `${pt.latitude.toFixed(4)}, ${pt.longitude.toFixed(4)}`;
        const icon = L.divIcon({
          className: 'gallery-map-marker',
          iconSize: [44, 44],
          iconAnchor: [22, 22],
          html: `
            <div title="${escapeHtml(tooltipLabel)}" class="w-[44px] h-[44px] rounded-lg bg-zinc-900 border-2 border-zinc-100/90 shadow-md overflow-hidden cursor-pointer hover:scale-105 transition-transform">
              <img src="thumb://item/${pt.id}" alt="" class="w-full h-full object-cover" />
            </div>
          `,
        });

        const marker = L.marker([lat, lon], { icon });
        marker.on('click', () => {
          onOpenMedia(pt.id);
        });
        marker.addTo(layer);
      }
    }
  }, [clusterIndex, onOpenMedia, openDrawerForIds]);

  const rebuildBaseLayers = useCallback((mode: MapTileMode) => {
    const map = mapRef.current;
    const vectorLayer = vectorLayerRef.current;
    if (!map || !vectorLayer) return;

    const cfg = MAP_MODE_CONFIG[mode];
    if (mapContainerRef.current) {
      mapContainerRef.current.style.background = cfg.oceanBg;
    }

    vectorLayer.clearLayers();

    if (typeof L.geoJSON === 'function') {
      L.geoJSON(getOfflineGraticuleGeoJson(), {
        pane: 'offlineVectorPane',
        interactive: false,
        style: {
          color: cfg.graticuleColor,
          weight: 0.7,
          opacity: 0.55,
        },
      }).addTo(vectorLayer);

      L.geoJSON(getOfflineCountriesGeoJson(), {
        pane: 'offlineVectorPane',
        style: {
          color: cfg.landBorder,
          weight: 1,
          opacity: 0.9,
          fillColor: cfg.landFill,
          fillOpacity: 1,
        },
        onEachFeature: (feat, layer) => {
          const name = (feat.properties as CountryFeatureProperties | undefined)?.name;
          if (name && typeof layer.bindTooltip === 'function') {
            layer.bindTooltip(name, {
              sticky: true,
              direction: 'top',
              className: 'text-xs',
            });
          }
        },
      }).addTo(vectorLayer);
    }

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (cfg.isOnlineOverlay && cfg.tileStyle) {
      if (cfg.tileStyle === 'osm' && L.TileLayer && !L.tileLayer.indiaBoundaryCorrected) {
        try {
          extendLeaflet(L);
        } catch {
          // Ignore extension errors in test mocks
        }
      }

      if (cfg.tileStyle === 'osm' && typeof L.tileLayer?.indiaBoundaryCorrected === 'function') {
        tileLayerRef.current = L.tileLayer
          .indiaBoundaryCorrected('map-tile://osm/{z}/{x}/{y}.png', {
            layerConfig: 'osm-carto',
            attribution: '&copy; OpenStreetMap contributors',
            maxZoom: 19,
            errorTileUrl: EMPTY_TILE_DATA_URL,
          })
          .addTo(map);
      } else {
        tileLayerRef.current = L.tileLayer(
          `map-tile://${cfg.tileStyle}/{z}/{x}/{y}.png`,
          {
            maxZoom: 19,
            errorTileUrl: EMPTY_TILE_DATA_URL,
          }
        ).addTo(map);
      }
    }
  }, []);

  const fitAllPoints = useCallback(() => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    if (points.length === 1) {
      map.setView([points[0].latitude, points[0].longitude], 11);
      return;
    }
    const latLngs = points.map((p) => [p.latitude, p.longitude] as [number, number]);
    const bounds = L.latLngBounds(latLngs);
    map.fitBounds(bounds, { padding: [48, 48], maxZoom: 12 });
  }, [points]);

  // Initialize Leaflet map instance when Map sub-tab is active
  useEffect(() => {
    if (subTab !== 'map') return;
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    let map: L.Map;
    try {
      map = L.map(container, {
        center: [20, 0],
        zoom: 2,
        minZoom: 2,
        maxZoom: 18,
        worldCopyJump: true,
        zoomControl: true,
        attributionControl: false,
        preferCanvas: true,
      });
    } catch {
      return;
    }

    if (typeof map.createPane === 'function') {
      const vectorPane = map.createPane('offlineVectorPane');
      vectorPane.style.zIndex = '150';
      const labelsPane = map.createPane('offlineLabelsPane');
      labelsPane.style.zIndex = '350';
      labelsPane.style.pointerEvents = 'none';
    }

    const vectorLayer = L.layerGroup().addTo(map);
    const labelsLayer = L.layerGroup().addTo(map);
    const markersLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    vectorLayerRef.current = vectorLayer;
    labelsLayerRef.current = labelsLayer;
    markersLayerRef.current = markersLayer;

    rebuildBaseLayers(mapModeRef.current);

    const handleViewChange = () => {
      renderClusters();
      void renderCityLabels();
    };
    map.on('moveend', handleViewChange);
    map.on('zoomend', handleViewChange);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        map.invalidateSize();
      });
      observer.observe(container);
    }

    return () => {
      observer?.disconnect();
      map.off('moveend', handleViewChange);
      map.off('zoomend', handleViewChange);
      map.remove();
      mapRef.current = null;
      vectorLayerRef.current = null;
      labelsLayerRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
      hasFittedInitialBoundsRef.current = false;
    };
  }, [subTab, rebuildBaseLayers]);

  // Sync map mode changes without recreating map
  useEffect(() => {
    if (subTab !== 'map' || !mapRef.current) return;
    rebuildBaseLayers(mapMode);
    void renderCityLabels();
  }, [mapMode, rebuildBaseLayers, renderCityLabels, subTab]);

  // Update markers & fit initial bounds when points load
  useEffect(() => {
    if (subTab !== 'map' || !mapRef.current) return;
    if (!hasFittedInitialBoundsRef.current && points.length > 0 && !focusLocation) {
      fitAllPoints();
      hasFittedInitialBoundsRef.current = true;
    }
    renderClusters();
    void renderCityLabels();
  }, [fitAllPoints, focusLocation, points, renderCityLabels, renderClusters, subTab]);

  // Jump map when focusLocation arrives ("View on Map" from ExifPanel)
  useEffect(() => {
    if (!focusLocation) return;
    setSubTab('map');
    const map = mapRef.current;
    if (map) {
      hasFittedInitialBoundsRef.current = true;
      map.setView([focusLocation.latitude, focusLocation.longitude], 11, { animate: true });
      renderClusters();
      void renderCityLabels();
    }
  }, [focusLocation, renderCityLabels, renderClusters]);

  const handleOpenPlace = useCallback(
    (place: PlaceSummary, kind: 'country' | 'city') => {
      const filter =
        kind === 'country'
          ? { country: place.country ?? place.name }
          : { city: place.city ?? place.name, country: place.country };
      void openDrawerForIds(place.name, [], filter);
    },
    [openDrawerForIds]
  );

  const handleFocusPlaceOnMap = useCallback((lat: number, lon: number, zoom = 10) => {
    setSubTab('map');
    setTimeout(() => {
      const map = mapRef.current;
      if (map) {
        hasFittedInitialBoundsRef.current = true;
        map.setView([lat, lon], zoom, { animate: true });
      }
    }, 30);
  }, []);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-zinc-950">
      {/* Header */}
      <header className="px-5 py-3.5 border-b border-zinc-800/80 bg-zinc-950/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <Globe2 className="w-5 h-5 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-semibold text-zinc-100">Map & Places</h2>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300">
                {activeDriveId === 'all' ? 'All Drives' : activeDriveName ?? 'Drive'}
              </span>
            </div>
            <p className="text-xs text-zinc-400">
              {places.totalGeotagged.toLocaleString()} geotagged photos
              {places.countries.length > 0 &&
                ` • ${places.countries.length} ${places.countries.length === 1 ? 'country' : 'countries'}`}
              {places.cities.length > 0 &&
                ` • ${places.cities.length} ${places.cities.length === 1 ? 'city' : 'cities'}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Online Enrichment Controls (optional, no API key needed) */}
          {isEnrichActive ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-sky-500/30 text-xs">
              {isEnriching && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />}
              <span className="text-zinc-200 tabular-nums">
                {isEnrichPaused ? 'Paused: ' : 'Enriching '}
                {geocodeProgress.processed}/{geocodeProgress.totalPending}
              </span>
              {geocodeProgress.currentPlace && (
                <span className="text-zinc-400 max-w-[160px] truncate hidden md:inline">
                  • {geocodeProgress.currentPlace}
                </span>
              )}
              {isEnrichPaused ? (
                <button
                  type="button"
                  onClick={onResumeEnrichment}
                  className="p-1 rounded bg-sky-600/25 hover:bg-sky-600/40 text-sky-300 cursor-pointer"
                  title="Resume street-name enrichment"
                >
                  <Play className="w-3 h-3" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onPauseEnrichment}
                  className="p-1 rounded bg-amber-600/20 hover:bg-amber-600/35 text-amber-300 cursor-pointer"
                  title="Pause enrichment"
                >
                  <Pause className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={onStopEnrichment}
                className="p-1 rounded bg-rose-600/20 hover:bg-rose-600/35 text-rose-300 cursor-pointer"
                title="Stop enrichment"
              >
                <Square className="w-3 h-3" />
              </button>
            </div>
          ) : places.pendingEnrichment > 0 ? (
            <button
              type="button"
              onClick={onStartEnrichment}
              title="Optional background lookup using free OpenStreetMap Nominatim (no API key needed) for exact street and landmark names"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/30 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Enrich Street Names ({places.pendingEnrichment})
            </button>
          ) : places.totalGeotagged > 0 ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
              <Sparkles className="w-3 h-3" />
              Street names enriched
            </span>
          ) : null}

          {/* Sub-view Switcher */}
          <div className="inline-flex rounded-lg bg-zinc-900 border border-zinc-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setSubTab('map')}
              className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${subTab === 'map'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
                }`}
            >
              Map View
            </button>
            <button
              type="button"
              onClick={() => setSubTab('places')}
              className={`px-3 py-1 rounded-md font-medium cursor-pointer transition-colors ${subTab === 'places'
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
                }`}
            >
              Places ({places.cities.length})
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {places.totalGeotagged === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center mb-4">
              <MapPin className="w-8 h-8 text-zinc-500" />
            </div>
            <h3 className="text-base font-semibold text-zinc-200 mb-1.5">
              No Geotagged Photos Yet
            </h3>
            <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
              Photos containing EXIF GPS coordinates are automatically indexed and grouped into
              Countries, Cities, and offline vector map pins during media scans.
            </p>
          </div>
        ) : subTab === 'map' ? (
          <div className="flex-1 relative min-h-0 isolate z-0">
            <div ref={mapContainerRef} className="w-full h-full" />

            {/* Map Mode Badge */}
            <div className="absolute bottom-3 left-3 z-[400] px-2.5 py-1 rounded-lg bg-zinc-900/85 border border-zinc-700/70 text-[11px] text-zinc-300 backdrop-blur inline-flex items-center gap-1.5 pointer-events-none">
              {!modeCfg.isOnlineOverlay && (
                <WifiOff className="w-3 h-3 text-emerald-400 shrink-0" />
              )}
              <span>{modeCfg.badge}</span>
            </div>

            {/* Map Overlay Controls */}
            <div className="absolute top-3 right-3 z-[400] flex items-center gap-2">
              {focusLocation && (
                <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900/90 border border-emerald-500/40 text-xs text-emerald-200 shadow-lg backdrop-blur">
                  <Navigation className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="max-w-[200px] truncate">
                    {focusLocation.label ||
                      `${focusLocation.latitude.toFixed(4)}, ${focusLocation.longitude.toFixed(4)}`}
                  </span>
                  {onClearFocusLocation && (
                    <button
                      type="button"
                      onClick={onClearFocusLocation}
                      className="text-zinc-400 hover:text-zinc-100 cursor-pointer"
                      aria-label="Clear focused pin"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={fitAllPoints}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-zinc-900/90 hover:bg-zinc-800 text-zinc-200 border border-zinc-700/80 shadow-lg backdrop-blur cursor-pointer"
                title="Fit all geotagged photos in view"
              >
                <LocateFixed className="w-3.5 h-3.5 text-sky-400" />
                Fit All
              </button>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium bg-zinc-900/90 text-zinc-200 border border-zinc-700/80 shadow-lg backdrop-blur">
                <Layers className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <select
                  aria-label="Map style"
                  value={mapMode}
                  onChange={(e) => setMapMode(e.target.value as MapTileMode)}
                  className="bg-transparent text-xs text-zinc-100 focus:outline-none cursor-pointer"
                >
                  {MAP_MODE_ORDER.map((m) => (
                    <option key={m} value={m} className="bg-zinc-900 text-zinc-100">
                      {MAP_MODE_CONFIG[m].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        ) : (
          /* Places Cards Grid */
          <div className="flex-1 overflow-y-auto p-5 space-y-8">
            {places.countries.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Countries ({places.countries.length})
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                  {places.countries.map((country) => (
                    <div
                      key={country.name}
                      className="group rounded-xl bg-zinc-900/80 border border-zinc-800 hover:border-zinc-700 overflow-hidden flex flex-col transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenPlace(country, 'country')}
                        className="relative aspect-[4/3] w-full bg-zinc-800 overflow-hidden cursor-pointer text-left"
                      >
                        <img
                          src={`thumb://item/${country.coverMediaId}`}
                          alt={country.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                        <div className="absolute bottom-2 left-2.5 right-2.5">
                          <div className="text-sm font-semibold text-white truncate">
                            {country.name}
                          </div>
                          <div className="text-[11px] text-zinc-300 tabular-nums">
                            {country.count.toLocaleString()}{' '}
                            {country.count === 1 ? 'photo' : 'photos'}
                          </div>
                        </div>
                      </button>
                      <div className="px-2.5 py-1.5 flex items-center justify-between gap-1 text-[11px] border-t border-zinc-800/80">
                        <button
                          type="button"
                          onClick={() =>
                            handleFocusPlaceOnMap(country.latitude, country.longitude, 5)
                          }
                          className="text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          Show on Map
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onBrowsePlaceInLibrary({ country: country.country ?? country.name })
                          }
                          className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
                        >
                          Open Grid
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {places.cities.length > 0 && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  Cities & Regions ({places.cities.length})
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3.5">
                  {places.cities.map((place) => (
                    <div
                      key={`${place.city ?? place.name}-${place.country ?? ''}`}
                      className="group rounded-xl bg-zinc-900/80 border border-zinc-800 hover:border-zinc-700 overflow-hidden flex flex-col transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleOpenPlace(place, 'city')}
                        className="relative aspect-[4/3] w-full bg-zinc-800 overflow-hidden cursor-pointer text-left"
                      >
                        <img
                          src={`thumb://item/${place.coverMediaId}`}
                          alt={place.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
                        <div className="absolute bottom-2 left-2.5 right-2.5">
                          <div className="text-sm font-semibold text-white truncate">
                            {place.city ?? place.name}
                          </div>
                          <div className="text-[11px] text-zinc-300 truncate tabular-nums">
                            {place.country ? `${place.country} • ` : ''}
                            {place.count.toLocaleString()}{' '}
                            {place.count === 1 ? 'photo' : 'photos'}
                          </div>
                        </div>
                      </button>
                      <div className="px-2.5 py-1.5 flex items-center justify-between gap-1 text-[11px] border-t border-zinc-800/80">
                        <button
                          type="button"
                          onClick={() =>
                            handleFocusPlaceOnMap(place.latitude, place.longitude, 10)
                          }
                          className="text-sky-400 hover:text-sky-300 cursor-pointer"
                        >
                          Show on Map
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onBrowsePlaceInLibrary({
                              city: place.city,
                              country: place.country,
                            })
                          }
                          className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
                        >
                          Open Grid
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Cluster / Place Photo Preview Drawer */}
        {drawerTitle && (
          <aside className="w-80 sm:w-96 border-l border-zinc-800 bg-zinc-950/95 backdrop-blur flex flex-col shrink-0 z-10">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-xs font-semibold text-zinc-100 truncate">
                  {drawerTitle}
                </h4>
                <p className="text-[11px] text-zinc-400 tabular-nums">
                  {drawerLoading
                    ? 'Loading photos...'
                    : `${drawerItems.length} geotagged photo(s)`}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {drawerFilter && (
                  <button
                    type="button"
                    onClick={() => onBrowsePlaceInLibrary(drawerFilter)}
                    className="px-2 py-1 rounded text-[11px] bg-sky-600/20 hover:bg-sky-600/35 text-sky-300 cursor-pointer"
                  >
                    Open Grid
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerTitle(null)}
                  className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  aria-label="Close place drawer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3">
              {drawerLoading ? (
                <div className="h-32 flex items-center justify-center text-zinc-500">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : drawerItems.length === 0 ? (
                <div className="h-32 flex items-center justify-center text-xs text-zinc-500">
                  No matching photos found.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {drawerItems.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => onOpenMedia(m.id)}
                      className="relative aspect-square rounded-lg overflow-hidden bg-zinc-900 border border-zinc-800 hover:border-sky-500/70 cursor-pointer group"
                      title={m.placeName || m.fileName}
                    >
                      <img
                        src={`thumb://item/${m.id}`}
                        alt={m.fileName}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        loading="lazy"
                      />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
