// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExifPanel } from '../src/components/ExifPanel.tsx';
import { Lightbox } from '../src/components/Lightbox.tsx';
import { MapPlacesView } from '../src/components/MapPlacesView.tsx';
import { getOfflineCountriesGeoJson } from '../src/utils/offlineWorldMap.ts';
import type {
  GalleryAPI,
  GeoMediaPoint,
  GeocodeProgress,
  MediaItem,
  PlacesSummaryResult,
} from '../src/shared/types.ts';

vi.mock('leaflet', () => {
  const mockLayer = {
    addTo: vi.fn().mockReturnThis(),
    clearLayers: vi.fn(),
  };
  const mockMap = {
    on: vi.fn().mockReturnThis(),
    off: vi.fn().mockReturnThis(),
    createPane: vi.fn(() => ({ style: {} })),
    remove: vi.fn(),
    invalidateSize: vi.fn(),
    setView: vi.fn(),
    fitBounds: vi.fn(),
    removeLayer: vi.fn(),
    getZoom: vi.fn(() => 4),
    getBounds: vi.fn(() => ({
      getWest: () => -180,
      getSouth: () => -80,
      getEast: () => 180,
      getNorth: () => 80,
    })),
  };
  return {
    default: {
      map: vi.fn(() => mockMap),
      geoJSON: vi.fn(() => ({
        addTo: vi.fn().mockReturnThis(),
      })),
      tileLayer: vi.fn(() => mockLayer),
      layerGroup: vi.fn(() => mockLayer),
      divIcon: vi.fn((opts) => opts),
      marker: vi.fn(() => ({
        on: vi.fn().mockReturnThis(),
        addTo: vi.fn().mockReturnThis(),
      })),
      latLngBounds: vi.fn(() => ({})),
    },
  };
});

describe('Map & Places UI components', () => {
  const samplePoints: GeoMediaPoint[] = [
    {
      id: 10,
      driveId: 'drive-c',
      latitude: 48.8584,
      longitude: 2.2945,
      placeName: 'Eiffel Tower, Paris, France',
      city: 'Paris',
      country: 'France',
      takenAt: Date.now(),
    },
  ];

  const samplePlaces: PlacesSummaryResult = {
    totalGeotagged: 1,
    pendingEnrichment: 1,
    countries: [
      {
        name: 'France',
        country: 'France',
        count: 1,
        coverMediaId: 10,
        latitude: 48.8584,
        longitude: 2.2945,
      },
    ],
    cities: [
      {
        name: 'Paris, France',
        city: 'Paris',
        country: 'France',
        count: 1,
        coverMediaId: 10,
        latitude: 48.8584,
        longitude: 2.2945,
      },
    ],
  };

  const idleProgress: GeocodeProgress = {
    status: 'idle',
    totalPending: 0,
    processed: 0,
    cachedHits: 0,
    apiRequests: 0,
    currentPlace: '',
  };

  beforeEach(() => {
    window.galleryAPI = {
      media: {
        query: vi.fn(async () => ({ items: [], totalCount: 0 })),
        getDetails: vi.fn(async () => null),
      },
      geo: {
        getMapCities: vi.fn(async () => []),
      },
    } as unknown as GalleryAPI;
  });

  it('switches to Places tab, renders countries/cities, and triggers online enrichment', () => {
    const onStartEnrichment = vi.fn();
    const onBrowsePlaceInLibrary = vi.fn();

    render(
      <MapPlacesView
        activeDriveId="all"
        points={samplePoints}
        places={samplePlaces}
        geocodeProgress={idleProgress}
        onStartEnrichment={onStartEnrichment}
        onPauseEnrichment={vi.fn()}
        onResumeEnrichment={vi.fn()}
        onStopEnrichment={vi.fn()}
        onOpenMedia={vi.fn()}
        onBrowsePlaceInLibrary={onBrowsePlaceInLibrary}
      />
    );

    const enrichBtn = screen.getByRole('button', { name: /Enrich Street Names \(1\)/i });
    fireEvent.click(enrichBtn);
    expect(onStartEnrichment).toHaveBeenCalledTimes(1);

    // Default mode is Google Streets (Cached) with zero API keys required
    expect(
      screen.getByText('Google Streets (Cached) • Offline fallback ready')
    ).toBeTruthy();

    const styleSelect = screen.getByLabelText('Map style') as HTMLSelectElement;
    fireEvent.change(styleSelect, { target: { value: 'google-hybrid' } });
    expect(
      screen.getByText('Google Satellite (Cached) • Offline fallback ready')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Places \(1\)/i }));
    expect(screen.getByText('Countries (1)')).toBeTruthy();
    expect(screen.getByText('Cities & Regions (1)')).toBeTruthy();
    expect(screen.getByText('France')).toBeTruthy();
    expect(screen.getByText('Paris')).toBeTruthy();

    const openGridButtons = screen.getAllByRole('button', { name: 'Open Grid' });
    fireEvent.click(openGridButtons[1]);
    expect(onBrowsePlaceInLibrary).toHaveBeenCalledWith({
      city: 'Paris',
      country: 'France',
    });
  });

  it('renders resolved place name and View on Map jump button in ExifPanel', async () => {
    const onViewOnMap = vi.fn();
    const item: MediaItem = {
      id: 10,
      driveId: 'drive-c',
      filePath: 'C:\\Photos\\eiffel.jpg',
      folderPath: 'C:\\Photos',
      fileName: 'eiffel.jpg',
      ext: '.jpg',
      mediaType: 'image',
      sizeBytes: 2048,
      takenAt: Date.now(),
      modifiedAt: Date.now(),
      isFavorite: false,
      latitude: 48.8584,
      longitude: 2.2945,
      placeName: 'Eiffel Tower, Paris, France',
      city: 'Paris',
      country: 'France',
    };

    render(<ExifPanel item={item} onViewOnMap={onViewOnMap} />);

    expect(screen.getByText('Eiffel Tower, Paris, France')).toBeTruthy();
    const btn = screen.getByRole('button', { name: 'View on Map' });
    fireEvent.click(btn);
    await waitFor(() => {
      expect(onViewOnMap).toHaveBeenCalledWith({
        latitude: 48.8584,
        longitude: 2.2945,
        mediaId: 10,
        label: 'Eiffel Tower, Paris, France',
      });
    });
  });

  it('includes complete composite India extents in offline GeoJSON and stacks Lightbox above isolated map pane', () => {
    const world = getOfflineCountriesGeoJson();
    const indiaFeat = world.features.find(
      (f) => (f.properties as { name?: string } | undefined)?.name === 'India'
    );
    expect(indiaFeat).toBeTruthy();

    // Check full Survey of India latitude extents (~6.75°N to ~37.10°N across Kashmir/Ladakh)
    let maxLat = -90;
    let minLat = 90;
    const geom = indiaFeat!.geometry as {
      type: 'Polygon' | 'MultiPolygon';
      coordinates: number[][][] | number[][][][];
    };
    const polys =
      geom.type === 'Polygon'
        ? [geom.coordinates as number[][][]]
        : (geom.coordinates as number[][][][]);
    for (const poly of polys) {
      for (const ring of poly) {
        for (const pt of ring) {
          if (pt[1] > maxLat) maxLat = pt[1];
          if (pt[1] < minLat) minLat = pt[1];
        }
      }
    }
    expect(maxLat).toBeGreaterThan(36.8);
    expect(minLat).toBeLessThan(7.0);

    // Lightbox uses z-[2000] so Leaflet controls (z-400..1000) never block the opened photo
    const item: MediaItem = {
      id: 99,
      driveId: 'drive-c',
      filePath: 'C:\\Photos\\kashmir.jpg',
      folderPath: 'C:\\Photos',
      fileName: 'kashmir.jpg',
      ext: '.jpg',
      mediaType: 'image',
      sizeBytes: 2048,
      takenAt: Date.now(),
      modifiedAt: Date.now(),
      isFavorite: false,
    };
    const { container } = render(
      <Lightbox
        item={item}
        hasPrev={false}
        hasNext={false}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onClose={vi.fn()}
        onToggleFavorite={vi.fn()}
        onRevealInFolder={vi.fn()}
        onMoveToTrash={vi.fn()}
      />
    );
    expect((container.firstChild as HTMLElement).className).toContain('z-[2000]');
  });
});
