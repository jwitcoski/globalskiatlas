import { foldDiacritics, escapeHtml } from "./utils.js";
import {
  loadPassAffiliations,
  passesForId,
  matchesResort,
  getPassFilter,
  mountPassFilter,
  onPassFilterChange,
} from "./pass-filter.js";

const REGION_TYPES = new Set(["country", "state", "continent"]);
const MAX_SUGGESTIONS = 8;

function displayName(p) {
  if (!p) return "";
  const en = String(p.englishName || "").trim();
  const local = String(p.title || p.name || "").trim();
  if (en && local && en !== local) return `${en} (${local})`;
  return en || local || p.pageId || "";
}

function wikiHref(pageId) {
  if (!pageId) return "/wiki/browse.html";
  return `/wiki/resort.html?page=${encodeURIComponent(pageId)}`;
}

function mapHref(q) {
  const resortFilter = getPassFilter();
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (resortFilter && resortFilter !== "all") params.set("filter", resortFilter);
  const qs = params.toString();
  return qs ? `/mainmap.html?${qs}` : "/mainmap.html";
}

function searchable(row) {
  return foldDiacritics(row.searchText || row.name).toLowerCase();
}

function matchRows(rows, rawQ) {
  const q = foldDiacritics(rawQ).toLowerCase().trim();
  if (!q) return [];
  const scored = [];
  for (const row of rows) {
    const hay = searchable(row);
    if (!hay.includes(q) || !matchesResort(row.ws, row.passes)) continue;
    let score = 1;
    if (hay.startsWith(q)) score = 3;
    else if (hay.includes(` ${q}`)) score = 2;
    scored.push({ row, score });
  }
  scored.sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name));
  return scored.slice(0, MAX_SUGGESTIONS).map((s) => s.row);
}

async function loadResortRows() {
  const res = await fetch("/api/wiki/index", { cache: "no-store" });
  if (!res.ok) throw new Error(`wiki index ${res.status}`);
  const data = await res.json();
  const pages = Array.isArray(data) ? data : data?.pages || [];
  return pages
    .filter((p) => p?.pageId && !REGION_TYPES.has(p.pageType))
    .map((p) => {
      const name = displayName(p);
      const loc = [p.state, p.country].filter(Boolean).join(", ");
      const ws = p.winterSportsId || p.winter_sports_id || "";
      return {
        name,
        loc,
        pageId: p.pageId,
        ws,
        passes: [],
        searchText: [name, p.englishName, p.title, p.state, p.country].filter(Boolean).join(" "),
      };
    });
}

function bindHomeSearch(rows, catalogOk) {
  const form = document.getElementById("home-search");
  const input = document.getElementById("home-search-q");
  const dropdown = document.getElementById("home-search-dropdown");
  if (!form || !input || !dropdown) return;

  let selectedIndex = -1;
  let currentMatches = [];

  function setActiveDesc() {
    const id = selectedIndex >= 0 ? `home-search-opt-${selectedIndex}` : "";
    if (id) input.setAttribute("aria-activedescendant", id);
    else input.removeAttribute("aria-activedescendant");
  }

  function hide() {
    dropdown.classList.remove("visible");
    dropdown.innerHTML = "";
    selectedIndex = -1;
    currentMatches = [];
    setActiveDesc();
  }

  function goWiki(row) {
    if (!row?.pageId) return;
    window.location.assign(wikiHref(row.pageId));
  }

  function goMap(q) {
    window.location.assign(mapHref(q));
  }

  function showMessage(text) {
    currentMatches = [];
    selectedIndex = -1;
    dropdown.innerHTML = `<div class="search-item search-empty" role="option">${escapeHtml(text)}</div>`;
    dropdown.classList.add("visible");
    setActiveDesc();
  }

  function render(matches, rawQ) {
    currentMatches = matches;
    selectedIndex = -1;
    const q = String(rawQ || "").trim();
    if (!catalogOk) {
      showMessage("Resort catalog unavailable. Search the map instead.");
      return;
    }
    if (!q) {
      hide();
      return;
    }
    if (!currentMatches.length) {
      showMessage("No matching resorts");
      return;
    }
    dropdown.innerHTML = currentMatches
      .map((r, i) => {
        const loc = r.loc ? `<span class="home-search-loc">${escapeHtml(r.loc)}</span>` : "";
        return `<div class="search-item" id="home-search-opt-${i}" data-index="${i}" role="option">${escapeHtml(r.name)}${loc}</div>`;
      })
      .join("");
    dropdown.classList.add("visible");
    dropdown.querySelectorAll(".search-item").forEach((el, i) => {
      el.addEventListener("mousedown", (e) => {
        e.preventDefault();
        goWiki(currentMatches[i]);
      });
    });
    setActiveDesc();
  }

  input.setAttribute("aria-controls", "home-search-dropdown");
  input.setAttribute("aria-autocomplete", "list");

  input.addEventListener("input", () => render(matchRows(rows, input.value), input.value));
  input.addEventListener("focus", () => {
    const q = String(input.value || "").trim();
    if (q) render(matchRows(rows, q), q);
  });
  input.addEventListener("keydown", (e) => {
    if (!dropdown.classList.contains("visible") || !currentMatches.length) {
      if (e.key === "Escape") hide();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      selectedIndex = Math.min(selectedIndex + 1, currentMatches.length - 1);
      dropdown.querySelectorAll(".search-item").forEach((el, i) => el.classList.toggle("active", i === selectedIndex));
      setActiveDesc();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      selectedIndex = Math.max(selectedIndex - 1, -1);
      dropdown.querySelectorAll(".search-item").forEach((el, i) => el.classList.toggle("active", i === selectedIndex));
      setActiveDesc();
    } else if (e.key === "Escape") {
      hide();
    } else if (e.key === "Enter" && selectedIndex >= 0) {
      e.preventDefault();
      goWiki(currentMatches[selectedIndex]);
    }
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = String(input.value || "").trim();
    const matches = currentMatches.length ? currentMatches : matchRows(rows, q);
    const pick = selectedIndex >= 0 ? matches[selectedIndex] : matches[0];
    if (pick) goWiki(pick);
    else goMap(q);
  });
  document.addEventListener("click", (e) => {
    if (!form.contains(e.target)) hide();
  });
  onPassFilterChange(() => {
    const q = String(input.value || "").trim();
    if (q) render(matchRows(rows, q), q);
  });
}

const form = document.getElementById("home-search");
if (form) {
  const bar = document.createElement("div");
  bar.id = "pass-filter";
  form.insertBefore(bar, form.firstChild);
  mountPassFilter(bar);
  Promise.all([loadResortRows(), loadPassAffiliations()])
    .then(([rows]) => {
      rows.forEach((row) => {
        row.passes = passesForId(row.ws);
        if (row.passes.length) row.searchText = `${row.searchText} ${row.passes.join(" ")}`;
      });
      bindHomeSearch(rows, true);
    })
    .catch((err) => {
      console.warn("[home-search] catalog skipped", err);
      bindHomeSearch([], false);
    });
}
