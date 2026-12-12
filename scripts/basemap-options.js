/** Curated OpenFreeMap styles for the ski atlas main map. */
import { OPENFREEMAP_STYLES } from './map-config.js';

export const BASEMAP_STORAGE_KEY = 'gsa-basemap';

export const BASEMAP_OPTIONS = [
  { id: 'liberty', label: 'Liberty' },
  { id: 'bright', label: 'Bright' },
  { id: 'positron', label: 'Minimal' }
];

export function getSavedBasemapId() {
  try {
    const saved = localStorage.getItem(BASEMAP_STORAGE_KEY);
    if (saved && BASEMAP_OPTIONS.some((o) => o.id === saved)) return saved;
  } catch (_) { /* private browsing */ }
  return 'liberty';
}

/** @param {string} basemapId */
export function getBasemapStyle(basemapId) {
  return OPENFREEMAP_STYLES[basemapId] || OPENFREEMAP_STYLES.liberty;
}
