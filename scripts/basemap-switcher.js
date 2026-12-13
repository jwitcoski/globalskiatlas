/**
 * Basemap picker — swaps OpenFreeMap style and re-applies ski overlays.
 */
import { BASEMAP_OPTIONS, getBasemapStyle, getSavedBasemapId, BASEMAP_STORAGE_KEY } from './basemap-options.js';

const STYLE_LOAD_TIMEOUT_MS = 15000;

async function resolveStyle(style) {
  if (typeof style !== 'string') return style;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), STYLE_LOAD_TIMEOUT_MS);
  try {
    const response = await fetch(style, { signal: controller.signal });
    if (!response.ok) throw new Error(`Basemap style request failed: ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function setMapStyle(map, style) {
  const resolvedStyle = await resolveStyle(style);
  return new Promise((resolve, reject) => {
    let timer;
    let pollTimer;
    let finished = false;
    const finish = (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearInterval(pollTimer);
      map.off('style.load', onReady);
      map.off('styledata', onStyleData);
      if (error) reject(error);
      else resolve();
    };
    const onReady = () => finish();
    const checkReady = () => {
      try {
        if (map.isStyleLoaded()) finish();
      } catch (_) { /* style is still being replaced */ }
    };
    const onStyleData = checkReady;

    map.on('style.load', onReady);
    map.on('styledata', onStyleData);
    timer = setTimeout(() => finish(new Error('Basemap style load timed out')), STYLE_LOAD_TIMEOUT_MS);

    try {
      map.setStyle(resolvedStyle);
      pollTimer = setInterval(checkReady, 50);
    } catch (error) {
      finish(error);
    }
  });
}

/**
 * @param {maplibregl.Map} map
 * @param {{ restoreOverlays?: () => Promise<void>|void, containerId?: string }} [options]
 */
export function initBasemapSwitcher(map, options = {}) {
  const container = document.getElementById(options.containerId || 'basemapControl');
  if (!container || !map) return;

  let currentId = getSavedBasemapId();
  let switching = false;

  const label = document.createElement('label');
  label.htmlFor = 'basemapSelect';
  label.textContent = 'Basemap';

  const select = document.createElement('select');
  select.id = 'basemapSelect';
  select.setAttribute('aria-label', 'Choose basemap');

  for (const opt of BASEMAP_OPTIONS) {
    const el = document.createElement('option');
    el.value = opt.id;
    el.textContent = opt.label;
    if (opt.id === currentId) el.selected = true;
    select.appendChild(el);
  }

  container.replaceChildren(label, select);

  select.addEventListener('change', async () => {
    const nextId = select.value;
    if (nextId === currentId || switching) {
      select.value = currentId;
      return;
    }

    switching = true;
    select.disabled = true;
    try {
      await setMapStyle(map, getBasemapStyle(nextId));
      if (options.restoreOverlays) await options.restoreOverlays();
      map.resize();
      try {
        localStorage.setItem(BASEMAP_STORAGE_KEY, nextId);
      } catch (_) { /* ignore */ }
      currentId = nextId;
    } catch (err) {
      console.warn('[basemap-switcher] style change failed:', err);
      try {
        await setMapStyle(map, getBasemapStyle(currentId));
        if (options.restoreOverlays) await options.restoreOverlays();
        map.resize();
      } catch (rollbackError) {
        console.warn('[basemap-switcher] rollback failed:', rollbackError);
      } finally {
        select.value = currentId;
      }
    } finally {
      select.disabled = false;
      switching = false;
    }
  });
}
