(function (root, doc) {
  "use strict";

  var CLIENT = "ca-pub-4372859798489282";
  var SLOT_IDS = {
    home: "9549232005",
    blog: "7016090513",
    wiki: "7016090513",
    playable: "7162741810",
  };
  var scriptPromise = null;
  var observer = null;

  function isLocal() {
    var host = String((root.location && root.location.hostname) || "").toLowerCase();
    return host === "localhost" || host === "127.0.0.1";
  }

  function whenAdsAllowed(fn) {
    var guard = root.gsaBotGuard;
    if (guard && typeof guard.whenReady === "function") guard.whenReady(fn);
    else fn();
  }

  function validSlot(value) {
    return /^\d{6,20}$/.test(String(value || ""));
  }

  function preventNavigationVignettes() {
    Array.prototype.forEach.call(doc.querySelectorAll("a[href]"), function (link) {
      link.setAttribute("data-google-vignette", "false");
    });
  }

  function ensureScript() {
    if (isLocal()) return Promise.resolve(false);
    if (root.gsaBotGuard && root.gsaBotGuard.hold && root.gsaBotGuard.hold()) return Promise.resolve(false);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise(function (resolve, reject) {
      var existing = doc.querySelector("#gsa-adsense-script, script[src*='/pagead/js/adsbygoogle.js']");
      if (existing) {
        if (root.adsbygoogle) resolve(true);
        else {
          existing.addEventListener("load", function () { resolve(true); }, { once: true });
          existing.addEventListener("error", reject, { once: true });
        }
        return;
      }
      var script = doc.createElement("script");
      script.id = "gsa-adsense-script";
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + CLIENT;
      script.addEventListener("load", function () { resolve(true); }, { once: true });
      script.addEventListener("error", reject, { once: true });
      doc.head.appendChild(script);
    });
    return scriptPromise;
  }

  function render(container) {
    var key = container && container.getAttribute("data-gsa-ad");
    var slot = SLOT_IDS[key];
    if (!container || !validSlot(slot) || container.dataset.gsaAdMounted === "true") return;
    if (root.gsaBotGuard && root.gsaBotGuard.hold && root.gsaBotGuard.hold()) {
      whenAdsAllowed(function () { render(container); });
      return;
    }
    container.dataset.gsaAdMounted = "true";
    return ensureScript().then(function (loaded) {
      if (!loaded || container.dataset.gsaAdRequested === "true") return;
      container.dataset.gsaAdRequested = "true";
      container.hidden = false;
      delete container.dataset.gsaAdPending;
      var label = doc.createElement("span");
      label.className = "gsa-ad__label";
      label.textContent = "Advertisement";
      var ad = doc.createElement("ins");
      ad.className = "adsbygoogle";
      ad.style.display = "block";
      ad.dataset.adClient = CLIENT;
      ad.dataset.adSlot = slot;
      ad.dataset.adFormat = "auto";
      ad.dataset.fullWidthResponsive = "true";
      container.replaceChildren(label, ad);
      (root.adsbygoogle = root.adsbygoogle || []).push({});
    }).catch(function (error) {
      container.dataset.gsaAdMounted = "";
      container.hidden = true;
      console.error("AdSense failed to load", error);
    });
  }

  function moveToMidpoint(container) {
    if (container.getAttribute("data-gsa-ad-position") !== "midpoint") return;
    var selector = container.getAttribute("data-gsa-ad-parent");
    var parent = selector ? doc.querySelector(selector) : null;
    if (!parent) return;
    var children = Array.prototype.slice.call(parent.children).filter(function (child) {
      return child !== container;
    });
    if (!children.length) return;
    var insertion = children[Math.max(1, Math.floor(children.length / 2))] || null;
    parent.insertBefore(container, insertion);
  }

  function init() {
    if (observer) return;
    if (root.gsaBotGuard && typeof root.gsaBotGuard.whenReady === "function" && root.gsaBotGuard.hold()) {
      whenAdsAllowed(init);
      return;
    }
    preventNavigationVignettes();
    var containers = Array.prototype.slice.call(doc.querySelectorAll("[data-gsa-ad]"));
    containers.forEach(function (container) {
      if (container.hasAttribute("data-gsa-ad-defer")) return;
      moveToMidpoint(container);
      if (!validSlot(SLOT_IDS[container.getAttribute("data-gsa-ad")])) {
        container.hidden = true;
        return;
      }
      container.hidden = false;
      container.dataset.gsaAdPending = "true";
      if ("IntersectionObserver" in root) {
        observer = observer || new root.IntersectionObserver(function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            observer.unobserve(entry.target);
            render(entry.target);
          });
        }, { rootMargin: "400px 0px" });
        observer.observe(container);
      } else {
        render(container);
      }
    });
  }

  root.gsaAds = {
    configure: function (slots) {
      Object.keys(SLOT_IDS).forEach(function (key) {
        if (Object.prototype.hasOwnProperty.call(slots || {}, key)) SLOT_IDS[key] = slots[key];
      });
      init();
      return SLOT_IDS;
    },
    render: render,
  };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})(window, document);
