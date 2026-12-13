/**
 * Shared MapLibre creation for ski atlas maps.
 */
import { OPENFREEMAP_STYLES } from './map-config.js';
import { initPmtilesProtocol } from './pmtiles-core.js';

function addMissingShieldImage(map, id) {
  if (!/^us-interstate_\d+$/.test(id) || map.hasImage(id)) return;
  const canvas = document.createElement('canvas');
  canvas.width = 28;
  canvas.height = 22;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#315b93';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(id.split('_')[1], canvas.width / 2, canvas.height / 2);
  map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height));
}

/** @returns {typeof maplibregl} */
export function initMapLibreSdk() {
  if (typeof maplibregl === 'undefined') {
    throw new Error('MapLibre GL not loaded — include maplibre-gl.js before map modules.');
  }
  return maplibregl;
}

/**
 * Create a map with common options and controls.
 * @param {Object} options
 * @param {string} options.containerId - ID of the DOM element (e.g. 'map')
 * @param {string|Object} [options.style] - Style URL or inline style object
 * @param {[number, number]} [options.center] - Initial center [lng, lat]
 * @param {number} [options.zoom] - Initial zoom
 * @param {number} [options.minZoom] - Minimum zoom
 * @param {number} [options.maxZoom] - Maximum zoom
 * @param {boolean} [options.noControl] - If true, do not add NavigationControl
 * @returns {Promise<{ map: maplibregl.Map }>}
 */
export async function createMapLibre(options = {}) {
  const sdk = initMapLibreSdk();
  await initPmtilesProtocol(sdk);
  const {
    containerId = 'map',
    style: styleOption,
    center = [0, 30],
    zoom = 2.5,
    minZoom = 2,
    maxZoom = 18,
    noControl = false
  } = options;

  const style = styleOption ?? OPENFREEMAP_STYLES.liberty;

  const map = new sdk.Map({
    container: containerId,
    style,
    center,
    zoom,
    minZoom,
    maxZoom
  });
  map.on('styleimagemissing', (e) => {
    try {
      addMissingShieldImage(map, e.id);
    } catch (error) {
      console.warn('[map-core] missing style image fallback failed:', error);
    }
  });
  if (!noControl) map.addControl(new sdk.NavigationControl(), 'top-right');

  const tStyle = performance.now();
  await new Promise(resolve => map.once('load', resolve));
  console.log('[ski-map] basemap load', Math.round(performance.now() - tStyle) + 'ms');
  globalThis.__gsaMapLoad = Object.assign(globalThis.__gsaMapLoad || {}, { basemapMs: Math.round(performance.now() - tStyle) });

  // Mobile keyboards / browser chrome change the container without a window resize
  // event; without map.resize() MapLibre keeps the old drawing buffer and the
  // basemap looks blank outside a small central patch (DriveTimeMap is hit hardest
  // because it has a text field that opens the keyboard).
  const onResize = () => {
    try {
      map.resize();
    } catch (_) { /* map removed */ }
  };
  window.addEventListener('resize', onResize);
  window.visualViewport?.addEventListener('resize', onResize);
  onResize();
  requestAnimationFrame(onResize);

  return { map };
}

/** Default keyless basemap for small embedded maps. */
export function buildRasterBasemapStyle() {
  return OPENFREEMAP_STYLES.liberty;
}
