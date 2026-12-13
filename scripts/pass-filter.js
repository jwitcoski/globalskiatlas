/**
 * Shared resort filter backed by atlas-ResortFacts.
 * One selection is carried across pages and applied to map/search results.
 */
const STORAGE_KEY = "gsa-resort-filter";
const LEGACY_STORAGE_KEY = "gsa-pass-filter";
const FACTS_URLS = [
  "/api/wiki/resorts/facts/filter-index",
  "https://globalskiatlas.com/api/wiki/resorts/facts/filter-index"
];
const ALL = "all";

let byId = null;
let options = { passes: [], facts: [] };
let loadPromise = null;
let filter = null;
let loadError = "";
const listeners = new Set();

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
}

function legacySelection(value) {
  const map = {
    epic: "pass:Epic",
    ikon: "pass:Ikon",
    indy: "pass:Indy",
    mountain_collective: "pass:Mountain Collective",
    mc: "pass:Mountain Collective"
  };
  return map[String(value || "").toLowerCase()] || value;
}

function isSelectionKnown(id) {
  if (id === ALL) return true;
  if (id.startsWith("pass:")) return options.passes.includes(id.slice(5));
  if (id.startsWith("amenity:")) return options.facts.some((o) => o.id === id.slice(8));
  return false;
}

function readStored() {
  try {
    if (typeof location !== "undefined") {
      const query = new URLSearchParams(location.search);
      const direct = query.get("filter");
      const pass = query.get("pass");
      if (direct || pass) {
        const passValue = pass && !pass.includes(":") ? `pass:${pass}` : pass;
        const next = legacySelection(direct || passValue);
        try { localStorage.setItem(STORAGE_KEY, next); } catch { /* private mode */ }
        return next;
      }
    }
    if (typeof localStorage !== "undefined") {
      const stored = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
      const next = legacySelection(stored);
      if (next === ALL || next.startsWith("pass:") || next.startsWith("amenity:")) return next;
    }
  } catch { /* storage blocked */ }
  return ALL;
}

export function getPassFilter() {
  if (filter == null) filter = readStored();
  return filter;
}

export function setPassFilter(id) {
  const next = legacySelection(id) || ALL;
  if (next !== ALL && !next.startsWith("pass:") && !next.startsWith("amenity:")) return;
  if (next === getPassFilter()) return;
  filter = next;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STORAGE_KEY, next);
  } catch { /* private mode */ }
  listeners.forEach((fn) => fn(next));
}

export function onPassFilterChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function factsForId(winterSportsId) {
  if (!byId || winterSportsId == null || winterSportsId === "") return { passes: [], facts: [] };
  return byId[String(winterSportsId)] || { passes: [], facts: [] };
}

export function passesForId(winterSportsId) {
  return factsForId(winterSportsId).passes;
}

export function filterTokensForId(winterSportsId) {
  const row = factsForId(winterSportsId);
  return [
    ...row.passes.map((pass) => `pass:${pass}`),
    ...row.facts.map((fact) => `amenity:${fact}`)
  ].join("\n");
}

export function matchesPass(passes, active = getPassFilter()) {
  if (!active || active === ALL) return true;
  if (active.startsWith("pass:")) return (Array.isArray(passes) ? passes : []).includes(active.slice(5));
  return false;
}

export function matchesResort(winterSportsId, passes = passesForId(winterSportsId), active = getPassFilter()) {
  if (!active || active === ALL) return true;
  if (active.startsWith("pass:")) return (Array.isArray(passes) ? passes : []).includes(active.slice(5));
  if (active.startsWith("amenity:")) return factsForId(winterSportsId).facts.includes(active.slice(8));
  return true;
}

export function tierPassFilter(tier, active = getPassFilter()) {
  const tierExpr = ["==", ["get", "_tier"], tier];
  if (!active || active === ALL) return tierExpr;
  return ["all", tierExpr, ["in", active, ["get", "_filter"]]];
}

export function pmtilesResortFilter(active = getPassFilter()) {
  if (!active || active === ALL || !byId) return null;
  const ids = Object.keys(byId).filter((id) => matchesResort(id, undefined, active));
  return ["in", ["to-string", ["get", "winter_sports_id"]], ["literal", ids]];
}

export function passBadgeLabel(id) {
  if (id === "Mountain Collective") return "MC";
  const parts = String(id || "").trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return parts.map((part) => part[0] || "").join("").slice(0, 2).toUpperCase();
}

export async function loadPassAffiliations(url) {
  if (byId) return byId;
  if (!loadPromise) {
    loadPromise = (async () => {
      const urls = url ? [url] : FACTS_URLS;
      let lastError;
      for (const candidate of urls) {
        try {
          const response = await fetch(candidate);
          if (!response.ok) throw new Error(`Resort filter load failed: ${response.status}`);
          return await response.json();
        } catch (error) {
          lastError = error;
        }
      }
      throw lastError || new Error("Resort filter load failed");
    })()
      .then((json) => {
        byId = json.by_id || {};
        options = { passes: json.passes || [], facts: json.filterOptions || [] };
        if (!isSelectionKnown(getPassFilter())) setPassFilter(ALL);
        listeners.forEach((fn) => fn(getPassFilter()));
        return byId;
      })
      .catch((error) => {
        loadError = error instanceof Error ? error.message : String(error);
        console.warn("[resort-filter] unable to load DynamoDB filter index:", error);
        byId = {};
        return byId;
      });
  }
  return loadPromise;
}

/** Test hook. Production pages load the DynamoDB-backed index. */
export function setPassIndex(index, nextOptions) {
  byId = index || {};
  options = nextOptions || {
    passes: [...new Set(Object.values(byId).flatMap((row) => row.passes || []))].sort(),
    facts: []
  };
  loadPromise = Promise.resolve(byId);
  listeners.forEach((fn) => fn(getPassFilter()));
}

function ensureStyles() {
  if (typeof document === "undefined" || document.getElementById("gsa-resort-filter-css")) return;
  const style = document.createElement("style");
  style.id = "gsa-resort-filter-css";
  style.textContent = `
.pass-filter { display: flex; align-items: center; min-width: 190px; }
.resort-filter-select {
  width: 100%; min-height: 40px; border: 1px solid #cbd5e1; border-radius: 8px;
  background: #fff; color: #111827; padding: 7px 30px 7px 10px;
  font: 600 12px/1.2 system-ui, sans-serif; cursor: pointer;
}
.resort-filter-status { width: 100%; color: #64748b; font: 500 11px/1.2 system-ui, sans-serif; }
.search-box .pass-filter, .pass-filter-float {
  padding: 6px; background: rgba(255,255,255,.94); border-radius: 10px;
  box-shadow: 0 2px 8px rgba(0,0,0,.15);
}
.search-box .pass-filter { margin-bottom: 6px; }
.pass-filter-float {
  position: absolute; top: 12px; left: 50%; transform: translateX(-50%);
  z-index: 1000; width: max-content; max-width: calc(100% - 24px);
}
.hero-search { flex-wrap: wrap; }
.hero-search > .pass-filter { flex: 1 0 100%; }
`;
  document.head.appendChild(style);
}

export function mountPassFilter(root) {
  ensureStyles();
  const el = typeof root === "string" ? document.querySelector(root) : root;
  if (!el || el.dataset.resortFilterMounted) return el;
  el.dataset.resortFilterMounted = "1";
  el.classList.add("pass-filter");
  if (!el.getAttribute("role")) el.setAttribute("role", "group");
  if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", "Resort filter");
  const paint = () => {
    const current = isSelectionKnown(getPassFilter()) ? getPassFilter() : ALL;
    if (loadError) {
      el.innerHTML = `<div class="resort-filter-status" role="status">Filters unavailable: ${escapeHtml(loadError)}</div>`;
      return;
    }
    const passOptions = options.passes.map((pass) =>
      `<option value="${escapeHtml(`pass:${pass}`)}">${escapeHtml(pass)}</option>`
    ).join("");
    const factOptions = options.facts.map((fact) =>
      `<option value="${escapeHtml(`amenity:${fact.id}`)}">${escapeHtml(fact.label)}</option>`
    ).join("");
    el.innerHTML =
      '<select class="resort-filter-select" aria-label="Filter resorts">' +
      `<option value="${ALL}">All resorts</option>` +
      (passOptions ? `<optgroup label="Passes">${passOptions}</optgroup>` : "") +
      (factOptions ? `<optgroup label="Resort features">${factOptions}</optgroup>` : "") +
      "</select>";
    const select = el.firstElementChild;
    select.value = current;
    select.addEventListener("change", () => setPassFilter(select.value));
  };
  paint();
  onPassFilterChange(paint);
  return el;
}

/** Put the resort filter in #pass-filter, else above #searchBox, else on the map. */
export function placePassFilterNear(mapEl) {
  ensureStyles();
  const existing = document.getElementById("pass-filter");
  if (existing) return mountPassFilter(existing);
  const mapNode = typeof mapEl === "string" ? document.getElementById(mapEl) : mapEl;
  const search = document.getElementById("searchBox");
  if (search && mapNode && search.parentElement === mapNode.parentElement) {
    const bar = document.createElement("div");
    bar.id = "pass-filter";
    search.insertBefore(bar, search.firstChild);
    return mountPassFilter(bar);
  }
  if (!mapNode || !mapNode.parentElement) return null;
  const parent = mapNode.parentElement;
  if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
  const bar = document.createElement("div");
  bar.id = "pass-filter";
  bar.className = "pass-filter-float";
  parent.appendChild(bar);
  return mountPassFilter(bar);
}
