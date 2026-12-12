/**
 * OpenFreeMap resort overview. The map remains useful without an API key.
 */
import { createMapLibre } from './map-core.js';
import { addSkiPmtilesToMap } from './pmtiles-core.js';

const { map } = await createMapLibre({
  containerId: 'map',
  center: [-42.66, 37.63],
  zoom: 2,
  minZoom: 1,
  maxZoom: 18
});

window.weatherMap = map;

try {
  await addSkiPmtilesToMap(map, { pistesWidth: 2 });
} catch (err) {
  console.error('[resort-map] ski overlays failed', err);
}
