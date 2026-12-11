/**
 * Shared wiki pageId / URL slug helpers.
 * Transliterate accented letters before stripping so ø→o, æ→ae, etc.
 */
'use strict';

const SPECIAL = {
  ø: 'o',
  æ: 'ae',
  å: 'a',
  ß: 'ss',
  ł: 'l',
  đ: 'd',
  þ: 'th',
  œ: 'oe',
  Ø: 'o',
  Æ: 'ae',
  Å: 'a',
  Ł: 'l',
  Đ: 'd',
  Þ: 'th',
  Œ: 'oe',
};

function slug(str) {
  if (str == null || str === '') return '';
  let s = String(str);
  s = s.replace(/[øæåßłđþœØÆÅŁĐÞŒ]/g, (ch) => SPECIAL[ch] || ch);
  s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Preferred public URL slug for a wiki page (does not mutate DynamoDB pageId).
 * Returns null when the page lacks enough fields to rebuild a slug.
 */
function preferredUrlSlug(p) {
  if (!p) return null;
  if (p.pageType === 'country') {
    const c = slug(p.country || p.title || p.englishName);
    return c ? 'country-' + c : null;
  }
  if (p.pageType === 'state') {
    const s = slug(p.state || p.title);
    const c = slug(p.country);
    return s && c ? 'state-' + s + '-' + c : null;
  }
  if (p.pageType === 'continent') {
    const book = slug(String(p.book || p.title || '').replace(/\//g, '-'));
    return book ? 'continent-' + book : null;
  }
  const name = String(p.title || p.englishName || '').trim();
  const nameSlug = slug(name);
  if (!nameSlug) return null;
  const stateSlug = p.state ? slug(p.state) : '';
  const countrySlug = p.country ? slug(p.country) : '';
  if (stateSlug) return nameSlug + '-' + stateSlug;
  if (countrySlug) return nameSlug + '-' + countrySlug;
  return nameSlug;
}

/**
 * Assign unique public URL slugs for a list of pages.
 * On collision, appends country then region, then a numeric suffix.
 * Returns { urlSlugByPageId, redirects (oldPageId→urlSlug), collisions[] }.
 */
function assignUrlSlugs(pages) {
  const byBase = new Map();
  for (const p of pages || []) {
    if (!p || !p.pageId) continue;
    const base = preferredUrlSlug(p);
    if (!base) continue;
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(p);
  }

  const urlSlugByPageId = new Map();
  const collisions = [];

  for (const [base, group] of byBase) {
    const sorted = group.slice().sort((a, b) => {
      if (a.pageId === base) return -1;
      if (b.pageId === base) return 1;
      return String(a.pageId).localeCompare(String(b.pageId));
    });
    const used = new Set();
    for (const p of sorted) {
      let neu = base;
      if (used.has(neu)) {
        const ctry = slug(p.country);
        const reg = slug(p.region);
        if (ctry && !used.has(base + '-' + ctry)) neu = base + '-' + ctry;
        else if (reg && !used.has(base + '-' + reg)) neu = base + '-' + reg;
        else {
          const root = base + '-' + (ctry || reg || 'x');
          let n = 2;
          neu = root + '-' + n;
          while (used.has(neu)) {
            n += 1;
            neu = root + '-' + n;
          }
        }
        collisions.push({
          base,
          pageId: p.pageId,
          title: p.title || null,
          country: p.country || null,
          region: p.region || null,
          resolved: neu,
        });
      }
      used.add(neu);
      urlSlugByPageId.set(p.pageId, neu);
    }
  }

  for (const p of pages || []) {
    if (p && p.pageId && !urlSlugByPageId.has(p.pageId)) {
      urlSlugByPageId.set(p.pageId, p.pageId);
    }
  }

  const redirects = {};
  for (const [pageId, urlSlug] of urlSlugByPageId) {
    if (pageId !== urlSlug) redirects[pageId] = urlSlug;
  }

  return { urlSlugByPageId, redirects, collisions };
}

function lastmodDate(page) {
  const raw = page && (page.updatedAt || page.updated_at || page.createdAt);
  if (!raw) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

module.exports = {
  slug,
  preferredUrlSlug,
  assignUrlSlugs,
  lastmodDate,
  SPECIAL,
};
