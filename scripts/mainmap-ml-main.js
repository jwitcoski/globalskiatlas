/**
 * Interactive ski atlas map – MapLibre GL JS entry point.
 * Used by mainmap.html (resort search, popups, trails/lifts; no road trip planner).
 */
import { initSkiResortMap } from "./ski-resort-map-ml.js?v=44";
import { initBasemapSwitcher } from './basemap-switcher.js?v=2';

(async function main() {
  try {
    const params = new URLSearchParams(location.search);
    const latParam = params.get('lat');
    const lngParam = params.get('lng');
    const zParam = params.get('z');
    const lat = Number(latParam);
    const lng = Number(lngParam);
    const z = Number(zParam);
    const focus = latParam !== null && lngParam !== null && Number.isFinite(lat) && Number.isFinite(lng);
    const focusZoom = zParam !== null && Number.isFinite(z) ? z : 16;
    const { map, restoreOverlays } = await initSkiResortMap({
      includeRoadTripButton: false,
      ...(focus ? { center: [lng, lat], zoom: focusZoom } : {})
    });
    if (focus) {
      const view = { center: [lng, lat], zoom: focusZoom };
      map.jumpTo(view);
    }
    initBasemapSwitcher(map, { restoreOverlays });
  } catch (err) {
    console.warn('[mainmap-ml-main] failed to initialise:', err);
  }
})();
