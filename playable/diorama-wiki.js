(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && root.document) api.init(root);
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  function joinPath(catalog, world) {
    var resorts = catalog && Array.isArray(catalog.resorts) ? catalog.resorts : [];
    return resorts.find(function (row) { return row && row.id === world; }) || null;
  }

  function requireOk(response, label) {
    if (!response || !response.ok) throw new Error(label + " unavailable");
    return response.json();
  }

  async function loadEssay(world, fetchImpl) {
    if (!world) throw new Error("No resort selected");
    var load = fetchImpl || fetch;
    var catalog = await requireOk(await load("/clay_scenes/catalog.json", { cache: "no-store" }), "Resort catalog");
    var scene = joinPath(catalog, world);
    if (!scene || !scene.winter_sports_id) throw new Error("Wiki page not linked");

    var factUrl = "/api/wiki/resorts/facts?" + new URLSearchParams({ winterSportsId: scene.winter_sports_id });
    var facts = await requireOk(await load(factUrl, { cache: "no-store" }), "Wiki resort link");
    var rows = facts && Array.isArray(facts.resorts) ? facts.resorts : [];
    if (!rows[0] || !rows[0].pageId) throw new Error("Wiki page not found");

    var pageId = rows[0].pageId;
    var page = await requireOk(await load("/api/wiki/" + encodeURIComponent(pageId), { cache: "no-store" }), "Wiki essay");
    return {
      pageId: pageId,
      title: page.englishName || page.title || scene.display_name || "Resort story",
      content: page.content || "",
      href: "/wiki/r/" + encodeURIComponent(page.urlSlug || pageId) + "/"
    };
  }

  function sanitizeStory(html, documentRef) {
    var allowed = new Set(["A", "B", "BLOCKQUOTE", "BR", "CODE", "EM", "H2", "H3", "H4", "I", "LI", "OL", "P", "PRE", "STRONG", "UL"]);
    var template = documentRef.createElement("template");
    template.innerHTML = html;

    Array.from(template.content.querySelectorAll("script, style, iframe, object, embed")).forEach(function (node) {
      node.remove();
    });
    Array.from(template.content.querySelectorAll("*")).forEach(function (node) {
      if (!allowed.has(node.tagName)) {
        node.replaceWith.apply(node, Array.from(node.childNodes));
        return;
      }
      Array.from(node.attributes).forEach(function (attribute) {
        if (node.tagName !== "A" || attribute.name !== "href") node.removeAttribute(attribute.name);
      });
      if (node.tagName === "A") {
        var href = node.getAttribute("href") || "";
        if (!/^(https?:|\/|#)/i.test(href)) node.removeAttribute("href");
        else {
          node.setAttribute("rel", "noopener noreferrer");
          node.setAttribute("target", "_blank");
        }
      }
    });
    return template.innerHTML;
  }

  function init(win) {
    var doc = win.document;
    var button = doc.getElementById("open-ski-area-story");
    var dialog = doc.getElementById("diorama-story");
    if (!button || !dialog) return;
    var title = doc.getElementById("diorama-story-title");
    var status = dialog.querySelector(".diorama-story-status");
    var body = dialog.querySelector(".diorama-story-body");
    var source = dialog.querySelector(".diorama-story-source");
    var sourceLink = source.querySelector("a");
    var world = new URLSearchParams(win.location.search).get("world") || "";
    if (!world) button.hidden = true;

    function close() {
      dialog.close();
    }

    dialog.querySelector(".close").addEventListener("click", close);
    button.addEventListener("click", async function () {
      title.textContent = "Resort story";
      status.textContent = "Loading the resort story…";
      status.hidden = false;
      body.hidden = true;
      source.hidden = true;
      dialog.showModal();
      if (typeof win.gtag === "function") win.gtag("event", "diorama_story_open", { world_id: world });

      try {
        var essay = await loadEssay(world, win.fetch.bind(win));
        title.textContent = essay.title;
        sourceLink.href = essay.href;
        source.hidden = false;
        if (!essay.content.trim()) {
          status.textContent = "This resort does not have a wiki essay yet.";
          return;
        }
        if (!win.showdown) throw new Error("Markdown renderer unavailable");
        var converter = new win.showdown.Converter();
        body.innerHTML = sanitizeStory(converter.makeHtml(essay.content), doc);
        status.hidden = true;
        body.hidden = false;
      } catch (error) {
        status.textContent = error && error.message === "Wiki page not linked"
          ? "A wiki story has not been linked to this resort yet."
          : "The resort story could not be loaded. Please try again.";
        console.error("[diorama] wiki story failed", error);
      }
    });
  }

  return { init: init, joinPath: joinPath, loadEssay: loadEssay, sanitizeStory: sanitizeStory };
});
