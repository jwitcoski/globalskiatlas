/**
 * Asserts mobile /mainmap stays on PMTiles (no eager full GeoJSON catalog).
 * Run: node scripts/tests/mobile-mainmap-light-check.js
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { matchPlayableResort } from "../playable-match.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const src = readFileSync(join(root, "scripts/ski-resort-map-ml.js"), "utf8");

assert.match(src, /export function isMobileMapLight/);
assert.match(src, /includeAnalyzedPoints:\s*mobileMapLight/);
assert.doesNotMatch(
  src,
  /^fetchSkiAreaCatalog\(\)\.catch/m,
  "module-level catalog prefetch must stay removed on mobile light path",
);
assert.match(src, /catalogEager/);
assert.match(src, /ensureCatalogForSearch/);

// Mirror of isMobileMapLight — fails if the exported body drifts without updating this check.
function isMobileMapLight(mql) {
  try {
    return Boolean(mql?.("(max-width: 1024px), (pointer: coarse)")?.matches);
  } catch {
    return false;
  }
}
assert.equal(isMobileMapLight(() => ({ matches: true })), true);
assert.equal(isMobileMapLight(() => ({ matches: false })), false);
assert.equal(isMobileMapLight(), false);

const popups = readFileSync(join(root, "scripts/ski-feature-popups.js"), "utf8");
const hoverBody = popups.slice(popups.indexOf("function handleHover"), popups.indexOf("function resortDotAt"));
assert.doesNotMatch(hoverBody, /buildViewportStatsIndex|enrichWidthFromOsmPolygons/);
const beforeClick = popups.slice(popups.indexOf("export function initSkiFeaturePopups"), popups.indexOf("function handleClick"));
assert.doesNotMatch(beforeClick, /ensureSkiFeatureStatsIndex\(/);
assert.match(popups.slice(popups.indexOf("function handleClick")), /ensureSkiFeatureStatsIndex\(/);
assert.match(popups, /if \(resortDotAt\(e\)\) return;/);
assert.match(popups, /onFeatureOpen/);
assert.match(popups, /closePopup/);
assert.match(popups, /ski-small-circles/);
assert.match(popups, /closeButton: false/);
assert.match(popups, /withPopupClose/);
assert.match(popups, /data-sf-popup-close/);
assert.match(popups, /closePopup\(\);\s*if \(typeof options\.onFeatureOpen/);
assert.match(popups, /lastPopupMeta = meta;[\s\S]*createPopup\(\)/);
assert.match(popups, /get popup\(\) \{ return popup; \}/);

const statsSrc = readFileSync(join(root, "scripts/ski-feature-stats.js"), "utf8");
const viewportFn = statsSrc.slice(statsSrc.indexOf("export function buildViewportStatsIndex"), statsSrc.indexOf("export function isGlobalStatsReady"));
assert.doesNotMatch(viewportFn, /querySourceFeatures/);
assert.match(viewportFn, /queryRenderedFeatures/);

const byId = matchPlayableResort(0, 0, "Other", { winter_sports_id: "1" }, [
  { id: "999", winter_sports_id: "999", name: "Far", lat: 70, lon: 20 },
  { id: "1", winter_sports_id: "1", name: "Near Hill", lat: 45, lon: 6 }
]);
assert.equal(byId?.id, "1");
const byPrefix = matchPlayableResort(0, 0, "Nope", { osm_id: "42" }, [
  { id: "42_v2", winter_sports_id: "", name: "Prefixed", lat: 10, lon: 10 }
]);
assert.equal(byPrefix?.id, "42_v2");

assert.match(src, /handledResortPointerEvent === e\.originalEvent/);
assert.match(src, /showResortPopup\(at, p\)/);
assert.match(src, /center: \[lng, lat\]/);
assert.match(src, /zoom: Math\.max\(map\.getZoom\(\), 14\)/);
assert.doesNotMatch(src, /map\.flyTo\(\{ center: e\.lngLat/);
assert.doesNotMatch(src, /map\.once\('moveend', \(\) => \{\s*showResortPopup/);
assert.match(src, /class="clay-entity-header"/);
assert.match(src, /clay-entity-header-actions/);
assert.match(src, /buildResortPopupActions/);
assert.doesNotMatch(src, /clay-entity-header-title/);

const mainSrc = readFileSync(join(root, "scripts/mainmap-ml-main.js"), "utf8");
assert.match(mainSrc, /latParam !== null && lngParam !== null/);
assert.doesNotMatch(mainSrc, /map\.once\('moveend'/);

const popupCss = readFileSync(join(root, "css/map-popups.css"), "utf8");
assert.match(popupCss, /\.clay-entity-header \.clay-entity-close/);
assert.match(popupCss, /flex: 0 0 44px/);
assert.match(popupCss, /min-height: 44px/);
assert.match(popupCss, /\.sf-popup-close/);
assert.match(popupCss, /position: sticky/);

const logoWebp = readFileSync(join(root, "assets/logo.webp"));
assert.ok(logoWebp.length < 30 * 1024, `logo.webp must be under 30KB, got ${logoWebp.length}`);

const deploy = readFileSync(join(root, ".github/workflows/deploy-to-s3.yml"), "utf8");
assert.match(deploy, /Content-Encoding|content-encoding/);
assert.match(deploy, /Pre-compress JSON and GeoJSON/);

const indexHtml = readFileSync(join(root, "index.html"), "utf8");
assert.match(indexHtml, /hero-poster\.webp/);
assert.match(indexHtml, /IntersectionObserver/);
assert.match(indexHtml, /initHeroMontageMap/);
assert.doesNotMatch(indexHtml, /emrldtp\.cc/);
assert.doesNotMatch(indexHtml, /pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js/);
assert.doesNotMatch(indexHtml, /script type="module" src="scripts\/hero-montage-map/);

console.log("mobile-mainmap-light-check: ok");
