#!/usr/bin/env node
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  isNumericTitle,
  wordCount,
  isIndexable,
  nearbyResorts,
  pageTitleTag,
  renderPage,
  selectPages,
  writePageFile,
  canonicalUrl,
  slug,
  assignUrlSlugs,
} = require('./generate-wiki-pages.js');

const long = Array.from({ length: 160 }, (_, i) => 'word' + i).join(' ');

const indexable = {
  pageId: 'mt-bachelor-oregon',
  pageType: 'resort',
  title: 'Mt. Bachelor',
  englishName: 'Mt. Bachelor',
  state: 'Oregon',
  country: 'United States of America',
  resortType: 'downhill ski resort',
  content: long,
  downhillTrails: '137',
  totalLifts: '15',
  skiableTerrainAcres: 1779,
  verticalDropM: 1050,
  highElevationM: 2764,
  lowElevationM: 1714,
  website: 'https://www.mtbachelor.com/',
  centroidLat: 43.98,
  centroidLon: -121.68,
  trailsEasy: '25',
  trailsIntermediate: '67',
  trailsAdvanced: '37',
  region: 'north-america/us/oregon',
};

const shortPage = Object.assign({}, indexable, { pageId: 'tiny-hill-oregon', content: 'Too short.' });
const notDownhill = Object.assign({}, indexable, { pageId: 'nordic-only-oregon', resortType: 'not a downhill ski resort' });
const numeric = Object.assign({}, indexable, { pageId: '12345-oregon', title: '12345', englishName: '' });
const statePage = {
  pageId: 'state-oregon-united-states-of-america',
  pageType: 'state',
  title: 'Oregon',
  state: 'Oregon',
  country: 'United States of America',
  content: long,
};

assert.strictEqual(isNumericTitle(numeric), true);
assert.ok(wordCount(long) >= 150);
assert.strictEqual(isIndexable(indexable), true);
assert.strictEqual(isIndexable(shortPage), false);
assert.strictEqual(isIndexable(notDownhill), false);
assert.strictEqual(isIndexable(numeric), false);
assert.strictEqual(isIndexable(statePage), true);
assert.strictEqual(isIndexable(Object.assign({}, statePage, { content: 'Add an overview.' })), false);

const title = pageTitleTag(indexable);
assert.ok(title.includes('Mt. Bachelor Ski Resort, Oregon'));
assert.ok(title.includes('Global Ski Atlas'));

const index = [
  indexable,
  { pageId: 'hoodoo-oregon', pageType: 'resort', title: 'Hoodoo', state: 'Oregon', country: 'United States of America', centroidLat: 44.4, centroidLon: -121.87 },
  { pageId: 'mt-hood-meadows-oregon', pageType: 'resort', title: 'Mt. Hood Meadows', state: 'Oregon', country: 'United States of America', centroidLat: 45.33, centroidLon: -121.66 },
];
const near = nearbyResorts(indexable, index, 8);
assert.ok(near.length >= 2);
assert.ok(near.every((p) => p.pageId !== indexable.pageId));

const html = renderPage(indexable, { indexPages: index.concat([statePage]), children: [] });
assert.strictEqual((html.match(/<h1\b/g) || []).length, 1);
assert.ok(html.includes('<link rel="canonical" href="' + canonicalUrl('mt-bachelor-oregon') + '"'));
assert.ok(html.includes('<table class="resort-facts-table">'));
assert.ok(html.includes('id="resort-map-aside"'));
assert.ok(html.includes('id="resort-map-expand-btn"'));
assert.ok(html.includes('id="resort-clay-stage"'));
assert.ok(html.includes('harvested-facts'));
assert.ok(html.includes('data-gsa-ad="wiki"'));
assert.ok(html.includes('/scripts/adsense.js'));
assert.ok(html.includes('/scripts/bot-guard.js'));
assert.ok(html.includes('gsaBootGa()'));
assert.ok(!html.includes('googletagmanager.com/gtag/js?id=G-KJGNL3KJL0'));
assert.ok(html.indexOf('id="resort-clay-stage"') < html.indexOf('data-gsa-ad="wiki"'));
assert.ok(html.includes('switchMapTab'));
assert.ok(html.includes('importmap'));
assert.ok(!html.includes('noindex'));
assert.ok(html.includes('SkiResort'));

const noindexHtml = renderPage(shortPage, { indexPages: index, children: [] });
assert.ok(noindexHtml.includes('noindex,follow'));

const selected = selectPages([
  indexable,
  { pageId: 'kvitfjell-oppland', pageType: 'resort', region: 'europe/norway', title: 'Kvitfjell' },
  statePage,
], { all: false });
assert.ok(selected.some((p) => p.pageId === 'mt-bachelor-oregon'));
assert.ok(!selected.some((p) => p.pageId === 'kvitfjell-oppland'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-r-'));
writePageFile(tmp, 'mt-bachelor-oregon', html);
assert.ok(fs.existsSync(path.join(tmp, 'mt-bachelor-oregon', 'index.html')));
assert.ok(!fs.existsSync(path.join(tmp, 'no-such-slug', 'index.html')));
fs.rmSync(tmp, { recursive: true, force: true });

assert.strictEqual(slug('Sør-Trøndelag'), 'sor-trondelag');
assert.strictEqual(slug('Såslia alpinanlegg'), 'saslia-alpinanlegg');
assert.strictEqual(slug('Graubünden'), 'graubunden');
assert.strictEqual(slug('Jämtland'), 'jamtland');
assert.strictEqual(slug('Østfold'), 'ostfold');
assert.strictEqual(slug('weiß'), 'weiss');

const assigned = assignUrlSlugs([
  { pageId: 'oppdal-skisenter-sr-trndelag', title: 'Oppdal Skisenter', state: 'Sør-Trøndelag', country: 'Norway', pageType: 'resort' },
  { pageId: 'sslia-alpinanlegg-sr-trndelag', title: 'Såslia alpinanlegg', state: 'Sør-Trøndelag', country: 'Norway', pageType: 'resort' },
]);
assert.strictEqual(assigned.urlSlugByPageId.get('oppdal-skisenter-sr-trndelag'), 'oppdal-skisenter-sor-trondelag');
assert.strictEqual(assigned.urlSlugByPageId.get('sslia-alpinanlegg-sr-trndelag'), 'saslia-alpinanlegg-sor-trondelag');
assert.strictEqual(assigned.redirects['oppdal-skisenter-sr-trndelag'], 'oppdal-skisenter-sor-trondelag');

console.log('generate-wiki-pages.check.js ok');
