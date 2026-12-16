/**
 * Hover tooltips and click popups for ski trails and lifts with comparative stats.
 */
import { SKI_PMTILES_LAYERS } from './pmtiles-core.js';
import {
  aerialwayLabel,
  analyzeFeature,
  diffLabel,
  DIFF_COLORS,
  formatLength,
  formatWidthM,
  getFromOtherTags
} from './ski-feature-utils.js';
import {
  buildViewportStatsIndex,
  compareLift,
  comparePiste,
  ensureSkiFeatureStatsIndex,
  getSkiFeatureStatsIndex,
  isGlobalStatsReady,
  isSkiFeatureStatsLoading
} from './ski-feature-stats.js';
import {
  buildComparisonCharts,
  buildFeatureChartsPanel,
  getDefaultFeatureScope
} from './ski-feature-charts.js';

function tripAddHtml(escapeHtml, name, lngLat, country) {
  const label = escapeHtml(String(name || 'Stop'));
  const rc = country ? escapeHtml(String(country)) : '';
  return `<div class="rtp-stop-popup"><strong>${label}</strong>` +
    `<button type="button" class="rtp-add-btn" data-resort-name="${label}" data-resort-lat="${Number(lngLat?.lat) || 0}" data-resort-lon="${Number(lngLat?.lng) || 0}" data-resort-country="${rc}">Add to trip</button></div>`;
}

function difficultyBadgeHtml(diff, escapeHtml) {
  const color = DIFF_COLORS[diff] || '#64748b';
  const label = diffLabel(diff);
  return `<span class="tt-diff" style="background:${color}"></span>${escapeHtml(label)}`;
}

function pickResortIndex(globalIndex, viewportIndex) {
  if (globalIndex && isGlobalStatsReady(globalIndex)) return globalIndex;
  return viewportIndex || globalIndex;
}

function buildComparisonFacts(meta, globalIndex, viewportIndex, escapeHtml, scope = 'worldwide') {
  if (meta.lengthKm <= 0) return '';
  const isLift = meta.kind === 'lift';
  const globalReady = isGlobalStatsReady(globalIndex);
  const resortIndex = pickResortIndex(globalIndex, viewportIndex);
  if (!globalReady && !resortIndex) return '';

  const index = globalReady ? globalIndex : resortIndex;
  const cmp = isLift
    ? compareLift(meta.lengthKm, meta, index)
    : comparePiste(meta.lengthKm, meta, index);

  const parts = [];
  if (scope === 'state' && cmp?.state) {
    parts.push(`#${cmp.state.rank} of ${cmp.state.total.toLocaleString()} in ${meta.state}`);
  } else if (scope === 'country' && cmp?.country) {
    parts.push(`#${cmp.country.rank} of ${cmp.country.total.toLocaleString()} in ${meta.countryNorm}`);
  } else if (cmp?.global) {
    parts.push(`Longer than ${cmp.global.percentile}% worldwide`);
  }

  if (!isLift && cmp?.diff && meta.difficulty) {
    parts.push(`${cmp.diff.percentile}th percentile ${diffLabel(meta.difficulty)}`);
  }
  if (isLift && cmp?.type && meta.aerialway) {
    parts.push(`${cmp.type.percentile}th percentile ${aerialwayLabel(meta.aerialway)}`);
  }

  const resortCmp = cmp?.resort;
  if (resortCmp && meta.resort && scope === 'state') {
    parts.push(resortCmp.rank === 1 ? 'Longest at resort' : `#${resortCmp.rank} of ${resortCmp.total} at resort`);
  }

  if (parts.length) return `<div class="sf-fact">${escapeHtml(parts.join(' · '))}</div>`;
  if (isSkiFeatureStatsLoading()) {
    return `<div class="sf-fact sf-loading">Worldwide rankings loading…</div>`;
  }
  return '';
}

function buildComparisonPanel(meta, globalIndex, viewportIndex, escapeHtml) {
  if (!isGlobalStatsReady(globalIndex)) {
    const facts = buildComparisonFacts(meta, globalIndex, viewportIndex, escapeHtml);
    return facts ? `<div class="sf-popup-facts">${facts}</div>` : '';
  }

  const defaultScope = getDefaultFeatureScope(meta, globalIndex);
  const panel = buildFeatureChartsPanel(meta, globalIndex, defaultScope, escapeHtml);
  if (panel.panel) {
    return `<div class="sf-popup-charts">${panel.panel}</div>`;
  }

  const facts = buildComparisonFacts(meta, globalIndex, viewportIndex, escapeHtml);
  return facts ? `<div class="sf-popup-facts">${facts}</div>` : '';
}

function buildFooter(meta, globalIndex, scope = 'worldwide') {
  const isLift = meta.kind === 'lift';
  const noun = isLift ? 'lifts' : 'trails';

  if (isGlobalStatsReady(globalIndex)) {
    const panel = buildComparisonCharts(meta, globalIndex, scope);
    if (panel.foot) return panel.foot;
  }

  const globalCount = isLift
    ? (globalIndex?.lifts?.all?.count ?? 0)
    : (globalIndex?.pistes?.all?.count ?? 0);

  if (globalCount > 0) {
    return `Compared against ${globalCount.toLocaleString()} ${noun} worldwide`;
  }
  if (isSkiFeatureStatsLoading()) {
    return 'Loading worldwide comparison stats…';
  }
  return 'Zoom in closer for resort-level comparisons';
}

function buildMetaRows(meta, escapeHtml, extraRows = []) {
  const rows = [];
  const len = formatLength(meta.lengthKm);
  if (len) rows.push(['Length', len]);
  const w = formatWidthM(meta.widthM);
  if (w) {
    rows.push(['Width', meta.widthFromPolygon ? `${w} (est. from shape)` : w]);
  }
  if (meta.resort) rows.push(['Resort', meta.resort]);
  if (meta.state) rows.push(['State', meta.state]);
  if (meta.country) rows.push(['Country', meta.country]);
  if (meta.pisteType && meta.pisteType !== 'downhill') rows.push(['Type', meta.pisteType.replace(/_/g, ' ')]);
  if (meta.lit === true) rows.push(['Lighting', 'Night skiing']);
  if (meta.gladed === true) rows.push(['Terrain', 'Gladed']);
  if (meta.groomed) rows.push(['Grooming', meta.groomed.replace(/_/g, ' ')]);
  const oneway = getFromOtherTags(meta.props, 'oneway');
  if (oneway === 'yes') rows.push(['Direction', 'One-way downhill']);
  for (const row of extraRows) {
    if (row?.[0] && row[1]) rows.push(row);
  }

  return rows.map(([k, v]) =>
    `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(String(v))}</td></tr>`
  ).join('');
}

function buildPopupHtml(meta, globalIndex, viewportIndex, escapeHtml, extraRows = []) {
  const title = meta.name || (meta.kind === 'lift' ? aerialwayLabel(meta.aerialway) : 'Unnamed trail');
  const badge = meta.kind === 'lift'
    ? `<span class="sf-badge sf-badge-lift">${escapeHtml(aerialwayLabel(meta.aerialway))}</span>`
    : difficultyBadgeHtml(meta.difficulty, escapeHtml);

  const defaultScope = isGlobalStatsReady(globalIndex)
    ? getDefaultFeatureScope(meta, globalIndex)
    : 'worldwide';
  const rows = buildMetaRows(meta, escapeHtml, extraRows);
  const comparison = buildComparisonPanel(meta, globalIndex, viewportIndex, escapeHtml);
  const foot = buildFooter(meta, globalIndex, defaultScope);

  return (
    `<div class="sf-popup" data-sf-key="${escapeHtml(meta.key)}">` +
    `<div class="sf-popup-title">${escapeHtml(title)}</div>` +
    (badge ? `<div class="sf-popup-badge">${badge}</div>` : '') +
    comparison +
    (rows ? `<table class="sf-popup-table">${rows}</table>` : '') +
    `<div class="sf-popup-foot sf-feature-foot">${escapeHtml(foot)}</div>` +
    `</div>`
  );
}

function withPopupClose(html) {
  return (
    `<div class="sf-popup-shell">` +
    `<div class="sf-popup-header-actions">` +
    `<button type="button" class="sf-popup-close" data-sf-popup-close aria-label="Close details">&times;</button>` +
    `</div>` +
    html +
    `</div>`
  );
}

export function buildSkiFeaturePopupHtml(meta, globalIndex, viewportIndex, escapeHtml, extraRows = []) {
  return buildPopupHtml(meta, globalIndex, viewportIndex, escapeHtml, extraRows);
}

let lastOpenFeatureMeta = null;
let featureScopeWired = false;

export function setOpenSkiFeatureMeta(meta) {
  lastOpenFeatureMeta = meta || null;
}

export function ensureSkiFeatureScopeSwitcher(escapeHtmlFn) {
  if (featureScopeWired) return;
  featureScopeWired = true;
  wireFeatureScopeSwitcher(() => lastOpenFeatureMeta, escapeHtmlFn);
}

function wireFeatureScopeSwitcher(getOpenMeta, escapeHtml) {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.sr-scope-btn');
    if (!btn || !btn.closest('.sf-popup')) return;

    const root = btn.closest('.sf-popup');
    if (!root || root.classList.contains('sr-popup') || root.closest('.sr-popup')) return;

    const key = root.dataset.sfKey;
    const scope = btn.dataset.srScope;
    const globalIndex = getSkiFeatureStatsIndex();
    if (!key || !scope || !isGlobalStatsReady(globalIndex)) return;

    const openMeta = getOpenMeta();
    const meta = (openMeta?.key === key)
      ? openMeta
      : (globalIndex.pistesByKey.get(key) || globalIndex.liftsByKey.get(key));
    if (!meta) return;

    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    root.querySelectorAll('.sr-scope-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const charts = buildComparisonCharts(meta, globalIndex, scope);
    const panel = root.querySelector('.sf-charts-panel') || root.querySelector('.sr-charts-panel');
    if (panel) panel.innerHTML = charts.html;

    const caption = root.querySelector('.sf-chart-caption');
    if (caption) {
      if (charts.caption) {
        caption.textContent = charts.caption;
        caption.style.display = '';
      } else {
        caption.style.display = 'none';
      }
    }

    const foot = root.querySelector('.sf-feature-foot');
    if (foot && charts.foot) foot.textContent = charts.foot;
  }, true);
}

/** Try to enrich trail width from resort-detail OSM polygons at click point. */
function enrichWidthFromOsmPolygons(map, meta, point) {
  if (meta.kind !== 'piste' || meta.widthM != null) return meta;
  if (!map.getLayer(SKI_PMTILES_LAYERS.resortOsmFill)) return meta;

  let feats = [];
  try {
    feats = map.queryRenderedFeatures(point, { layers: [SKI_PMTILES_LAYERS.resortOsmFill] });
  } catch (_) { /* layer not ready */ }

  for (const f of feats) {
    const p = f.properties || {};
    const hasPiste = getFromOtherTags(p, 'piste:type') || p['piste:type'] || p.piste_type;
    if (!hasPiste) continue;
    const tagW = parseFloat(String(getFromOtherTags(p, 'piste:width') || p['piste:width'] || '').replace(/[^\d.]/g, ''));
    if (Number.isFinite(tagW) && tagW > 0) {
      return { ...meta, widthM: tagW, widthFromPolygon: false };
    }
    const est = analyzeFeature('piste', f).widthM;
    if (est) return { ...meta, widthM: est, widthFromPolygon: true };
  }
  return meta;
}

/**
 * @param {maplibregl.Map} map
 * @param {{ escapeHtml: (s: string) => string, tipEl?: HTMLElement, popup?: maplibregl.Popup }} options
 */
export function initSkiFeaturePopups(map, options = {}) {
  const escapeHtml = options.escapeHtml || ((s) => String(s));
  const tipEl = options.tipEl || document.getElementById('vt-tooltip');
  let popup = null;

  let lastPopupMeta = null;
  let lastPopupLngLat = null;

  let cachedViewport;
  function viewportStats() {
    if (cachedViewport !== undefined) return cachedViewport;
    cachedViewport = buildViewportStatsIndex(map);
    return cachedViewport;
  }
  map.on('moveend', () => { cachedViewport = undefined; });

  function refreshOpenPopup() {
    if (!lastPopupMeta || !lastPopupLngLat || !popup?.isOpen()) return;
    const globalIndex = getSkiFeatureStatsIndex();
    popup
      .setLngLat(lastPopupLngLat)
      .setHTML(withPopupClose(buildPopupHtml(lastPopupMeta, globalIndex, viewportStats(), escapeHtml)));
  }

  ensureSkiFeatureScopeSwitcher(escapeHtml);

  function showTip(point, html) {
    if (!tipEl) return;
    tipEl.innerHTML = html;
    tipEl.style.display = 'block';
    tipEl.style.maxWidth = '280px';
    tipEl.style.whiteSpace = 'normal';
    tipEl.style.left = (point.x + 14) + 'px';
    tipEl.style.top = (point.y - 10) + 'px';
  }

  function hideTip() {
    if (!tipEl) return;
    tipEl.style.display = 'none';
  }

  function handleHover(kind, e) {
    if (!e.features?.length) return;
    const meta = analyzeFeature(kind, e.features[0]);
    const title = meta.name || (kind === 'lift' ? aerialwayLabel(meta.aerialway) : 'Unnamed trail');
    const subtitle = kind === 'lift'
      ? aerialwayLabel(meta.aerialway)
      : difficultyBadgeHtml(meta.difficulty, escapeHtml);
    let html = `<div class="tt-name">${escapeHtml(title)}</div>`;
    if (subtitle) html += `<div class="tt-hint">${subtitle}</div>`;
    showTip(e.point, html);
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-sf-popup-close]')) return;
    e.preventDefault();
    e.stopPropagation();
    closePopup();
  }, true);

  function resortDotAt(e) {
    const layerIds = [
      SKI_PMTILES_LAYERS.analyzed,
      'ski-small-circles',
      'ski-medium-circles',
      'ski-large-circles',
      'ski-mega-circles',
      'ski-icons-small',
      'ski-icons-medium',
      'ski-icons-large',
      'ski-icons-mega'
    ].filter((id) => map.getLayer?.(id));
    if (!e?.point || !layerIds.length) return false;
    try {
      return map.queryRenderedFeatures(e.point, { layers: layerIds }).length > 0;
    } catch (_) {
      return false;
    }
  }

  function isPopupUiEvent(e) {
    const t = e.originalEvent?.target;
    return Boolean(t && t.closest && t.closest('.maplibregl-popup, .mapboxgl-popup, .sr-scope-btn, .clay-entity-panel'));
  }

  function handleClick(kind, e) {
    if (isPopupUiEvent(e)) return;
    if (resortDotAt(e)) return;
    if (!e.features?.length) return;
    closePopup();
    if (typeof options.onFeatureOpen === 'function') options.onFeatureOpen(kind);
    const feature = e.features[0];
    let meta = analyzeFeature(kind, feature);
    meta = enrichWidthFromOsmPolygons(map, meta, e.point);
    ensureSkiFeatureStatsIndex(() => refreshOpenPopup());
    const globalIndex = getSkiFeatureStatsIndex();
    const viewportIndex = viewportStats();
    lastPopupMeta = meta;
    lastPopupLngLat = e.lngLat;
    setOpenSkiFeatureMeta(meta);
    const html = options.tripAddOnly
      ? tripAddHtml(escapeHtml, meta.name || (kind === 'lift' ? 'Lift' : 'Trail'), e.lngLat, meta.country)
      : buildPopupHtml(meta, globalIndex, viewportIndex, escapeHtml);
    createPopup()
      .setLngLat(e.lngLat)
      .setHTML(withPopupClose(html))
      .addTo(map);
    hideTip();
  }

  function resetOpenPopupState() {
    lastPopupMeta = null;
    lastPopupLngLat = null;
    setOpenSkiFeatureMeta(null);
  }

  function closePopup() {
    const current = popup;
    popup = null;
    if (current?.isOpen()) current.remove();
    resetOpenPopupState();
  }

  function createPopup() {
    const next = options.popup || new maplibregl.Popup({
      maxWidth: '720px',
      closeButton: false,
      className: 'ski-feature-popup'
    });
    next.on('close', () => {
      if (popup !== next) return;
      popup = null;
      resetOpenPopupState();
    });
    popup = next;
    return next;
  }

  map.on('mouseenter', SKI_PMTILES_LAYERS.lifts, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mousemove', SKI_PMTILES_LAYERS.lifts, (e) => handleHover('lift', e));
  map.on('mouseleave', SKI_PMTILES_LAYERS.lifts, () => { map.getCanvas().style.cursor = ''; hideTip(); });
  map.on('click', SKI_PMTILES_LAYERS.lifts, (e) => {
    if (resortDotAt(e)) return;
    e.preventDefault();
    handleClick('lift', e);
  });

  map.on('mouseenter', SKI_PMTILES_LAYERS.pistes, () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mousemove', SKI_PMTILES_LAYERS.pistes, (e) => handleHover('piste', e));
  map.on('mouseleave', SKI_PMTILES_LAYERS.pistes, () => { map.getCanvas().style.cursor = ''; hideTip(); });
  map.on('click', SKI_PMTILES_LAYERS.pistes, (e) => {
    if (resortDotAt(e)) return;
    e.preventDefault();
    handleClick('piste', e);
  });

  return { get popup() { return popup; }, closePopup, ensureSkiFeatureStatsIndex };
}
