/**
 * Rich resort popups with fun facts and comparison charts.
 */
import { slug, escapeHtml, getProp, formatSkiableTerrain, ENGLISH_NAME_KEYS, NAME_KEYS, ID_KEYS, COUNTRY_KEYS, STATE_KEYS, resortDisplayName, SKIABLE_TERRAIN_ACRES_KEYS, SKIABLE_TERRAIN_HA_KEYS } from './utils.js';
import {
  buildResortStatsIndex,
  categoryBadgeHtml,
  compareResort,
  findResortInIndex,
  parseResortRecord
} from './ski-resort-stats.js';
import {
  buildResortComparisonCharts,
  buildScopeToggleHtml,
  getDefaultResortScope,
  getResortComparisonScopes
} from './ski-resort-charts.js?v=3';

function wikiDisplayName(p) {
  if (!p) return '';
  const en = (p.englishName != null && p.englishName !== '') ? String(p.englishName).trim() : '';
  const ti = (p.title != null && p.title !== '') ? String(p.title).trim() : '';
  if (en && ti && en !== ti) return en + ' (' + ti + ')';
  return en || ti || '';
}

function namesMatch(a, b) {
  const left = String(a || "").toLowerCase().trim();
  const right = String(b || "").toLowerCase().trim();
  return Boolean(left && right && left === right);
}

/** Prefer catalog fields so 3D pins get the same stats as the 2D map. */
export function mergeResortCatalogProperties(entity, statsIndex) {
  const props = { ...(entity?.properties || {}) };
  const rows = statsIndex?.rows;
  if (!rows?.length) return props;
  const pageId = entity?.wikiPageId || props.wiki_pageId || props.pageId || "";
  const name = entity?.name || getProp(props, ENGLISH_NAME_KEYS) || getProp(props, NAME_KEYS) || "";
  const match = rows.find(({ properties: p }) => {
    if (pageId && (p.wiki_pageId === pageId || p.pageId === pageId)) return true;
    return namesMatch(getProp(p, NAME_KEYS), name) || namesMatch(getProp(p, ENGLISH_NAME_KEYS), name);
  });
  return match ? { ...match.properties, ...props } : props;
}

function buildActionButtons(properties, latlng, displayStr, options, wikiPage, escapeHtmlFn) {
  const name = getProp(properties, NAME_KEYS);
  const id = getProp(properties, ID_KEYS);
  const state = getProp(properties, STATE_KEYS);
  const country = getProp(properties, COUNTRY_KEYS);
  const lat = latlng?.lat ?? null;
  const lon = latlng?.lng ?? null;

  let pageParam = '';
  if (wikiPage?.pageId) {
    pageParam = wikiPage.pageId;
  } else {
    const englishName = getProp(properties, ENGLISH_NAME_KEYS);
    const nameForSlug = (englishName != null && englishName !== '') ? String(englishName).trim() : (name != null ? String(name).trim() : '');
    const nameSlug = slug(nameForSlug);
    const stateSlug = state != null && String(state).trim() !== '' ? slug(String(state).trim()) : '';
    const countrySlug = country != null && String(country).trim() !== '' ? slug(String(country).trim()) : '';
    pageParam = nameSlug ? (stateSlug ? nameSlug + '-' + stateSlug : countrySlug ? nameSlug + '-' + countrySlug : nameSlug) : '';
  }

  const popupUrl = pageParam
    ? `${location.origin}/wiki/resort.html?page=${encodeURIComponent(pageParam)}`
    : `${location.origin}/wiki/browse.html`;
  const stored = JSON.stringify({ name: displayStr || name || null, id: id != null ? String(id) : null, lat, lon });
  const storedAttr = stored.replace(/"/g, '&quot;');

  let extraButtons = '';
  if (options.includeRoadTripButton) {
    const rn = escapeHtmlFn(String(displayStr || name || 'Resort'));
    const rc = country != null && String(country).trim() ? escapeHtmlFn(String(country).trim()) : '';
    extraButtons = `<button class="rtp-add-btn" data-resort-name="${rn}" data-resort-lat="${lat ?? 0}" data-resort-lon="${lon ?? 0}" data-resort-country="${rc}"><i class="bi bi-plus-circle"></i> Road Trip</button>`;
  }
  if (options.playableHref) {
    extraButtons += `<a class="sr-ski-game-btn" href="${escapeHtmlFn(options.playableHref)}">Ski in 3D <i class="bi bi-controller"></i></a>`;
  }
  if (options.clayHomeHref) {
    extraButtons += `<a class="sr-ski-game-btn" href="${escapeHtmlFn(options.clayHomeHref)}">3D scene</a>`;
  }

  return (
    `<div class="sr-popup-actions">` +
    `<a href="#" data-resort-url="${escapeHtmlFn(popupUrl)}" data-resort-stored="${storedAttr}" class="resort-details-link sr-details-btn">View details <i class="bi bi-arrow-up-right"></i></a>` +
    extraButtons +
    `</div>`
  );
}

export function buildResortPopupActions(properties, latlng, options = {}) {
  const wikiPage = options.wikiPage || null;
  const displayStr = wikiPage
    ? wikiDisplayName(wikiPage)
    : (resortDisplayName(properties) || getProp(properties, NAME_KEYS) || '');
  return buildActionButtons(
    properties,
    latlng,
    displayStr,
    options,
    wikiPage,
    options.escapeHtml || escapeHtml
  );
}

function buildStatsStrip(record, cmp, escapeHtmlFn, scope = 'state') {
  const chips = [];
  if (record.trails > 0) chips.push(['Trails', record.trails.toLocaleString()]);
  if (record.lifts > 0) chips.push(['Lifts', record.lifts.toLocaleString()]);
  if (record.acres > 0) chips.push(['Terrain', `${Math.round(record.acres).toLocaleString()} ac`]);

  if (scope === 'state' && cmp?.trails?.state && record.state) {
    chips.push([record.state, `#${cmp.trails.state.rank} of ${cmp.trails.state.total}`]);
  } else if (scope === 'country' && cmp?.trails?.country && record.countryNorm) {
    chips.push([record.countryNorm, `#${cmp.trails.country.rank} of ${cmp.trails.country.total}`]);
  } else if (cmp?.trails?.global) {
    chips.push(['World rank', `#${cmp.trails.global.rank} of ${cmp.trails.global.total.toLocaleString()}`]);
  }

  if (record.countryNorm) chips.push(['Country', record.countryNorm]);

  if (!chips.length) return '';
  return (
    `<div class="sr-stat-strip">` +
    chips.map(([k, v]) =>
      `<span class="sr-stat-chip"><span class="sr-stat-k">${escapeHtmlFn(k)}</span>${escapeHtmlFn(String(v))}</span>`
    ).join('') +
    `</div>`
  );
}

/**
 * @param {object} properties - resort catalog properties
 * @param {{ lat, lng }} latlng
 * @param {{ includeRoadTripButton?: boolean, wikiPage?: object, statsIndex?: object, escapeHtml?: function }} options
 */
export function buildResortPopupHtml(properties, latlng, options = {}) {
  const escapeHtmlFn = options.escapeHtml || escapeHtml;
  if (!properties || !Object.keys(properties).length) return '<em>No data</em>';

  const wikiPage = options.wikiPage || null;
  const statsIndex = options.statsIndex || null;
  const displayStr = wikiPage ? wikiDisplayName(wikiPage) : (resortDisplayName(properties) || getProp(properties, NAME_KEYS) || '');
  const displayName = displayStr ? escapeHtmlFn(String(displayStr).trim()) : 'Resort';

  const geometry = latlng ? { type: 'Point', coordinates: [latlng.lng, latlng.lat] } : null;
  const record = statsIndex
    ? (findResortInIndex(statsIndex, properties) || parseResortRecord(properties, geometry, displayStr))
    : parseResortRecord(properties, geometry, displayStr);

  const cmp = statsIndex ? compareResort(record, statsIndex) : null;
  const defaultScope = statsIndex ? getDefaultResortScope(record, statsIndex) : 'worldwide';
  const scopes = statsIndex ? getResortComparisonScopes(record, statsIndex) : [];
  const charts = statsIndex
    ? buildResortComparisonCharts(record, statsIndex, defaultScope)
    : { html: '', caption: '', foot: '', scope: defaultScope };

  const badge = categoryBadgeHtml(record.category, escapeHtmlFn);
  const terrainStr = formatSkiableTerrain(
    getProp(properties, SKIABLE_TERRAIN_ACRES_KEYS),
    getProp(properties, SKIABLE_TERRAIN_HA_KEYS)
  );

  let headline = '';
  if (charts.caption) {
    headline = `<div class="sr-headline">${escapeHtmlFn(charts.caption)}</div>`;
  } else if (cmp?.trails?.global) {
    headline = `<div class="sr-headline">More trails than ${cmp.trails.global.pct}% of resorts worldwide</div>`;
  } else if (terrainStr) {
    headline = `<div class="sr-headline">${escapeHtmlFn(terrainStr)}</div>`;
  }

  const foot = charts.foot || (statsIndex
    ? `Compared against ${statsIndex.count.toLocaleString()} downhill resorts`
    : '');

  const scopeToggle = statsIndex ? buildScopeToggleHtml(scopes, charts.scope || defaultScope, escapeHtmlFn) : '';
  const chartsSection = charts.html
    ? `<div class="sr-charts-wrap">${scopeToggle}<div class="sr-charts-panel">${charts.html}</div></div>`
    : '';
  const primaryActions = options.headerActions
    ? ''
    : `<div class="sr-popup-primary">${buildResortPopupActions(properties, latlng, options)}</div>`;

  return (
    `<div class="sf-popup sr-popup sr-popup-wide" data-sr-key="${escapeHtmlFn(record.key)}">` +
    `<div class="sr-popup-header">` +
    `<div class="sr-title-row">` +
    `<div class="sf-popup-title">${displayName}</div>` +
    `<div class="sf-popup-badge">${badge}</div>` +
    `</div>` +
    (headline ? headline : '') +
    `</div>` +
    primaryActions +
    `<div class="sr-popup-body">` +
    buildStatsStrip(record, cmp, escapeHtmlFn, charts.scope || defaultScope) +
    chartsSection +
    `</div>` +
    `<div class="sr-popup-footer">` +
    (foot ? `<div class="sf-popup-foot sr-popup-foot">${escapeHtmlFn(foot)}</div>` : '') +
    `</div>` +
    `</div>`
  );
}

let popupStatsIndex = null;
let popupScopeBound = false;
let detailsBound = false;

/** Open wiki via the same View details control used on the 2D map. */
export function bindResortDetailsLinks() {
  if (detailsBound) return;
  detailsBound = true;
  document.addEventListener('click', (e) => {
    const link = e.target.closest('.resort-details-link');
    if (!link) return;
    e.preventDefault();
    const url = link.getAttribute('data-resort-url');
    const stored = link.getAttribute('data-resort-stored');
    if (stored) {
      try { localStorage.setItem('resortDetails', stored); } catch (err) { console.error('[resort-details]', err); }
    }
    if (url) window.open(url, '_blank', 'noopener');
  });
}

/** Wire scope toggle clicks on resort popups (event delegation). */
export function initResortPopupScopeSwitcher(statsIndex, escapeHtmlFn = escapeHtml) {
  if (statsIndex) popupStatsIndex = statsIndex;
  if (!popupStatsIndex || popupScopeBound) return;
  popupScopeBound = true;

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.sr-scope-btn');
    if (!btn) return;

    const popup = btn.closest('.sr-popup');
    if (!popup) return;

    e.preventDefault();
    e.stopPropagation();

    const key = popup.dataset.srKey;
    const scope = btn.dataset.srScope;
    const record = popupStatsIndex.byKey.get(key);
    if (!record || !scope) return;

    popup.querySelectorAll('.sr-scope-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    const charts = buildResortComparisonCharts(record, popupStatsIndex, scope);
    const cmp = compareResort(record, popupStatsIndex);

    const panel = popup.querySelector('.sr-charts-panel');
    if (panel) panel.innerHTML = charts.html;

    const headline = popup.querySelector('.sr-headline');
    if (headline) {
      if (charts.caption) headline.textContent = charts.caption;
      else headline.style.display = 'none';
    }

    const strip = popup.querySelector('.sr-stat-strip');
    if (strip) {
      strip.outerHTML = buildStatsStrip(record, cmp, escapeHtmlFn, scope);
    }

    const foot = popup.querySelector('.sr-popup-foot');
    if (foot && charts.foot) foot.textContent = charts.foot;
  }, true);
}

/** Compact hover tooltip for resort markers. */
export function buildResortHoverHtml(properties, displayName, statsIndex, escapeHtmlFn, options = {}) {
  const record = statsIndex ? findResortInIndex(statsIndex, properties) : null;
  const name = escapeHtmlFn(displayName || 'Resort');
  let html = `<div class="tt-name">${name}</div>`;

  const facts = [];
  if (record?.trails > 0) facts.push(`${record.trails} trails`);
  if (record?.lifts > 0) facts.push(`${record.lifts} lifts`);
  if (record?.acres > 0) facts.push(`${Math.round(record.acres).toLocaleString()} ac`);

  if (facts.length) html += `<div class="tt-hint">${escapeHtmlFn(facts.join(' · '))}</div>`;

  if (record && statsIndex && !options.circleLayer) {
    const cmp = compareResort(record, statsIndex);
    if (cmp?.trails?.state && record.state) {
      html += `<div class="tt-hint sf-fact">#${cmp.trails.state.rank} of ${cmp.trails.state.total} in ${escapeHtmlFn(record.state)}</div>`;
    } else if (cmp?.trails?.global) {
      html += `<div class="tt-hint sf-fact">Top ${100 - cmp.trails.global.pct}% worldwide by trails</div>`;
    }
  }

  if (options.circleLayer) {
    html += `<div class="tt-hint" style="margin-top:3px;color:#7dd3fc">🔍 Click to zoom in</div>`;
  } else {
    html += `<div class="tt-hint sf-click-hint">Click for stats & charts</div>`;
  }
  return html;
}

export { buildResortStatsIndex };
