/**
 * Map and data URLs for ski atlas maps (MapLibre, PMTiles, OSRM, etc.)
 */
export const OPENFREEMAP_STYLES = {
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
  bright: 'https://tiles.openfreemap.org/styles/bright',
  positron: 'https://tiles.openfreemap.org/styles/positron'
};
const MAPBOX_ACCESS_TOKEN = '';

const S3_OUTPUT = 'https://globalskiatlas-backend-k8s-output.s3.us-east-1.amazonaws.com';
const SITE_OUTPUT = (typeof location !== 'undefined' && /^https?:$/.test(location.protocol))
  ? location.origin
  : 'https://globalskiatlas.com';

export const config = {
  OPENFREEMAP_STYLES,
  MAPBOX_ACCESS_TOKEN,

  // ── PMTiles (Planetiler — all map display) ───────────────────────────────
  PMTILES_OVERVIEW_URL: `${SITE_OUTPUT}/pmtiles/ski_overview.pmtiles`,
  PMTILES_RESORT_URL:   `${SITE_OUTPUT}/pmtiles/ski_resort_detail.pmtiles`,

  // Main-map dots. Written by the one-resort job from combined ski_areas_analyzed.
  SKI_AREAS_ANALYZED_GEOJSON_URL: `${S3_OUTPUT}/combined/ski_areas_analyzed.geojson`,

  // ── Playable 3D ski game (worlds list; per-resort data lives under the same prefix)
  GAME_PLAY_WORLDS_URL: `${SITE_OUTPUT}/game_play/worlds.json`,

  // ── GeoParquet (D3 comparison/tier tools — full geometries, not map tiles) ─
  PARQUET_SKI_AREAS_ANALYZED_URL: `${S3_OUTPUT}/combined/ski_areas_analyzed.parquet`,
  PARQUET_SKI_AREAS_URL:           `${S3_OUTPUT}/combined/ski_areas.parquet`,
  PARQUET_PISTES_URL:              `${S3_OUTPUT}/combined/pistes.parquet`,
  PARQUET_LIFTS_URL:               `${S3_OUTPUT}/combined/lifts.parquet`,

  // ── Legacy GeoJSON (download page / wiki ingest only — not used by maps) ─
  SKI_AREAS_GEOJSON_URL: `${S3_OUTPUT}/combined/ski_areas.geojson`,

  // ── Drive-time isochrones (DriveTimeMap.html) ─────────────────────────────
  OPENROUTE_SERVICE_API_KEY: '',

  // ── Zoom thresholds ──────────────────────────────────────────────────────
  OUTLINES_MIN_ZOOM: 8,
  LIFTS_MIN_ZOOM:    10,
  PISTES_MIN_ZOOM:   10,

  MAX_FEATURES_PER_LAYER: 10000,
  MAX_TOTAL_HEAVY_FEATURES: 100000
};

export default config;
