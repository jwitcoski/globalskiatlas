/**
 * Client-side guard for automated browsers. Does not change HTML, meta, or links.
 * Google crawlers always pass. Hard bots never unlock. The 1280x1200 Windows
 * Chrome signature waits for pointerdown, keydown, or scroll.
 */
(function (root, doc) {
  "use strict";

  var MID = "G-KJGNL3KJL0";
  var ADS = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-4372859798489282";
  var nav = root.navigator || {};
  var ua = String(nav.userAgent || "");
  var scr = root.screen || {};
  var interacted = false;
  var waiting = [];
  var listening = false;

  function isGoogleCrawler() {
    return /Googlebot|AdsBot-Google|Google-InspectionTool/i.test(ua);
  }

  function isHardBot() {
    if (isGoogleCrawler()) return false;
    if (nav.webdriver === true) return true;
    return /HeadlessChrome|PhantomJS|Puppeteer|Playwright/i.test(ua);
  }

  function isSuspectViewport() {
    if (isGoogleCrawler() || isHardBot()) return false;
    return /Windows/i.test(ua) && /Chrome\//i.test(ua) && scr.width === 1280 && scr.height === 1200;
  }

  function hold() {
    if (isGoogleCrawler()) return false;
    if (isHardBot()) return true;
    return isSuspectViewport() && !interacted;
  }

  function flush() {
    var jobs = waiting.splice(0, waiting.length);
    for (var i = 0; i < jobs.length; i++) jobs[i]();
  }

  function onInteract() {
    if (interacted) return;
    interacted = true;
    flush();
  }

  function listen() {
    if (listening || !doc || !doc.addEventListener) return;
    listening = true;
    doc.addEventListener("pointerdown", onInteract, true);
    doc.addEventListener("keydown", onInteract, true);
    doc.addEventListener("scroll", onInteract, true);
  }

  function whenReady(fn) {
    if (typeof fn !== "function") return;
    if (isHardBot()) return;
    if (!hold()) {
      fn();
      return;
    }
    waiting.push(fn);
    listen();
  }

  function ensureGtagStub() {
    root.dataLayer = root.dataLayer || [];
    if (typeof root.gtag !== "function") {
      root.gtag = function () { root.dataLayer.push(arguments); };
    }
  }

  function bootGa(config, after) {
    ensureGtagStub();
    whenReady(function () {
      if (root.__gsaGaBooted) return;
      root.__gsaGaBooted = true;
      var host = String((root.location && root.location.hostname) || "").toLowerCase();
      if (host === "localhost" || host === "127.0.0.1") root["ga-disable-" + MID] = true;
      var script = doc.createElement("script");
      script.async = true;
      script.src = "https://www.googletagmanager.com/gtag/js?id=" + MID;
      doc.head.appendChild(script);
      root.gtag("js", new Date());
      if (config) root.gtag("config", MID, config);
      else root.gtag("config", MID);
      if (typeof after === "function") after();
    });
  }

  function loadAdSense() {
    whenReady(function () {
      if (!doc || doc.querySelector("script[src*='/pagead/js/adsbygoogle.js']")) return;
      var script = doc.createElement("script");
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = ADS;
      doc.head.appendChild(script);
    });
  }

  ensureGtagStub();

  root.gsaBotGuard = {
    isGoogleCrawler: isGoogleCrawler,
    isHardBot: isHardBot,
    isSuspectViewport: isSuspectViewport,
    hold: hold,
    whenReady: whenReady,
  };
  root.gsaBootGa = bootGa;
  root.gsaLoadAdSense = loadAdSense;
})(window, document);
