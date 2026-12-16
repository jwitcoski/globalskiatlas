/**
 * Ski resort map – OpenFreeMap + Planetiler PMTiles.
 * Data: ski_areas_analyzed / ski_areas / pistes / lifts from PMTiles; resort detail at z12+.
 */
import { config } from './map-config.js';
import { createMapLibre } from './map-core.js?v=4';
import { getBasemapStyle, getSavedBasemapId } from './basemap-options.js';
import {
  addSkiPmtilesToMap,
  ATLAS_COLORS,
  ensureBoundaryLayersOnBottom,
  fetchSkiAreaCatalog,
  restoreSkiPmtilesAfterStyleChange
} from './pmtiles-core.js?v=bound4';
import {
  getProp, escapeHtml, resortDisplayName, ENGLISH_NAME_KEYS,
  NAME_KEYS, COUNTRY_KEYS, STATE_KEYS,
  foldDiacritics,
  SKIABLE_TERRAIN_ACRES_KEYS,
  SKIABLE_TERRAIN_HA_KEYS,
  formatSkiableTerrain,
  COLOR_BY_KEYS
} from './utils.js';
import {
  getMapSizeTier,
  getMapTierColorForProps,
  MAP_TIER_LEGEND,
  MAP_TIER_COLORS,
  MAP_NOT_DOWNHILL_COLOR,
  RESORT_ICON_MIN_ZOOM,
  SMALL_MARKER_MIN_ZOOM,
  MEDIUM_MARKER_MIN_ZOOM,
  CIRCLE_STROKE_COLOR,
  CIRCLE_STROKE_WIDTH,
  SELECTED_STROKE_COLOR,
  SELECTED_STROKE_WIDTH,
  CIRCLE_RADIUS,
  CIRCLE_OPACITY,
  CIRCLE_LAYER_MINZOOM
} from './resort-categories.js?v=ramp1';
import {
  hillSvg,
  mountainSvg,
  largeMountainsSvg,
  megaMountainsSvg,
  getIconId,
  addResortIconImages
} from './resort-tier-icons.js';
import { initSkiFeaturePopups } from './ski-feature-popups.js?v=15';
import {
  buildResortPopupHtml,
  buildResortPopupActions,
  buildResortHoverHtml,
  buildResortStatsIndex,
  initResortPopupScopeSwitcher,
  bindResortDetailsLinks,
  } from './ski-resort-popups.js?v=11';
import {
  ADMIN1_FILL,
  ADMIN1_SOURCE,
  addAdmin1InteractiveLayer,
  addAdminRegionOverlay,
  fetchAdminBoundary,
  findReadyRegionRow,
  fitFeatures,
  fitMapToAdminExtent,
  fitMapToBbox,
  loadCountryAdmin1Features,
  resortInRegion
} from './admin-region.js';
import {
  admin1EntityFromProps,
  buildAdmin1StatsHtml,
} from './clay/region-state-stats.js';
import { loadSkiAreasAnalyzed } from './geoparquet-browser.js';
import {
  fetchPlayableCatalog,
  matchPlayableResort,
  playableHrefFromPath,
  fetchClayCatalog,
  clayHomeHrefForWsId,
} from './playable-match.js';
import {
  loadPassAffiliations,
  passesForId,
  matchesResort,
  tierPassFilter,
  filterTokensForId,
  pmtilesResortFilter,
  placePassFilterNear,
  onPassFilterChange
} from './pass-filter.js';

const {
  LIFTS_MIN_ZOOM,
  PISTES_MIN_ZOOM
} = config;

function selectedStroke(normalColor, normalWidth) {
  return {
    'circle-stroke-color': [
      'case',
      ['boolean', ['feature-state', 'selected'], false], SELECTED_STROKE_COLOR,
      normalColor
    ],
    'circle-stroke-width': [
      'case',
      ['boolean', ['feature-state', 'selected'], false], SELECTED_STROKE_WIDTH,
      normalWidth
    ]
  };
}

function circlePaintFor(playableMode, tier) {
  const playableStroke = playableMode
    ? ['case', ['==', ['get', '_playable'], 1], '#0d9488', CIRCLE_STROKE_COLOR]
    : CIRCLE_STROKE_COLOR;
  return {
    'circle-color': ['get', '_color'],
    'circle-opacity': CIRCLE_OPACITY[tier],
    'circle-radius': CIRCLE_RADIUS[tier],
    ...selectedStroke(playableStroke, CIRCLE_STROKE_WIDTH)
  };
}

function wikiDisplayName(p) {
  if (!p) return '';
  const en = (p.englishName != null && p.englishName !== '') ? String(p.englishName).trim() : '';
  const ti = (p.title != null && p.title !== '') ? String(p.title).trim() : '';
  if (en && ti && en !== ti) return en + ' (' + ti + ')';
  return en || ti || '';
}

// ── Popup HTML (see ski-resort-popups.js for charts + fun facts) ─────────────

const OLYMPIC_HOSTS = [
  { name: 'Milan',              lat: 45.4642, lon: 9.19   },
  { name: "Cortina d'Ampezzo", lat: 46.5369, lon: 12.1356 }
];

/** Mobile /mainmap: PMTiles dots only — no full ski_areas_analyzed.geojson. */
export function isMobileMapLight(mql = globalThis.matchMedia) {
  try {
    return Boolean(mql?.("(max-width: 1024px), (pointer: coarse)")?.matches);
  } catch {
    return false;
  }
}

const mobileMapLight = isMobileMapLight();

const SKI_PMTILES_OPTIONS = {
  liftsWidth: 2,
  pistesWidth: 3,
  // Desktop keeps custom tier icons from the GeoJSON catalog; mobile uses overview PMTiles points.
  includeAnalyzedPoints: mobileMapLight
};

async function addResortMarkerLayers(map, resortFeatures) {
  resortFeatures.forEach((f, i) => { if (f.id == null) f.id = i + 1; });
  const data = { type: 'FeatureCollection', features: resortFeatures };
  if (!map.getSource('ski-resorts')) {
    map.addSource('ski-resorts', { type: 'geojson', data });
  } else {
    map.getSource('ski-resorts').setData(data);
  }

  const circleLayerDefs = [
    { id: 'ski-small-circles', tier: 'small' },
    { id: 'ski-medium-circles', tier: 'medium' },
    { id: 'ski-large-circles', tier: 'large' },
    { id: 'ski-mega-circles', tier: 'mega' }
  ];

  for (const def of circleLayerDefs) {
    if (map.getLayer(def.id)) continue;
    map.addLayer({
      id: def.id,
      type: 'circle',
      source: 'ski-resorts',
      filter: tierPassFilter(def.tier),
      minzoom: CIRCLE_LAYER_MINZOOM[def.tier],
      maxzoom: RESORT_ICON_MIN_ZOOM,
      paint: circlePaintFor(!!map._skiPlayableMode, def.tier)
    });
  }

  if (!map.getLayer('ski-resort-selected')) {
    map.addLayer({
      id: 'ski-resort-selected',
      type: 'circle',
      source: 'ski-resorts',
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 10, 8, 16, 12, 22],
        'circle-color': 'rgba(0,0,0,0)',
        'circle-stroke-color': '#ea580c',
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 4, 0]
      }
    });
  }

  await addResortIconImages(map);

  for (const tier of ['small', 'medium', 'large', 'mega']) {
    const id = `ski-icons-${tier}`;
    if (map.getLayer(id)) continue;
    const allowOverlap = tier === 'large' || tier === 'mega';
    map.addLayer({
      id,
      type: 'symbol',
      source: 'ski-resorts',
      minzoom: RESORT_ICON_MIN_ZOOM,
      filter: tierPassFilter(tier),
      layout: {
        'icon-image': ['get', '_icon'],
        'icon-size': 1,
        'icon-allow-overlap': allowOverlap,
        'icon-ignore-placement': allowOverlap,
        'icon-anchor': 'center'
      },
      paint: {
        'icon-halo-color': SELECTED_STROKE_COLOR,
        'icon-halo-width': ['case', ['boolean', ['feature-state', 'selected'], false], 6, 0]
      }
    });
  }

  ensureBoundaryLayersOnBottom(map);
  if (map.getLayer('ski-resort-selected')) map.moveLayer('ski-resort-selected');
}

const RESORT_TIERS = ['small', 'medium', 'large', 'mega'];

function syncResortPassFilters(map) {
  if (!map || typeof map.getLayer !== 'function' || map.__destroyed) return;
  try {
    for (const tier of RESORT_TIERS) {
      const filter = tierPassFilter(tier);
      const circleId = `ski-${tier}-circles`;
      const iconId = `ski-icons-${tier}`;
      if (map.getLayer(circleId)) map.setFilter(circleId, filter);
      if (map.getLayer(iconId)) map.setFilter(iconId, filter);
    }
    const pmtilesFilter = pmtilesResortFilter();
    for (const id of ['ski-areas-analyzed', 'ski-areas-point']) {
      if (map.getLayer(id)) map.setFilter(id, pmtilesFilter);
    }
  } catch { /* map already removed */ }
}

// ── Main export ────────────────────────────────────────────────────────────
function loadMs(t0) {
  return Math.round(performance.now() - t0);
}

export async function initSkiResortMap(options = {}) {
  const tInit = performance.now();
  const includeRoadTripButton = !!options.includeRoadTripButton;
  const tripAddOnly = !!options.tripAddOnly;
  const containerId = options.containerId || 'map';
  const region = options.region || null;
  const noControl = !!options.noControl;
  const skipOlympics = !!options.skipOlympics || !!region;
  const onPlayablePick = typeof options.onPlayablePick === 'function' ? options.onPlayablePick : null;
  const wantPlayableDotsOnly = !!options.playableDotsOnly;
  const initialQ = new URLSearchParams(location.search).get('q');
  // Mobile skips the multi-MB GeoJSON unless search deep-link needs it; focus loads later.
  const catalogEager = !mobileMapLight || Boolean(initialQ);
  let catalogLoaded = catalogEager;
  const catalogP = catalogEager
    ? fetchSkiAreaCatalog().catch((e) => {
        console.warn('[ski-resort-map-ml] catalog load failed:', e);
        return [];
      })
    : Promise.resolve([]);
  const playableP = options.playableResorts
    ? Promise.resolve(options.playableResorts)
    : fetchPlayableCatalog().catch((e) => {
      console.warn('[ski-resort-map-ml] playable catalog failed:', e);
      return [];
    });
  const clayP = fetchClayCatalog().catch(() => []);
  const wikiP = fetch('/api/wiki/index', { cache: 'no-store' })
    .then((wikiResp) => (wikiResp.ok ? wikiResp.json() : { pages: [] }))
    .then((wikiData) => (wikiData.pages || []).filter((p) => {
      const pt = p.pageType || '';
      return pt !== 'country' && pt !== 'state' && pt !== 'continent';
    }))
    .catch(() => []);

  const tMap = performance.now();
  const [{ map }, rows] = await Promise.all([
    createMapLibre({
      containerId,
      style: getBasemapStyle(getSavedBasemapId()),
      noControl,
      center: options.center,
      zoom: options.zoom,
      minZoom: region ? 0.5 : options.minZoom,
      maxZoom: options.maxZoom
    }),
    catalogP,
    loadPassAffiliations()
  ]);
  console.log('[ski-map] style+catalog', loadMs(tMap) + 'ms', rows.length, 'rows');
  globalThis.__gsaMapLoad = Object.assign(globalThis.__gsaMapLoad || {}, { styleAndCatalogMs: loadMs(tMap), rows: rows.length });

  let gameResorts = options.playableResorts || [];
  if (wantPlayableDotsOnly && !options.playableResorts) {
    gameResorts = await playableP;
  }
  let clayResorts = [];
  let wikiPages = [];
  let playableMode = !!(gameResorts.length && onPlayablePick);
  let playableDotsOnly = wantPlayableDotsOnly && gameResorts.length > 0;

  map._skiPlayableMode = playableMode;
  await addSkiPmtilesToMap(map, SKI_PMTILES_OPTIONS);

  let adminGeometry = null;
  if (region) {
    try {
      adminGeometry = await fetchAdminBoundary(region);
    } catch (e) {
      console.warn('[ski-resort-map-ml] admin boundary failed:', e);
    }
  }

  const olympicRingsSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 30" width="36" height="18" style="display:block"><circle cx="12" cy="15" r="6" fill="none" stroke="#0081C8" stroke-width="2"/><circle cx="30" cy="15" r="6" fill="none" stroke="#000" stroke-width="2"/><circle cx="48" cy="15" r="6" fill="none" stroke="#EE334E" stroke-width="2"/><circle cx="21" cy="21" r="6" fill="none" stroke="#FCB131" stroke-width="2"/><circle cx="39" cy="21" r="6" fill="none" stroke="#00A651" stroke-width="2"/></svg>';
  if (!skipOlympics) {
    OLYMPIC_HOSTS.forEach((host) => {
      const el = document.createElement('div');
      el.className = 'olympic-rings-marker';
      el.style.cssText = 'background:#fff;border-radius:50%;padding:2px;box-shadow:0 1px 4px rgba(0,0,0,0.3);line-height:0;cursor:default;';
      el.innerHTML = olympicRingsSvg;
      new maplibregl.Marker({ element: el })
        .setLngLat([host.lon, host.lat])
        .setPopup(new maplibregl.Popup({ closeButton: false, offset: [0, -12] }).setHTML(`${host.name} – Milan–Cortina 2026`))
        .addTo(map);
    });
  }

  let wikiByKey = new Map();

  function wikiLookupKey(country, state, name) {
    return `${country}\0${state}\0${name}`;
  }

  function indexWikiPages() {
    wikiByKey = new Map();
    for (const p of wikiPages) {
      const pState = (p.state != null && p.state !== '') ? String(p.state).trim() : '';
      const pCountry = (p.country != null && p.country !== '') ? String(p.country).trim() : '';
      const pTitle = (p.title != null && p.title !== '') ? String(p.title).trim() : '';
      const pEn = (p.englishName != null && p.englishName !== '') ? String(p.englishName).trim() : '';
      if (pTitle) wikiByKey.set(wikiLookupKey(pCountry, pState, pTitle), p);
      if (pEn && pEn !== pTitle) wikiByKey.set(wikiLookupKey(pCountry, pState, pEn), p);
    }
  }

  function findWikiPage(properties) {
    const name = getProp(properties, NAME_KEYS);
    if (name == null || String(name).trim() === '') return null;
    const nameTrim = String(name).trim();
    const state = getProp(properties, STATE_KEYS);
    const stateTrim = state != null && state !== '' ? String(state).trim() : '';
    const country = getProp(properties, COUNTRY_KEYS);
    const countryTrim = country != null && country !== '' ? String(country).trim() : '';
    return wikiByKey.get(wikiLookupKey(countryTrim, stateTrim, nameTrim)) || null;
  }

  let resortStatsIndex = { byKey: new Map() };

  function resortPopupOptions(properties, wikiPage, playablePath) {
    return {
      includeRoadTripButton,
      wikiPage,
      statsIndex: resortStatsIndex,
      escapeHtml,
      playableHref: playablePath ? playableHrefFromPath(playablePath) : '',
      clayHomeHref: clayHomeHrefForWsId(properties?.winter_sports_id, clayResorts),
      headerActions: true
    };
  }

  function makeResortPopup(properties, latlng, wikiPage, playablePath) {
    return buildResortPopupHtml(
      properties,
      latlng,
      resortPopupOptions(properties, wikiPage, playablePath)
    );
  }

  const searchResorts = [];
  const resortFeatures = [];

  function passesForProps(properties) {
    const ws = properties?.winter_sports_id ?? properties?.osm_id ?? "";
    return passesForId(ws);
  }

  function rebuildResortData() {
    const tRebuild = performance.now();
    searchResorts.length = 0;
    resortFeatures.length = 0;
    playableDotsOnly = wantPlayableDotsOnly && gameResorts.length > 0;
    playableMode = !!(gameResorts.length && onPlayablePick);
    const hasWiki = wikiPages.length > 0;
    const hasPlayable = gameResorts.length > 0;
    if (hasWiki) {
      resortStatsIndex = buildResortStatsIndex(rows, (p) => {
        const wp = findWikiPage(p);
        return wp ? wikiDisplayName(wp) : (resortDisplayName(p) || getProp(p, NAME_KEYS) || '');
      });
    }
    rows.forEach(({ geometry, properties }) => {
    if (!geometry || geometry.type !== 'Point') return;
    const [lon, lat] = geometry.coordinates;
    if (region && !resortInRegion(properties, adminGeometry, lon, lat, region)) return;
    const tier    = getMapSizeTier(properties);
    const color   = getMapTierColorForProps(properties);
    const name    = getProp(properties, NAME_KEYS);
    const country = getProp(properties, COUNTRY_KEYS);
    const trails  = getProp(properties, COLOR_BY_KEYS);
    const trailsNum = trails != null && trails !== '' ? Number(trails) : 0;
    const countryDisp = country ? (String(country).match(/^united states/i) ? 'USA' : String(country).trim()) : '';
    const terrainStr = formatSkiableTerrain(getProp(properties, SKIABLE_TERRAIN_ACRES_KEYS), getProp(properties, SKIABLE_TERRAIN_HA_KEYS));
    const terrainDisp = terrainStr ? 'Skiable Terrain ' + terrainStr : null;

    const wikiPage   = hasWiki ? findWikiPage(properties) : null;
    const displayStr = wikiPage ? wikiDisplayName(wikiPage) : (resortDisplayName(properties) || (name ? String(name).trim() : ''));
    const en         = wikiPage ? (wikiPage.englishName || '') : (getProp(properties, ENGLISH_NAME_KEYS) || '');
    const passes = passesForProps(properties);
    const searchText = [displayStr, en, wikiPage ? wikiPage.title : '', passes.join(' ')].filter(Boolean).join(' ').trim() || displayStr;
    const latlng = { lat, lng: lon };
    const playable = hasPlayable ? matchPlayableResort(lon, lat, displayStr || name, properties, gameResorts) : null;
    if (playableDotsOnly && !playable) return;

    resortFeatures.push({
      type: 'Feature',
      geometry,
      properties: {
        _tier: tier,
        _color: color,
        _icon: getIconId(tier, color),
        _name: displayStr || (name ? String(name).trim() : ''),
        _country: countryDisp,
        _trails: Number.isNaN(trailsNum) ? 0 : trailsNum,
        _terrain: terrainDisp || '',
        _playable: playable ? 1 : 0,
        _playablePath: playable ? String(playable.path) : '',
        _filter: filterTokensForId(properties?.winter_sports_id ?? properties?.osm_id),
        _propsJson: JSON.stringify(properties)
      }
    });

    if (name) {
      searchResorts.push({
        name: displayStr,
        searchText,
        latlng,
        country: country ? String(country).trim() : '',
        properties,
        wikiPage,
        playablePath: playable ? String(playable.path) : '',
        passes,
        winterSportsId: String(properties?.winter_sports_id ?? properties?.osm_id ?? '')
      });
    }
  });

  if (playableDotsOnly) {
    const seenPaths = new Set();
    const uniqueFeatures = [];
    for (const f of resortFeatures) {
      const path = f.properties._playablePath;
      if (path) {
        if (seenPaths.has(path)) continue;
        seenPaths.add(path);
      }
      uniqueFeatures.push(f);
    }
    resortFeatures.length = 0;
    resortFeatures.push(...uniqueFeatures);

    const uniqueSearch = [];
    const seenSearch = new Set();
    for (const r of searchResorts) {
      if (!r.playablePath || seenSearch.has(r.playablePath)) continue;
      seenSearch.add(r.playablePath);
      uniqueSearch.push(r);
    }
    searchResorts.length = 0;
    searchResorts.push(...uniqueSearch);

    for (const r of gameResorts) {
      const path = String(r.path || '');
      if (!path || seenPaths.has(path)) continue;
      const lon = Number(r.lon);
      const lat = Number(r.lat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      seenPaths.add(path);
      const properties = {
        name: r.name,
        country: r.country,
        osm_id: r.winter_sports_id || r.id
      };
      const tier = getMapSizeTier(properties);
      const color = getMapTierColorForProps(properties);
      const displayStr = String(r.name || r.id || 'Ski area');
      const passes = passesForProps(properties);
      const country = r.country ? String(r.country).trim() : '';
      const countryDisp = country.match(/^united states/i) ? 'USA' : country;
      const latlng = { lat, lng: lon };
      resortFeatures.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat] },
        properties: {
          _tier: tier,
          _color: color,
          _icon: getIconId(tier, color),
          _name: displayStr,
          _country: countryDisp,
          _trails: 0,
          _terrain: '',
          _playable: 1,
          _playablePath: path,
          _filter: filterTokensForId(properties?.winter_sports_id ?? properties?.osm_id),
          _propsJson: JSON.stringify(properties)
        }
      });
      searchResorts.push({
        name: displayStr,
        searchText: [displayStr, r.location, country, passes.join(' ')].filter(Boolean).join(' '),
        latlng,
        country,
        properties,
        wikiPage: null,
        playablePath: path,
        passes,
        winterSportsId: String(properties?.winter_sports_id ?? properties?.osm_id ?? '')
      });
    }
  }
    console.log('[ski-map] rebuild', Math.round(performance.now() - tRebuild) + 'ms', {
      features: resortFeatures.length,
      wiki: wikiPages.length,
      playable: gameResorts.length
    });
  }

  rebuildResortData();
  const searchBoxEarly = document.getElementById('searchBox');
  if (searchResorts.length && searchBoxEarly) searchBoxEarly.style.display = 'block';

  // ── Legend ───────────────────────────────────────────────────────────────
  const legendEl = options.legendEl || document.getElementById('legend') || document.getElementById('resort-map-legend');
  if (legendEl) {
    legendEl.style.display = 'block';
    const legendHtml =
      '<h3>Resort size</h3>' +
      `<div class="legend-row"><span class="legend-mountain-icon">${hillSvg(MAP_TIER_COLORS.small, 20, 14)}</span> ${MAP_TIER_LEGEND.small}</div>` +
      `<div class="legend-row"><span class="legend-mountain-icon">${mountainSvg(MAP_TIER_COLORS.medium, 22, 15)}</span> ${MAP_TIER_LEGEND.medium}</div>` +
      `<div class="legend-row"><span class="legend-mountain-icon">${largeMountainsSvg(MAP_TIER_COLORS.large, 24, 16)}</span> ${MAP_TIER_LEGEND.large}</div>` +
      `<div class="legend-row"><span class="legend-mountain-icon">${megaMountainsSvg(MAP_TIER_COLORS.mega, 26, 16)}</span> ${MAP_TIER_LEGEND.mega}</div>` +
      `<div class="legend-row"><span class="legend-mountain-icon">${hillSvg(MAP_NOT_DOWNHILL_COLOR, 18, 12)}</span> Grey = not a downhill ski resort</div>` +
      `<div class="legend-row" style="margin-top:8px;font-size:11px;color:#64748b">Circles below zoom ${RESORT_ICON_MIN_ZOOM}; mountain icons at zoom ${RESORT_ICON_MIN_ZOOM}+. ${MAP_TIER_LEGEND.small} from zoom ${SMALL_MARKER_MIN_ZOOM}+. Medium from zoom ${MEDIUM_MARKER_MIN_ZOOM}+.</div>` +
      (playableDotsOnly
        ? '<div class="legend-row" style="margin-top:8px"><span class="legend-swatch" style="background:#0d9488;border:2px solid #0d9488;border-radius:50%"></span> Markers = mountains with playable 3D terrain (click to ski)</div>'
        : playableMode
        ? '<div class="legend-row" style="margin-top:8px"><span class="legend-swatch" style="background:#0d9488;border:2px solid #0d9488;border-radius:50%"></span> Teal ring = playable in Ski Game (click to ski)</div>'
        : '') +
      (region?.pageType === 'country'
        ? '<div class="legend-row" style="margin-top:8px;font-size:11px;color:#64748b">Click a state or province for ski stats. Resorts are shown for context.</div>'
        : region
        ? '<div class="legend-row" style="margin-top:8px;font-size:11px;color:#64748b">Click a resort for details. Zoom in for trails and lifts.</div>'
        : (
          '<h3 style="margin-top:10px">Resort boundary (zoom 8+)</h3>' +
          `<div class="legend-row"><span class="legend-line" style="background:${ATLAS_COLORS.boundaryOutline};height:2px;border-top:2px dashed ${ATLAS_COLORS.boundaryOutline}"></span> Dashed outline = ski area boundary</div>` +
          `<div class="legend-row" style="font-size:11px;color:#64748b">Tan lines at zoom 12+ = elevation contours (where available)</div>` +
          '<h3 style="margin-top:10px">Pistes (zoom 10+)</h3>' +
          `<div class="legend-row"><span class="legend-line" style="background:${ATLAS_COLORS.pisteEasy}"></span> Green = easy / novice</div>` +
          `<div class="legend-row"><span class="legend-line" style="background:${ATLAS_COLORS.pisteIntermediate}"></span> Blue = intermediate</div>` +
          `<div class="legend-row"><span class="legend-line" style="background:${ATLAS_COLORS.pisteAdvanced}"></span> Black = advanced</div>` +
          `<div class="legend-row"><span class="legend-line" style="background:${ATLAS_COLORS.pisteExpert}"></span> Red = expert</div>` +
          `<div class="legend-row"><span class="legend-line" style="background:${ATLAS_COLORS.lift}"></span> Orange = lifts</div>`
        ));
    if (legendEl.closest('details')) {
      legendEl.innerHTML = legendHtml;
    } else {
      const startOpen = !matchMedia('(max-width: 1024px), (pointer: coarse)').matches;
      legendEl.innerHTML =
        `<details class="legend-fold"${startOpen ? ' open' : ''}>` +
        '<summary>Legend</summary>' +
        `<div class="legend-fold-body">${legendHtml}</div></details>`;
    }
  }

  // ── Resort dots + icon symbols (single GeoJSON source, aligned coordinates) ─
  const catalogRow = region?.pageId ? await findReadyRegionRow(region.pageId) : null;
  const catalogBbox = catalogRow?.bbox || null;
  const isCountryRegion = region?.pageType === 'country';
  let admin1Collection = { type: 'FeatureCollection', features: [] };

  if (adminGeometry) {
    addAdminRegionOverlay(map, adminGeometry);
    map._gsaAdminGeometry = adminGeometry;
  }
  map._gsaFitAdmin = () => {
    if (catalogBbox) fitMapToBbox(map, catalogBbox);
    else if (adminGeometry) fitMapToAdminExtent(map, adminGeometry);
    else fitFeatures(map, resortFeatures);
  };
  const tDots = performance.now();
  if (!mobileMapLight) {
    await addResortMarkerLayers(map, resortFeatures);
  }
  syncResortPassFilters(map);
  console.log('[ski-map] first dots', loadMs(tInit) + 'ms from init,', loadMs(tDots) + 'ms addLayer,', mobileMapLight ? 'pmtiles' : resortFeatures.length, 'features');
  globalThis.__gsaMapLoad = Object.assign(globalThis.__gsaMapLoad || {}, {
    firstDotsFromInitMs: loadMs(tInit),
    addLayerMs: loadMs(tDots),
    features: resortFeatures.length,
    mobileMapLight
  });

  function applyCirclePaint() {
    map._skiPlayableMode = playableMode;
    for (const tier of ['small', 'medium', 'large', 'mega']) {
      const id = `ski-${tier}-circles`;
      if (!map.getLayer(id)) continue;
      const paint = circlePaintFor(playableMode, tier);
      map.setPaintProperty(id, 'circle-color', paint['circle-color']);
      map.setPaintProperty(id, 'circle-stroke-color', paint['circle-stroke-color']);
      map.setPaintProperty(id, 'circle-stroke-width', paint['circle-stroke-width']);
      map.setPaintProperty(id, 'circle-opacity', paint['circle-opacity']);
      map.setPaintProperty(id, 'circle-radius', paint['circle-radius']);
    }
  }

  function runEnrich([g, c, w]) {
    const tEnrich = performance.now();
    gameResorts = g || [];
    clayResorts = c || [];
    wikiPages = w || [];
    indexWikiPages();
    const needRebuild = wantPlayableDotsOnly || !!onPlayablePick;
    if (needRebuild) {
      rebuildResortData();
      if (!mobileMapLight) {
        applyCirclePaint();
        addResortMarkerLayers(map, resortFeatures);
      }
    } else {
      for (const r of searchResorts) {
        const wp = findWikiPage(r.properties);
        if (!wp) continue;
        r.wikiPage = wp;
        r.name = wikiDisplayName(wp) || r.name;
        const en = wp.englishName || '';
        r.searchText = [r.name, en, wp.title].filter(Boolean).join(' ').trim() || r.name;
      }
      resortStatsIndex = buildResortStatsIndex(rows, (p) => {
        const wp = findWikiPage(p);
        return wp ? wikiDisplayName(wp) : (resortDisplayName(p) || getProp(p, NAME_KEYS) || '');
      });
    }
    initResortPopupScopeSwitcher(resortStatsIndex, escapeHtml);
    const searchBoxEl = document.getElementById('searchBox');
    if (searchResorts.length && searchBoxEl) searchBoxEl.style.display = 'block';
    console.log('[ski-map] enrich', loadMs(tInit) + 'ms from init,', Math.round(performance.now() - tEnrich) + 'ms work', {
      playable: gameResorts.length,
      clay: clayResorts.length,
      wiki: wikiPages.length,
      rebuild: needRebuild
    });
    globalThis.__gsaMapLoad = Object.assign(globalThis.__gsaMapLoad || {}, {
      enrichFromInitMs: loadMs(tInit),
      enrichWorkMs: Math.round(performance.now() - tEnrich),
      playable: gameResorts.length,
      clay: clayResorts.length,
      wiki: wikiPages.length
    });
  }

  // Yield so the first dots / search / caller (basemap switcher) paint before wiki matching.
  const extrasP = Promise.all([playableP, clayP, wikiP]);
  setTimeout(() => {
    extrasP.then(runEnrich);
  }, 0);

  if (isCountryRegion) {
    try {
      admin1Collection = await loadCountryAdmin1Features(region.country || region.title);
      addAdmin1InteractiveLayer(map, admin1Collection);
    } catch (err) {
      console.warn('[ski-resort-map-ml] admin-1 layer failed', err);
    }
  }
  map._gsaFitAdmin();

  const mapEl = map.getContainer();
  const resortPanel = document.createElement('section');
  resortPanel.className = 'clay-entity-panel clay-entity-panel--resort';
  resortPanel.hidden = true;
  resortPanel.setAttribute('aria-live', 'polite');
  mapEl.appendChild(resortPanel);

  const vtTipEl = document.createElement('div');
  vtTipEl.id = 'vt-tooltip';
  document.body.appendChild(vtTipEl);

  function showVtTip(point, html) {
    vtTipEl.innerHTML = html;
    vtTipEl.style.display = 'block';
    vtTipEl.style.left = (point.x + 14) + 'px';
    vtTipEl.style.top  = (point.y - 36) + 'px';
  }
  function hideVtTip() { vtTipEl.style.display = 'none'; }

  let selectedResortId = null;
  let featurePopupApi = null;

  function selectResortFeature(feat) {
    if (selectedResortId != null) {
      try { map.setFeatureState({ source: 'ski-resorts', id: selectedResortId }, { selected: false }); } catch (_) { /* style swap */ }
    }
    selectedResortId = feat && feat.id != null ? feat.id : null;
    if (selectedResortId != null) {
      try { map.setFeatureState({ source: 'ski-resorts', id: selectedResortId }, { selected: true }); } catch (_) { /* style swap */ }
    }
  }

  function hideResortPanel() {
    selectResortFeature(null);
    document.querySelector('.map-wrapper')?.classList.remove('resort-open');
    resortPanel.hidden = true;
    resortPanel.classList.remove('clay-entity-panel--admin1');
    resortPanel.classList.add('clay-entity-panel--resort');
    resortPanel.innerHTML = '';
  }

  function collapseLegendOnSmallScreen() {
    const compact = matchMedia('(max-width: 1024px), (pointer: coarse)').matches;
    document.querySelector('.map-wrapper')?.classList.toggle('resort-open', compact);
    if (!compact) return;
    document.querySelectorAll('.map-legend .legend-fold, #legend .legend-fold').forEach((el) => {
      el.open = false;
    });
  }

  let tripPopup = null;
  function entityPanelHeader(actions = '') {
    return (
      `<div class="clay-entity-header">` +
      `<div class="clay-entity-header-actions">${actions}</div>` +
      `<button type="button" class="clay-entity-close" data-clay-entity-close aria-label="Close details">&times;</button>` +
      `</div>`
    );
  }

  function showTripAdd(lngLat, name, country) {
    hideResortPanel();
    featurePopupApi?.closePopup();
    const label = escapeHtml(String(name || 'Stop'));
    const rc = country ? escapeHtml(String(country)) : '';
    const lat = Number(lngLat?.lat);
    const lng = Number(lngLat?.lng);
    if (!tripPopup) {
      tripPopup = new maplibregl.Popup({ closeButton: true, maxWidth: '240px', className: 'rtp-add-popup' });
    }
    tripPopup
      .setLngLat(lngLat)
      .setHTML(
        `<div class="rtp-stop-popup"><strong>${label}</strong>` +
        `<button type="button" class="rtp-add-btn" data-resort-name="${label}" data-resort-lat="${lat}" data-resort-lon="${lng}" data-resort-country="${rc}">Add to trip</button></div>`
      )
      .addTo(map);
  }

  function showResortPopup(_lngLat, props, extras = {}) {
    let properties = extras.properties || {};
    if (!extras.properties) {
      try { properties = JSON.parse(props._propsJson || '{}'); } catch (_) { /* ignore */ }
    }
    const latlng = extras.latlng || { lat: _lngLat?.lat, lng: _lngLat?.lng };
    if (tripAddOnly) {
      const name = extras.name || props._name || getProp(properties, NAME_KEYS);
      showTripAdd(latlng, name, getProp(properties, COUNTRY_KEYS));
      return;
    }
    featurePopupApi?.closePopup();
    tripPopup?.remove();
    hideVtTip();
    const wikiPage = extras.wikiPage !== undefined ? extras.wikiPage : findWikiPage(properties);
    let playablePath = extras.playablePath !== undefined ? extras.playablePath : props._playablePath;
    if (!playablePath && gameResorts.length) {
      const hit = matchPlayableResort(latlng.lng, latlng.lat, props._name || getProp(properties, NAME_KEYS), properties, gameResorts);
      playablePath = hit?.path ? String(hit.path) : '';
    }
    resortPanel.classList.remove('clay-entity-panel--admin1');
    resortPanel.classList.add('clay-entity-panel--resort');
    const headerActions = buildResortPopupActions(
      properties,
      latlng,
      resortPopupOptions(properties, wikiPage, playablePath)
    );
    resortPanel.innerHTML =
      entityPanelHeader(headerActions) +
      makeResortPopup(properties, latlng, wikiPage, playablePath);
    resortPanel.hidden = false;
    collapseLegendOnSmallScreen();
  }

  function focusResortOnMap(latlng) {
    const lng = Number(latlng?.lng);
    const lat = Number(latlng?.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    map.flyTo({
      center: [lng, lat],
      zoom: Math.max(map.getZoom(), 14),
      duration: 500
    });
  }

  let parquetRows = null;
  let parquetReady = false;
  let hoveredAdmin1 = null;

  function showAdmin1Panel(props) {
    featurePopupApi?.closePopup();
    tripPopup?.remove();
    hideVtTip();
    const entity = admin1EntityFromProps(props);
    resortPanel.classList.remove('clay-entity-panel--resort');
    resortPanel.classList.add('clay-entity-panel--admin1');
    resortPanel.innerHTML =
      entityPanelHeader() +
      buildAdmin1StatsHtml(entity, parquetRows, parquetReady);
    resortPanel.hidden = false;
    collapseLegendOnSmallScreen();
    resortPanel._gsaAdmin1Entity = entity;
  }

  if (isCountryRegion) {
    loadSkiAreasAnalyzed()
      .then((rows) => {
        parquetRows = rows;
        parquetReady = true;
        if (!resortPanel.hidden && resortPanel._gsaAdmin1Entity) {
          showAdmin1Panel(resortPanel._gsaAdmin1Entity);
        }
      })
      .catch((err) => console.warn('[ski-resort-map-ml] parquet failed', err));
  }

  resortPanel.addEventListener('click', (e) => {
    if (e.target.closest('[data-clay-entity-close]')) hideResortPanel();
  });

  if (isCountryRegion) {
    map.on('mouseenter', ADMIN1_FILL, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mousemove', ADMIN1_FILL, (e) => {
      if (!e.features.length) return;
      const feat = e.features[0];
      if (hoveredAdmin1 != null && hoveredAdmin1 !== feat.id) {
        map.setFeatureState({ source: ADMIN1_SOURCE, id: hoveredAdmin1 }, { hover: false });
      }
      hoveredAdmin1 = feat.id;
      map.setFeatureState({ source: ADMIN1_SOURCE, id: feat.id }, { hover: true });
      const title = feat.properties.title || feat.properties.state || 'State';
      showVtTip(e.point, `<strong>${escapeHtml(title)}</strong><div class="tt-hint">Click for ski stats</div>`);
    });
    map.on('mouseleave', ADMIN1_FILL, () => {
      map.getCanvas().style.cursor = '';
      hideVtTip();
      if (hoveredAdmin1 != null) {
        map.setFeatureState({ source: ADMIN1_SOURCE, id: hoveredAdmin1 }, { hover: false });
        hoveredAdmin1 = null;
      }
    });
    map.on('click', ADMIN1_FILL, (e) => {
      if (!e.features.length) return;
      e.preventDefault();
      showAdmin1Panel(e.features[0].properties);
    });
  }

  let handledResortPointerEvent = null;

  function attachResortLayerEvents(layerIds) {
    if (isCountryRegion) return;
    layerIds.forEach((id) => {
      map.on('mouseenter', id, () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mousemove', id, (e) => {
        if (!e.features.length) return;
        const p = e.features[0].properties;
        let properties = {};
        try { properties = JSON.parse(p._propsJson || '{}'); } catch (_) { /* ignore */ }
        showVtTip(e.point, buildResortHoverHtml(properties, p._name, resortStatsIndex, escapeHtml, {
          circleLayer: id.includes('circles')
        }) + (playableMode && p._playablePath
          ? '<div class="tt-hint">Click to ski this mountain</div>'
          : (p._playablePath ? '<div class="tt-hint">3D ski game available</div>' : '')));
      });
      map.on('mouseleave', id, () => { map.getCanvas().style.cursor = ''; hideVtTip(); });
      map.on('click', id, (e) => {
        if (!e.features.length) return;
        if (handledResortPointerEvent === e.originalEvent) return;
        handledResortPointerEvent = e.originalEvent;
        if (!tripAddOnly) selectResortFeature(e.features[0]);
        const p = e.features[0].properties;
        if (playableMode && p._playablePath && onPlayablePick) {
          onPlayablePick(p._playablePath);
          return;
        }
        const [featLng, featLat] = e.features[0].geometry?.coordinates || [];
        const at = Number.isFinite(featLng) ? { lng: featLng, lat: featLat } : e.lngLat;
        showResortPopup(at, p);
        if (!tripAddOnly && !region) {
          focusResortOnMap(at);
        }
      });
    });
  }

  if (!mobileMapLight) {
    attachResortLayerEvents([
      'ski-small-circles',
      'ski-medium-circles',
      'ski-large-circles',
      'ski-mega-circles'
    ]);
    attachResortLayerEvents(['ski-icons-large', 'ski-icons-mega', 'ski-icons-medium', 'ski-icons-small']);
  } else {
    const analyzedId = 'ski-areas-analyzed';
    map.on('mouseenter', analyzedId, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', analyzedId, () => { map.getCanvas().style.cursor = ''; hideVtTip(); });
    map.on('mousemove', analyzedId, (e) => {
      if (!e.features?.length) return;
      const properties = e.features[0].properties || {};
      const name = getProp(properties, NAME_KEYS) || properties.name || 'Ski area';
      showVtTip(e.point, `<strong>${escapeHtml(String(name))}</strong>`);
    });
    map.on('click', analyzedId, (e) => {
      if (!e.features?.length) return;
      const feat = e.features[0];
      const properties = feat.properties || {};
      const [featLng, featLat] = feat.geometry?.coordinates || [];
      const at = Number.isFinite(featLng) ? { lng: featLng, lat: featLat } : e.lngLat;
      showResortPopup(at, {}, { properties, latlng: at });
      focusResortOnMap(at);
    });
  }

  async function restoreOverlays() {
    await restoreSkiPmtilesAfterStyleChange(map, SKI_PMTILES_OPTIONS);
    if (adminGeometry) addAdminRegionOverlay(map, adminGeometry);
    if (!mobileMapLight) await addResortMarkerLayers(map, resortFeatures);
    applyTripHighlights();
    if (isCountryRegion && admin1Collection.features.length) {
      addAdmin1InteractiveLayer(map, admin1Collection);
    }
    syncResortPassFilters(map);
  }

  document.addEventListener('mousemove', (ev) => {
    if (vtTipEl.style.display !== 'none') {
      vtTipEl.style.left = (ev.clientX + 14) + 'px';
      vtTipEl.style.top  = (ev.clientY - 36) + 'px';
    }
  });

  // ── Search box ────────────────────────────────────────────────────────────
  const searchBox      = document.getElementById('searchBox');
  const searchInput    = document.getElementById('searchInput');
  const searchDropdown = document.getElementById('searchDropdown');
  if (searchBox) searchBox.style.display = 'block';

  const maxSuggestions = 8;
  let selectedIndex = -1, currentMatches = [];

  async function ensureCatalogForSearch() {
    if (catalogLoaded) return;
    catalogLoaded = true;
    try {
      const loaded = await fetchSkiAreaCatalog();
      rows.length = 0;
      rows.push(...(loaded || []));
      rebuildResortData();
    } catch (e) {
      console.warn('[ski-resort-map-ml] deferred catalog failed:', e);
    }
  }

  function renderDropdown(matches) {
    currentMatches = matches.slice(0, maxSuggestions);
    selectedIndex  = -1;
    if (!currentMatches.length) {
      const q = searchInput ? String(searchInput.value || '').trim() : '';
      if (q) {
        searchDropdown.innerHTML = '<div class="search-item search-empty">No matching resorts</div>';
        searchDropdown.classList.add('visible');
      } else {
        searchDropdown.classList.remove('visible');
        searchDropdown.innerHTML = '';
      }
      return;
    }
    searchDropdown.innerHTML = currentMatches.map((r, i) =>
      `<div class="search-item" data-index="${i}">${escapeHtml(r.name)}</div>`
    ).join('');
    searchDropdown.classList.add('visible');
    searchDropdown.querySelectorAll('.search-item').forEach((el, i) =>
      el.addEventListener('click', () => selectMatch(currentMatches[i]))
    );
  }

  function selectMatch(r) {
    searchDropdown.classList.remove('visible');
    searchInput.value = r.name;
    searchInput.blur();
    if (playableMode && r.playablePath && onPlayablePick) {
      onPlayablePick(r.playablePath);
      return;
    }
    showResortPopup(r.latlng, {}, {
      properties: r.properties,
      latlng: r.latlng,
      wikiPage: r.wikiPage,
      playablePath: r.playablePath,
    });
    focusResortOnMap(r.latlng);
  }

  const searchable = (r) => foldDiacritics(r.searchText || r.name).toLowerCase();
  const searchMatches = (q) => searchResorts.filter((r) => searchable(r).includes(q) && matchesResort(r.winterSportsId, r.passes));
  if (searchInput) {
    searchInput.addEventListener('input', async () => {
      await ensureCatalogForSearch();
      renderDropdown(searchMatches(foldDiacritics(searchInput.value).toLowerCase().trim()).slice(0, maxSuggestions));
    });
    searchInput.addEventListener('focus', async () => {
      await ensureCatalogForSearch();
      const q = foldDiacritics(searchInput.value).toLowerCase().trim();
      renderDropdown(q ? searchMatches(q).slice(0, maxSuggestions) : []);
    });
    if (initialQ) {
      searchInput.value = initialQ;
      const needle = foldDiacritics(initialQ).toLowerCase().trim();
      const pick = searchMatches(needle)[0];
      if (pick) selectMatch(pick);
      else renderDropdown(searchMatches(needle).slice(0, maxSuggestions));
    }
    searchInput.addEventListener('keydown', (e) => {
      if (!searchDropdown.classList.contains('visible') || !currentMatches.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedIndex = Math.min(selectedIndex + 1, currentMatches.length - 1);
        searchDropdown.querySelectorAll('.search-item').forEach((el, i) => el.classList.toggle('active', i === selectedIndex));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedIndex = Math.max(selectedIndex - 1, -1);
        searchDropdown.querySelectorAll('.search-item').forEach((el, i) => el.classList.toggle('active', i === selectedIndex));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const pick = selectedIndex >= 0 ? currentMatches[selectedIndex] : currentMatches[0];
        if (pick) selectMatch(pick);
      }
    });
  }
  document.addEventListener('click', (e) => {
    if (searchBox && !searchBox.contains(e.target)) searchDropdown.classList.remove('visible');
  });

  placePassFilterNear(document.getElementById(containerId));
  onPassFilterChange(() => {
    syncResortPassFilters(map);
    if (!searchInput || !searchInput.isConnected || !searchDropdown) return;
    const q = foldDiacritics(searchInput.value || '').toLowerCase().trim();
    if (searchDropdown.classList.contains('visible')) renderDropdown(q ? searchMatches(q).slice(0, maxSuggestions) : []);
  });

  bindResortDetailsLinks();

  let tripHighlightPoints = [];
  const tripHighlightIds = new Set();
  function applyTripHighlights() {
    for (const id of tripHighlightIds) {
      try { map.setFeatureState({ source: 'ski-resorts', id }, { selected: false }); } catch (_) { /* style swap */ }
    }
    tripHighlightIds.clear();
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    for (const f of resortFeatures) {
      const [lng, lat] = f.geometry?.coordinates || [];
      const fname = norm(f.properties?._name);
      const onTrip = tripHighlightPoints.some((p) => {
        const near = Number.isFinite(p.lat) && Number.isFinite(lat)
          && Math.abs(p.lat - lat) < 0.02 && Math.abs(p.lng - lng) < 0.02;
        if (near) return true;
        const pname = norm(p.name);
        return Boolean(fname && pname && (fname === pname || fname.startsWith(pname) || pname.startsWith(fname)));
      });
      if (!onTrip || f.id == null) continue;
      tripHighlightIds.add(f.id);
      try { map.setFeatureState({ source: 'ski-resorts', id: f.id }, { selected: true }); } catch (_) { /* style swap */ }
    }
  }
  function highlightTripResorts(points) {
    tripHighlightPoints = Array.isArray(points) ? points : [];
    applyTripHighlights();
  }

  featurePopupApi = initSkiFeaturePopups(map, {
    escapeHtml,
    tipEl: vtTipEl,
    tripAddOnly,
    onFeatureOpen: () => {
      tripPopup?.remove();
      hideResortPanel();
    }
  });
  initResortPopupScopeSwitcher(resortStatsIndex, escapeHtml);

  console.log('[ski-map] interactive', loadMs(tInit) + 'ms from init');
  globalThis.__gsaMapLoad = Object.assign(globalThis.__gsaMapLoad || {}, { interactiveMs: loadMs(tInit) });
  return { map, searchResorts, escapeHtml, restoreOverlays, highlightTripResorts };
}
