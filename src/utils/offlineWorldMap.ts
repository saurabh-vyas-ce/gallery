import type { Feature, FeatureCollection, LineString } from 'geojson';
import { feature } from 'topojson-client';
import countries50m from 'world-atlas/countries-50m.json';
import indiaComposite from './indiaComposite.json';

export interface CountryFeatureProperties {
  name?: string;
}

let cachedCountries: FeatureCollection | null = null;
let cachedGraticule15: FeatureCollection<LineString> | null = null;

/**
 * Decodes bundled Natural Earth 1:50m world countries TopoJSON once in memory
 * and replaces the India geometry with the complete composite Survey of India
 * boundary (including full J&K, Ladakh, Aksai Chin, and Arunachal Pradesh)
 * for 100% offline Leaflet vector rendering without any API key or network.
 */
export function getOfflineCountriesGeoJson(): FeatureCollection {
  if (cachedCountries) return cachedCountries;

  const topology = countries50m as unknown as Parameters<typeof feature>[0] & {
    objects: {
      countries: Parameters<typeof feature>[1];
    };
  };
  const decoded = feature(
    topology,
    topology.objects.countries
  ) as unknown as FeatureCollection;

  const filtered = decoded.features.filter((feat) => {
    const props = feat.properties as CountryFeatureProperties | undefined;
    return props?.name !== 'India' && String(feat.id ?? '') !== '356';
  });

  // Append complete official India feature last so borders render cleanly on top
  cachedCountries = {
    type: 'FeatureCollection',
    features: [...filtered, indiaComposite as unknown as Feature],
  };
  return cachedCountries;
}

/**
 * Builds a lightweight 15° lat/lon graticule GeoJSON for spatial reference offline.
 */
export function getOfflineGraticuleGeoJson(): FeatureCollection<LineString> {
  if (cachedGraticule15) return cachedGraticule15;

  const features: Array<Feature<LineString>> = [];

  for (let lon = -165; lon <= 180; lon += 15) {
    const coords: Array<[number, number]> = [];
    for (let lat = -80; lat <= 80; lat += 10) {
      coords.push([lon, lat]);
    }
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  for (let lat = -75; lat <= 75; lat += 15) {
    const coords: Array<[number, number]> = [];
    for (let lon = -180; lon <= 180; lon += 15) {
      coords.push([lon, lat]);
    }
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  cachedGraticule15 = { type: 'FeatureCollection', features };
  return cachedGraticule15;
}
