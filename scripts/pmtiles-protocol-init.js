/**
 * Register pmtiles:// before the main map module runs.
 */
import { initPmtilesProtocol } from './pmtiles-core.js';

const sdk = typeof maplibregl !== 'undefined' ? maplibregl : null;
if (!sdk) {
  throw new Error('[PMTiles] maplibregl not loaded — include maplibre-gl.js before this module');
}

await initPmtilesProtocol(sdk);
globalThis.__skiPmtilesProtocolReady = true;
