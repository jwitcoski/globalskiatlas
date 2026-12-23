#!/usr/bin/env node
/**
 * Build crawlable wiki HTML at wiki/r/<pageId>/index.html from the live wiki API.
 * Default: North America resorts plus their state and country pages.
 * Usage: node scripts/generate-wiki-pages.js [--all] [--api https://globalskiatlas.com]
 */
const fs = require('fs');
const path = require('path');
const showdown = require('showdown');
const { slug, assignUrlSlugs, lastmodDate } = require('../lib/wiki-slug');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'wiki', 'r');
const SITE = 'https://globalskiatlas.com';

const converter = new showdown.Converter({
  tables: true,
  strikethrough: true,
  simplifiedAutoLink: true,
  ghCompatibleHeaderId: true,
  headerLevelStart: 2,
});

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pageHref(urlSlug) {
  return '/wiki/r/' + encodeURIComponent(urlSlug) + '/';
}

function canonicalUrl(urlSlug) {
  return SITE + pageHref(urlSlug);
}

function urlSlugFor(page, slugMap) {
  if (!page) return '';
  if (slugMap && slugMap.get(page.pageId)) return slugMap.get(page.pageId);
  return page.urlSlug || page.pageId || '';
}

function displayName(p) {
  if (!p) return '';
  const en = p.englishName != null ? String(p.englishName).trim() : '';
  const ti = p.title != null ? String(p.title).trim() : '';
  if (en && ti && en !== ti) return en + ' (' + ti + ')';
  return en || ti || p.pageId || '';
}

function titleName(p) {
  const en = p && p.englishName != null ? String(p.englishName).trim() : '';
  const ti = p && p.title != null ? String(p.title).trim() : '';
  return en || ti || (p && p.pageId) || '';
}

function isNumericTitle(p) {
  const t = String((p && p.title) || '').trim();
  return /^\d+$/.test(t);
}

function stripToText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function articleHtml(content) {
  return converter.makeHtml(String(content || '').trim());
}

function wordCount(content) {
  const text = stripToText(articleHtml(content));
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

function isRegion(p) {
  return p && (p.pageType === 'state' || p.pageType === 'country' || p.pageType === 'continent');
}

function isIndexable(p) {
  if (!p) return false;
  if (isNumericTitle(p)) return false;
  if (wordCount(p.content) < 150) return false;
  if (p.pageType === 'state' || p.pageType === 'country') return true;
  return String(p.resortType || '') === 'downhill ski resort';
}

function clipDesc(s, max) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > 80 ? cut.slice(0, sp) : cut).replace(/[.,;:]+$/, '') + '…';
}

function fmtElev(m) {
  const n = Number(m);
  if (!isFinite(n)) return '';
  const ft = Math.round(n * 3.28084);
  return n.toLocaleString() + ' m (' + ft.toLocaleString() + ' ft)';
}

function fmtAcres(acres) {
  const n = Number(acres);
  if (!isFinite(n)) return '';
  const ha = (n / 2.471054).toFixed(1).replace(/\.0$/, '');
  return n.toLocaleString() + ' acres (' + ha + ' ha)';
}

function verticalDrop(p) {
  if (p.verticalDropM != null && isFinite(Number(p.verticalDropM))) return Number(p.verticalDropM);
  if (p.highElevationM != null && p.lowElevationM != null && Number(p.highElevationM) >= Number(p.lowElevationM)) {
    return Number(p.highElevationM) - Number(p.lowElevationM);
  }
  return null;
}

function pageTitleTag(p) {
  const name = titleName(p);
  if (p.pageType === 'state') {
    return name + ' Ski Resorts – Trails, Lifts & Stats | Global Ski Atlas';
  }
  if (p.pageType === 'country') {
    return name + ' Ski Resorts – Trails, Lifts & Stats | Global Ski Atlas';
  }
  const loc = p.state ? p.state : '';
  const already = /ski resort$/i.test(name);
  const core = already ? name : name + ' Ski Resort';
  return loc ? core + ', ' + loc + ' – Trails, Lifts & Stats | Global Ski Atlas'
    : core + ' – Trails, Lifts & Stats | Global Ski Atlas';
}

function metaDescription(p, extras) {
  const name = titleName(p);
  if (p.pageType === 'state' || p.pageType === 'country') {
    const n = extras && extras.childCount != null ? extras.childCount : 0;
    const where = p.pageType === 'state' && p.country ? name + ', ' + p.country : name;
    return clipDesc(
      n
        ? where + ' ski areas in Global Ski Atlas: ' + n + ' mapped hills with trails, lifts, and terrain stats from OpenStreetMap.'
        : where + ' ski areas in Global Ski Atlas, with mapped hills, trails, and lift stats from OpenStreetMap.',
      155
    );
  }
  const bits = [];
  const drop = verticalDrop(p);
  if (drop != null) bits.push(fmtElev(drop) + ' vertical');
  if (p.downhillTrails) bits.push(p.downhillTrails + ' trails');
  if (p.totalLifts) bits.push(p.totalLifts + ' lifts');
  if (p.skiableTerrainAcres) bits.push(fmtAcres(p.skiableTerrainAcres));
  const loc = [p.state, p.country].filter(Boolean).join(', ');
  const lead = name + (loc ? ' in ' + loc : '') + (bits.length ? ': ' + bits.join(', ') : '') + '.';
  return clipDesc(lead + ' Trails, lifts, and terrain from Global Ski Atlas.', 155);
}

function haversineKm(aLat, aLon, bLat, bLon) {
  const R = 6371;
  const toR = (d) => d * Math.PI / 180;
  const dLat = toR(bLat - aLat);
  const dLon = toR(bLon - aLon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(toR(aLat)) * Math.cos(toR(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
}

function nearbyResorts(page, indexPages, limit) {
  const n = limit || 8;
  const id = page.pageId;
  const lat = Number(page.centroidLat);
  const lon = Number(page.centroidLon);
  const has = isFinite(lat) && isFinite(lon);
  const isResort = (p) => p && p.pageId !== id && (p.pageType === 'resort' || !p.pageType);
  let pool = indexPages.filter((p) => isResort(p) && p.state && page.state && p.state === page.state && p.country === page.country);
  if (pool.length < n) {
    const extra = indexPages.filter((p) => isResort(p) && page.country && p.country === page.country && !pool.some((x) => x.pageId === p.pageId) && p.pageId !== id);
    pool = pool.concat(extra);
  }
  if (has) {
    pool.sort((a, b) => {
      const da = isFinite(Number(a.centroidLat)) ? haversineKm(lat, lon, Number(a.centroidLat), Number(a.centroidLon)) : 1e9;
      const db = isFinite(Number(b.centroidLat)) ? haversineKm(lat, lon, Number(b.centroidLat), Number(b.centroidLon)) : 1e9;
      return da - db;
    });
  } else {
    pool.sort((a, b) => displayName(a).localeCompare(displayName(b)));
  }
  return pool.slice(0, n);
}

function factsRows(p) {
  const rows = [];
  const drop = verticalDrop(p);
  if (drop != null) rows.push(['Vertical drop', fmtElev(drop)]);
  const trailBits = [];
  if (p.trailsNovice) trailBits.push('Novice ' + p.trailsNovice);
  if (p.trailsEasy) trailBits.push('Easy ' + p.trailsEasy);
  if (p.trailsIntermediate) trailBits.push('Intermediate ' + p.trailsIntermediate);
  if (p.trailsAdvanced) trailBits.push('Advanced ' + p.trailsAdvanced);
  if (p.trailsExpert) trailBits.push('Expert ' + p.trailsExpert);
  if (p.trailsFreeride) trailBits.push('Freeride ' + p.trailsFreeride);
  if (p.trailsExtreme) trailBits.push('Extreme ' + p.trailsExtreme);
  if (p.downhillTrails) rows.push(['Trails', String(p.downhillTrails)]);
  if (trailBits.length) rows.push(['Trails by difficulty', trailBits.join(', ')]);
  if (p.totalLifts) rows.push(['Lifts', String(p.totalLifts)]);
  if (p.skiableTerrainAcres != null && isFinite(Number(p.skiableTerrainAcres))) {
    rows.push(['Skiable acres', fmtAcres(p.skiableTerrainAcres)]);
  }
  if (p.highElevationM != null) rows.push(['Elevation (high)', fmtElev(p.highElevationM)]);
  if (p.lowElevationM != null) rows.push(['Elevation (low)', fmtElev(p.lowElevationM)]);
  if (p.website) rows.push(['Website', p.website]);
  return rows;
}

function factsTableHtml(p) {
  const rows = factsRows(p);
  if (!rows.length) return '';
  return '<table class="resort-facts-table"><tbody>' + rows.map(([k, v]) => {
    const cell = k === 'Website'
      ? '<a href="' + esc(v) + '" rel="noopener noreferrer">' + esc(v) + '</a>'
      : esc(v);
    return '<tr><th>' + esc(k) + '</th><td>' + cell + '</td></tr>';
  }).join('') + '</tbody></table>';
}

function findIndexPage(indexById, pred) {
  if (!indexById) return null;
  for (const page of indexById.values()) {
    if (pred(page)) return page;
  }
  return null;
}

function breadcrumbs(p, indexById, slugMap) {
  const crumbs = [{ name: 'Wiki', href: '/wiki/browse.html' }];
  const hrefFor = (page) => pageHref(urlSlugFor(page, slugMap));
  if (p.pageType === 'country' && p.book) {
    crumbs.push({ name: p.book, href: '/wiki/browse.html' });
  } else if (p.pageType === 'state' && p.country) {
    const country = findIndexPage(indexById, (x) => x.pageType === 'country' && x.country === p.country);
    if (country) crumbs.push({ name: p.country, href: hrefFor(country) });
    else crumbs.push({ name: p.country, href: '/wiki/browse.html' });
  } else if (!isRegion(p)) {
    if (p.state && p.country) {
      const state = findIndexPage(indexById, (x) => x.pageType === 'state' && x.state === p.state && x.country === p.country);
      if (state) crumbs.push({ name: p.state, href: hrefFor(state) });
    }
    if (p.country) {
      const country = findIndexPage(indexById, (x) => x.pageType === 'country' && x.country === p.country);
      if (country) crumbs.push({ name: p.country, href: hrefFor(country) });
    }
  }
  crumbs.push({ name: titleName(p), href: hrefFor(p) });
  return crumbs;
}

function breadcrumbHtml(crumbs) {
  return '<nav class="resort-breadcrumb" aria-label="Breadcrumb">' +
    crumbs.map((c, i) => {
      const last = i === crumbs.length - 1;
      return last
        ? '<span>' + esc(c.name) + '</span>'
        : '<a href="' + esc(c.href) + '">' + esc(c.name) + '</a>';
    }).join(' · ') + '</nav>';
}

function jsonLd(p, crumbs, nearby, children, slugMap) {
  const url = canonicalUrl(urlSlugFor(p, slugMap));
  const desc = metaDescription(p, { childCount: children ? children.length : 0 });
  const graph = [];
  graph.push({
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      item: c.href.startsWith('http') ? c.href : SITE + c.href,
    })),
  });
  if (p.pageType === 'state' || p.pageType === 'country') {
    graph.push({
      '@type': 'ItemList',
      name: titleName(p) + ' ski areas',
      url,
      numberOfItems: (children || []).length,
      itemListElement: (children || []).slice(0, 50).map((c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: displayName(c),
        url: SITE + pageHref(urlSlugFor(c, slugMap)),
      })),
    });
  } else {
    const ski = {
      '@type': 'SkiResort',
      name: titleName(p),
      url,
      description: desc,
    };
    if (p.website) ski.sameAs = p.website;
    if (p.state || p.country) {
      ski.address = {
        '@type': 'PostalAddress',
        addressRegion: p.state || undefined,
        addressCountry: p.country || undefined,
      };
    }
    const lat = Number(p.centroidLat);
    const lon = Number(p.centroidLon);
    if (isFinite(lat) && isFinite(lon)) {
      ski.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lon };
    }
    graph.push(ski);
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

function selectPages(indexPages, opts) {
  const all = opts && opts.all;
  if (all) return indexPages.filter((p) => p.pageId);
  const na = indexPages.filter((p) => (p.pageType === 'resort' || !p.pageType) && String(p.region || '').startsWith('north-america'));
  const extra = new Map();
  for (const p of na) extra.set(p.pageId, p);
  for (const p of na) {
    if (p.state && p.country) {
      const state = indexPages.find((x) => x.pageType === 'state' && x.state === p.state && x.country === p.country);
      if (state) extra.set(state.pageId, state);
    }
    if (p.country) {
      const country = indexPages.find((x) => x.pageType === 'country' && x.country === p.country);
      if (country) extra.set(country.pageId, country);
    }
  }
  return [...extra.values()];
}

function mapChrome() {
  return `<aside class="resort-map" id="resort-map-aside">
        <div class="resort-map-header-row">
          <div class="resort-map-toggle" id="resort-map-toggle">
            <button type="button" class="resort-map-tab resort-map-tab--active" id="tab-clay" onclick="switchMapTab('clay')">3D Map</button>
            <button type="button" class="resort-map-tab" id="tab-live" onclick="switchMapTab('live')">2D Map</button>
            <button type="button" class="resort-map-tab" id="tab-static" onclick="switchMapTab('static')">Paper Map</button>
          </div>
          <button type="button" class="resort-map-expand-btn" id="resort-map-expand-btn" onclick="toggleMapExpanded()" aria-label="Expand map">
            <i class="bi bi-arrows-fullscreen" aria-hidden="true"></i>
            <span class="resort-map-expand-label">Taller map</span>
          </button>
          <div class="hero-montage-trail-schemes resort-map-schemes" role="group" aria-label="Trail colors">
            <button type="button" data-clay-trail-scheme="american" aria-label="American trail colors" title="American trail colors" aria-pressed="true"><span class="clay-flag clay-flag-american" aria-hidden="true"></span></button>
            <button type="button" data-clay-trail-scheme="european" aria-label="European trail colors" title="European trail colors" aria-pressed="false"><span class="clay-flag clay-flag-european" aria-hidden="true"></span></button>
            <button type="button" data-clay-trail-scheme="japanese" aria-label="Japanese trail colors" title="Japanese trail colors" aria-pressed="false"><span class="clay-flag clay-flag-japanese" aria-hidden="true"></span></button>
          </div>
        </div>
        <div class="resort-map-gl-wrap" style="position:relative;display:none">
          <div id="resort-map-gl" class="resort-map-gl"></div>
          <div id="resort-map-legend" class="resort-map-legend" style="display:none"></div>
        </div>
        <div id="resort-map-static" class="resort-map-gl resort-map-static" style="display:none">
          <figure class="resort-static-map-figure" id="resort-static-map-landscape-wrap" hidden>
            <img id="resort-map-static-landscape" class="resort-map-static-img" src="" alt="Resort trail map (landscape layout)"/>
            <figcaption class="resort-static-map-caption">Landscape</figcaption>
          </figure>
          <figure class="resort-static-map-figure" id="resort-static-map-portrait-wrap" hidden>
            <img id="resort-map-static-portrait" class="resort-map-static-img" src="" alt="Resort trail map (portrait layout)"/>
            <figcaption class="resort-static-map-caption">Portrait</figcaption>
          </figure>
          <figure class="resort-static-map-figure" id="resort-static-map-placeholder-wrap" hidden>
            <img id="resort-map-static-placeholder" class="resort-map-static-img" src="/wiki/assets/resort-map-placeholder.png" alt="Resort trail map placeholder"/>
          </figure>
        </div>
        <div id="resort-map-clay" class="resort-map-clay" aria-live="polite">
          <div id="resort-clay-soon" class="resort-clay-soon">
            <p class="resort-clay-soon-title">3D scene coming soon</p>
            <p class="resort-clay-soon-body">A floating-island preview will appear here when this resort’s scene is built.</p>
          </div>
          <div class="hero-montage-embed resort-clay-embed" id="resort-clay-embed" hidden>
            <div id="resort-clay-stage" class="hero-montage-stage resort-clay-stage" aria-hidden="true"></div>
            <div class="hero-montage-trail-schemes" role="group" aria-label="Trail colors">
              <button type="button" data-clay-trail-scheme="american" aria-label="American trail colors" title="American trail colors" aria-pressed="true"><span class="clay-flag clay-flag-american" aria-hidden="true"></span></button>
              <button type="button" data-clay-trail-scheme="european" aria-label="European trail colors" title="European trail colors" aria-pressed="false"><span class="clay-flag clay-flag-european" aria-hidden="true"></span></button>
              <button type="button" data-clay-trail-scheme="japanese" aria-label="Japanese trail colors" title="Japanese trail colors" aria-pressed="false"><span class="clay-flag clay-flag-japanese" aria-hidden="true"></span></button>
            </div>
          </div>
        </div>
      </aside>`;
}

function renderPage(page, ctx) {
  const indexPages = ctx.indexPages || [];
  const indexById = ctx.indexById || new Map(indexPages.map((p) => [p.pageId, p]));
  const slugMap = ctx.slugMap || new Map(indexPages.map((p) => [p.pageId, p.urlSlug || p.pageId]));
  const children = ctx.children || [];
  const nearby = isRegion(page) ? [] : nearbyResorts(page, indexPages, 8);
  const crumbs = breadcrumbs(page, indexById, slugMap);
  const indexable = isIndexable(page);
  const title = pageTitleTag(page);
  const desc = metaDescription(page, { childCount: children.length });
  const publicSlug = urlSlugFor(page, slugMap);
  const canon = canonicalUrl(publicSlug);
  const h1 = displayName(page) || page.pageId;
  const body = articleHtml(page.content);
  const loc = [page.state, page.country].filter(Boolean).join(', ');

  let related = '';
  if (!isRegion(page) && nearby.length) {
    related = '<section class="resort-nearby"><h2>Nearby and same-state resorts</h2><ul>' +
      nearby.map((n) => '<li><a href="' + esc(pageHref(urlSlugFor(n, slugMap))) + '">' + esc(displayName(n)) + '</a></li>').join('') +
      '</ul></section>';
  }
  if (isRegion(page) && children.length) {
    const heading = page.pageType === 'country' ? 'States and regions' : 'Resorts in this region';
    related = '<section class="resort-region-list"><h2>' + esc(heading) + '</h2><ul class="resort-region-links">' +
      children.map((c) => '<li><a href="' + esc(pageHref(urlSlugFor(c, slugMap))) + '">' + esc(displayName(c)) + '</a></li>').join('') +
      '</ul></section>';
  }

  const pageJson = {
    pageId: page.pageId,
    pageType: page.pageType || 'resort',
    title: page.title,
    englishName: page.englishName,
    state: page.state,
    country: page.country,
    book: page.book,
    winterSportsId: page.winterSportsId,
    centroidLat: page.centroidLat,
    centroidLon: page.centroidLon,
    latitude: page.latitude,
    longitude: page.longitude,
    skiNorthAngle: page.skiNorthAngle,
  };

  const robots = indexable ? '' : '  <meta name="robots" content="noindex,follow" />\n';

  return `<!DOCTYPE HTML>
<html lang="en">
<head>
  <script>
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      window['ga-disable-G-KJGNL3KJL0'] = true;
    }
  </script>
  <script async src="https://www.googletagmanager.com/gtag/js?id=G-KJGNL3KJL0"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){ dataLayer.push(arguments); }
    gtag('js', new Date());
    gtag('config', 'G-KJGNL3KJL0');
  </script>
  <meta charset="UTF-8"/>
  <meta name="google-adsense-account" content="ca-pub-4372859798489282">
  <script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4372859798489282" crossorigin="anonymous"></script>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${esc(title)}</title>
${robots}  <meta name="description" content="${esc(desc)}" />
  <link rel="canonical" href="${esc(canon)}" />
  <link rel="icon" href="/assets/logo.webp?v=2" type="image/png" />
  <link rel="stylesheet" href="/css/tailwind-build.css" />
  <link rel="stylesheet" href="/css/index.css" />
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/bootstrap-icons/1.11.3/font/bootstrap-icons.min.css" integrity="sha512-dPXYcDub/aeb08c63jRq/k6GaKccl256JQy/AnOq7CAnEZ9FzSL9wSbcZkMp4R26vBsMLFYH4kQ67/bbV8XaCQ==" crossorigin="anonymous" referrerpolicy="no-referrer" />
  <link rel="stylesheet" href="/wiki/css/style.css?v=15"/>
  <link rel="stylesheet" href="/css/ads.css"/>
  <link rel="stylesheet" href="/css/map-popups.css?v=4"/>
  <link rel="stylesheet" href="/css/index-hero-montage.css?v=59"/>
  <link rel="stylesheet" href="https://unpkg.com/maplibre-gl@5.7.3/dist/maplibre-gl.css">
  <script type="importmap">
    {
      "imports": {
        "three": "https://unpkg.com/three@0.160.0/build/three.module.js",
        "three/addons/": "https://unpkg.com/three@0.160.0/examples/jsm/"
      }
    }
  </script>
  <script type="application/ld+json">${JSON.stringify(jsonLd(page, crumbs, nearby, children, slugMap))}</script>
  <script>window.YWIKI_STATIC = true; window.YWIKI_PAGE_ID = ${JSON.stringify(page.pageId)}; window.YWIKI_URL_SLUG = ${JSON.stringify(publicSlug)};</script>
</head>
<body class="tw-flex tw-min-h-[100vh] tw-flex-col tw-bg-[#fff]" data-gsa-banner="wiki">
  <header class="tw-absolute tw-top-0 tw-z-[100] tw-flex tw-h-[60px] tw-w-full tw-bg-opacity-0 tw-px-[5%] max-lg:tw-mr-auto max-lg:tw-px-4 lg:tw-justify-around">
    <a class="tw-h-[50px] tw-w-[50px] tw-p-[4px]" href="/index.html" aria-label="Global Ski Atlas home">
      <img src="/assets/logo.webp?v=2" alt="Global Ski Atlas" class="tw-object tw-h-full tw-w-full" />
    </a>
    <div class="collapsible-header animated-collapse max-lg:tw-shadow-md" id="collapsed-header-items">
      <div class="header-nav-inner tw-flex tw-h-full tw-w-max tw-flex-wrap tw-gap-5 tw-text-base tw-text-black max-lg:tw-mt-[30px] max-lg:tw-flex-col max-lg:tw-place-items-end max-lg:tw-gap-5 lg:tw-mx-auto lg:tw-place-items-center">
        <a class="header-links" href="/wiki/browse.html">Atlas</a>
        <a class="header-links" href="/TripPlannerMap.html">Driving</a>
        <a class="header-links" href="/SkiResortFacts.html">Statistics</a>
        <a class="header-links" href="/playable/">Ski Game</a>
        <a class="header-links" href="/blog/index.html">Blog</a>
        <a class="header-links" href="/about.html">About</a>
      </div>
    </div>
    <button class="bi bi-list tw-absolute tw-right-3 tw-top-3 tw-z-50 tw-text-3xl tw-text-black lg:tw-hidden" onclick="toggleHeader()" aria-label="menu" id="collapse-btn"></button>
  </header>
  <div class="resort-auth-header">
    <a href="/wiki/main.html" class="resort-browse-link">Main page</a>
    <a href="/wiki/browse.html" class="resort-browse-link">Browse all resorts →</a>
    <a href="/wiki/facts.html" class="resort-browse-link">Harvested facts</a>
    <a class="resort-browse-link" href="/wiki/resort.html?page=${encodeURIComponent(page.pageId)}&amp;edit=1">Edit this page</a>
    <div id="resort-auth-widget" class="resort-auth-widget"></div>
  </div>
  <article class="resort-entry" id="main">
    <header class="resort-header">
      ${breadcrumbHtml(crumbs)}
      <p class="resort-location">${esc(loc)}</p>
      <h1 class="resort-title" id="resort-title">${esc(h1)}</h1>
      <p class="resort-subtitle" id="resort-subtitle">${esc(isRegion(page) ? (page.book || page.title || '') : [page.resortType, page.totalLifts ? page.totalLifts + ' lifts' : '', page.downhillTrails ? page.downhillTrails + ' trails' : ''].filter(Boolean).join(' · '))}</p>
      <p class="resort-play-wrap" id="resort-play-wrap" hidden>
        <a class="sr-ski-game-btn" id="resort-play-link" href="/playable/">3D Ski Game <i class="bi bi-controller"></i></a>
      </p>
      <p class="resort-play-wrap" id="resort-stay-wrap" hidden>
        <a class="sr-ski-game-btn" id="resort-stay-link" target="_blank" rel="noopener noreferrer sponsored">Find hotels nearby</a>
      </p>
    </header>
    <div class="resort-layout">
      ${mapChrome()}
      <div class="resort-facts">
        ${isRegion(page) ? '' : factsTableHtml(page)}
        ${isRegion(page) ? '' : `<section class="harvested-facts" id="harvested-facts" aria-label="Harvested resort facts">
          <h2 class="hf-strip-title">Harvested facts</h2>
          <div id="harvested-facts-body">Loading harvested facts…</div>
        </section>`}
      </div>
      <div class="resort-content">
        ${isRegion(page) ? '' : `<p class="resort-osm-note" id="resort-osm-note">
          Stats sourced from <a href="https://www.openstreetmap.org" target="_blank" rel="noopener" class="resort-osm-link">OpenStreetMap</a>.
          To correct this data, <a id="resort-osm-edit-link" href="https://www.openstreetmap.org/edit" target="_blank" rel="noopener" class="resort-osm-link">edit it in the OSM editor</a>
          (<a href="/blog/how-to-tag-a-ski-resort-in-openstreetmap.html">how to tag a ski resort</a>) — changes sync periodically.
        </p>
        <details class="resort-edit-details resort-osm-actions-wrap" id="resort-osm-actions-wrap">
          <summary class="resort-edit-details-summary">Improve or correct this data</summary>
          <div class="resort-osm-actions" id="resort-osm-actions">
            <button type="button" class="resort-edit-btn resort-btn-flag" id="resort-flag-wrong-btn">Flag as wrong</button>
            <button type="button" class="resort-edit-btn resort-btn-fixed" id="resort-fixed-osm-btn">I fixed this in OSM</button>
            <button type="button" class="resort-edit-btn resort-btn-refresh" id="resort-refresh-data-btn">Refresh from data</button>
          </div>
        </details>`}
        <div class="resort-body js-resort-body">${body}</div>
        ${related}
      </div>
    </div>
    <aside class="gsa-ad" data-gsa-ad="wiki" aria-label="Advertisement" hidden></aside>
  </article>
  <script type="application/json" id="wiki-page-data">${JSON.stringify(pageJson)}</script>
  <script>
    (function (s, t, a, y, twenty, two) {
      s.Stay22 = s.Stay22 || {};
      s.Stay22.params = { lmaID: '6abe4ecf20efb8597f4c40dc' };
      twenty = t.createElement(a);
      two = t.getElementsByTagName(a)[0];
      twenty.async = 1;
      twenty.src = y;
      two.parentNode.insertBefore(twenty, two);
    })(window, document, 'script', 'https://scripts.stay22.com/letmeallez.js');
  </script>
  <script defer src="https://unpkg.com/maplibre-gl@5.7.3/dist/maplibre-gl.js"></script>
  <script type="module" src="/wiki/js/resort-map-init.js?v=36"></script>
  <script type="module" src="/wiki/js/resort-map-layers.js?v=11"></script>
  <script src="/wiki/js/auth.js"></script>
  <script src="/wiki/js/resort-jobs.js?v=2"></script>
  <script>
    (function() {
      var RESPONSIVE_WIDTH = 1024;
      var isHeaderCollapsed = window.innerWidth < RESPONSIVE_WIDTH;
      var collapseBtn = document.getElementById('collapse-btn');
      var collapseHeaderItems = document.getElementById('collapsed-header-items');
      function onHeaderClickOutside(e) {
        if (collapseHeaderItems && !collapseHeaderItems.contains(e.target) && !collapseBtn.contains(e.target)) {
          toggleHeader();
        }
      }
      function toggleHeader() {
        if (!collapseHeaderItems || !collapseBtn) return;
        if (isHeaderCollapsed) {
          collapseHeaderItems.classList.add('opacity-100');
          collapseHeaderItems.style.width = (window.innerWidth <= 480 ? '85vw' : '60vw');
          collapseBtn.classList.remove('bi-list');
          collapseBtn.classList.add('bi-x', 'max-lg:tw-fixed');
          isHeaderCollapsed = false;
          setTimeout(function() { window.addEventListener('click', onHeaderClickOutside); }, 1);
        } else {
          collapseHeaderItems.classList.remove('opacity-100');
          collapseHeaderItems.style.width = '0vw';
          collapseBtn.classList.remove('bi-x', 'max-lg:tw-fixed');
          collapseBtn.classList.add('bi-list');
          isHeaderCollapsed = true;
          window.removeEventListener('click', onHeaderClickOutside);
        }
      }
      window.toggleHeader = toggleHeader;
    })();
  </script>
  <script src="/wiki/js/script.js?v=62"></script>
  <script src="/wiki/js/harvested-facts.js?v=9"></script>
  <script>
    document.addEventListener('DOMContentLoaded', function () {
      if (window.ywikiAuth && typeof ywikiAuth.init === 'function') {
        ywikiAuth.init(function () {
          ywikiAuth.renderWidget('resort-auth-widget');
          if (typeof bindEditDetailsSignIn === 'function') bindEditDetailsSignIn();
          var page = window._ywikiLastPage;
          if (page && typeof bindOsmActionButtons === 'function') bindOsmActionButtons();
        });
      }
    });
  </script>
  <script src="/scripts/site-nav.js?v=8" defer></script>
  <script src="/scripts/adsense.js" defer></script>
  <script src="/scripts/gsa-events.js"></script>
</body>
</html>
`;
}

function writePageFile(outRoot, urlSlug, html) {
  const dir = path.join(outRoot, urlSlug);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), html, 'utf8');
}

function writeSitemap(entries, dest) {
  const body = entries.map((entry) => {
    const loc = typeof entry === 'string' ? entry : entry.loc;
    const lastmod = typeof entry === 'string' ? null : entry.lastmod;
    let block = '  <url>\n    <loc>' + esc(loc) + '</loc>';
    if (lastmod) block += '\n    <lastmod>' + esc(lastmod) + '</lastmod>';
    block += '\n    <changefreq>weekly</changefreq>\n  </url>';
    return block;
  }).join('\n');
  fs.writeFileSync(dest, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + body + '\n</urlset>\n', 'utf8');
}

async function fetchJson(url) {
  let last;
  for (let attempt = 0; attempt < 6; attempt++) {
    const res = await fetch(url, { cache: 'no-store' });
    if (res.ok) return res.json();
    last = new Error(url + ' ' + res.status);
    if (res.status !== 429 && res.status < 500) throw last;
    await new Promise((r) => setTimeout(r, 400 * (attempt + 1) * (attempt + 1)));
  }
  throw last;
}

async function poolMap(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const apiIdx = args.indexOf('--api');
  const apiBase = (apiIdx >= 0 ? args[apiIdx + 1] : '') || SITE;
  const localIndex = path.join(ROOT, 'wiki-index.json');
  let indexData;
  if (fs.existsSync(localIndex)) {
    process.stderr.write('Reading ' + localIndex + '\n');
    indexData = JSON.parse(fs.readFileSync(localIndex, 'utf8'));
  } else {
    const indexUrl = apiBase.replace(/\/$/, '') + '/wiki-index.json';
    process.stderr.write('Fetching ' + indexUrl + '\n');
    try {
      indexData = await fetchJson(indexUrl);
    } catch (err) {
      const fallbackUrl = apiBase.replace(/\/$/, '') + '/api/wiki/index';
      process.stderr.write('Fetching ' + fallbackUrl + '\n');
      indexData = await fetchJson(fallbackUrl);
    }
  }
  const indexPages = indexData.pages || [];
  const selected = selectPages(indexPages, { all });
  process.stderr.write('Selected ' + selected.length + ' pages\n');
  const full = [];
  const failed = [];
  await poolMap(selected, 3, async (meta) => {
    try {
      const page = await fetchJson(apiBase.replace(/\/$/, '') + '/api/wiki/' + encodeURIComponent(meta.pageId));
      if (page && page.pageId) full.push(Object.assign({}, meta, page));
      else failed.push(meta.pageId);
    } catch (e) {
      failed.push(meta.pageId);
    }
  });
  const { urlSlugByPageId, redirects, collisions } = assignUrlSlugs(full);
  for (const page of full) {
    page.urlSlug = urlSlugByPageId.get(page.pageId) || page.pageId;
  }
  const byId = new Map(full.map((p) => [p.pageId, p]));
  const counts = { resort: { indexable: 0, noindex: 0 }, state: { indexable: 0, noindex: 0 }, country: { indexable: 0, noindex: 0 }, other: { indexable: 0, noindex: 0 } };
  const sitemapEntries = [];
  if (fs.existsSync(OUT_DIR)) fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const page of full) {
    const kind = page.pageType === 'state' || page.pageType === 'country' || page.pageType === 'resort' ? page.pageType : 'other';
    const kids = page.pageType === 'state'
      ? full.filter((p) => (p.pageType === 'resort' || !p.pageType) && p.state === page.state && p.country === page.country)
          .sort((a, b) => displayName(a).localeCompare(displayName(b)))
      : page.pageType === 'country'
        ? full.filter((p) => p.pageType === 'state' && p.country === page.country)
            .sort((a, b) => displayName(a).localeCompare(displayName(b)))
        : [];
    const html = renderPage(page, { indexPages: full, indexById: byId, children: kids, slugMap: urlSlugByPageId });
    writePageFile(OUT_DIR, page.urlSlug, html);
    const ok = isIndexable(page);
    counts[kind] = counts[kind] || { indexable: 0, noindex: 0 };
    counts[kind][ok ? 'indexable' : 'noindex'] += 1;
    if (ok) {
      const entry = { loc: canonicalUrl(page.urlSlug) };
      const lm = lastmodDate(page);
      if (lm) entry.lastmod = lm;
      sitemapEntries.push(entry);
    }
  }
  writeSitemap(sitemapEntries, path.join(ROOT, 'sitemap-wiki.xml'));

  const changedPairs = Object.entries(redirects).map(([from, to]) => ({ from, to }));
  const aliases = {};
  for (const [from, to] of Object.entries(redirects)) aliases[to] = from;

  const redirectPayload = {
    generatedAt: new Date().toISOString(),
    changed: changedPairs.length,
    redirects,
    aliases,
    collisions,
    examples: changedPairs.slice(0, 10),
  };
  fs.writeFileSync(path.join(ROOT, 'wiki', 'slug-redirects.json'), JSON.stringify(redirectPayload, null, 2));
  fs.writeFileSync(path.join(ROOT, 'lambda', 'wiki-api', 'slug-aliases.json'), JSON.stringify(aliases, null, 2));
  fs.writeFileSync(path.join(ROOT, 'lib', 'slug-aliases.json'), JSON.stringify(aliases, null, 2));

  const report = {
    written: full.length,
    failed,
    indexable: sitemapEntries.length,
    noindex: full.length - sitemapEntries.length,
    counts,
    slugsChanged: changedPairs.length,
    collisions: collisions.length,
    collisionSample: collisions.slice(0, 20),
    slugExamples: changedPairs.slice(0, 10),
  };
  fs.writeFileSync(path.join(OUT_DIR, '_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

module.exports = {
  slug,
  pageHref,
  canonicalUrl,
  urlSlugFor,
  displayName,
  isNumericTitle,
  wordCount,
  isIndexable,
  nearbyResorts,
  pageTitleTag,
  metaDescription,
  factsTableHtml,
  articleHtml,
  renderPage,
  selectPages,
  writePageFile,
  breadcrumbs,
  assignUrlSlugs,
  lastmodDate,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
