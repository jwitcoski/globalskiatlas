const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("scripts/adsense.js", "utf8");
const playable = fs.readFileSync("playable/play.html", "utf8");
assert.ok(playable.includes('const sponsorBreakSeconds = 5 * 60;'));
assert.ok(playable.includes('const sponsorIdleSeconds = 30;'));
assert.ok(playable.includes('const activeInputGraceSeconds = 1;'));
assert.ok(playable.includes('if (!heldKeys.size && (now - lastRidingInteraction) / 1000 >= activeInputGraceSeconds)'));
assert.ok(playable.includes('{ metric: "crashCount", record: "mostCrashes"'));
assert.ok(playable.includes('showSponsorBreak("idle");'));
assert.ok(playable.includes('if (document.hidden || recordPaused || sponsorPaused || window.__game?.bigMap?.isOpen) return;'));
assert.ok(playable.includes('sponsorMapWasOpen = Boolean(window.__game?.bigMap?.isOpen);'));
assert.ok(playable.includes('window.__game.bigMap.isOpen = true;'));
assert.ok(playable.includes('id="sponsor-break-close">Close ad and keep riding</button>'));
assert.ok(playable.includes('data-gsa-ad="playable"'));
const appended = [];
const document = {
  readyState: "complete",
  head: {
    appendChild(node) {
      appended.push(node);
      if (node.onLoad) node.onLoad();
    },
  },
  querySelector() { return null; },
  querySelectorAll(selector) {
    if (selector === "a[href]") return [];
    return [];
  },
  createElement(tag) {
    const listeners = {};
    return {
      tagName: tag.toUpperCase(),
      dataset: {},
      style: {},
      addEventListener(name, callback) { listeners[name] = callback; this["on" + name[0].toUpperCase() + name.slice(1)] = callback; },
    };
  },
  addEventListener() {},
};
const window = { document, location: { hostname: "globalskiatlas.com" }, adsbygoogle: [] };
vm.runInNewContext(source, { window, document, console, Promise, URL });

assert.deepStrictEqual(
  Object.assign({}, window.gsaAds.configure()),
  { home: "9549232005", blog: "7016090513", playable: "7162741810" },
);
assert.strictEqual(window.gsaAds.configure({ home: "bad-slot" }).home, "bad-slot");
const invalid = { dataset: {}, getAttribute() { return "home"; } };
assert.strictEqual(window.gsaAds.render(invalid), undefined);
assert.strictEqual(appended.length, 0);

window.gsaAds.configure({ home: "1234567890" });
const valid = {
  hidden: true,
  dataset: {},
  getAttribute() { return "home"; },
  replaceChildren(label, ad) {
    this.label = label;
    this.ad = ad;
  },
};
const rendered = window.gsaAds.render(valid);
assert.ok(rendered);
returnPromise(rendered);

function returnPromise(promise) {
  promise.then(() => {
    assert.strictEqual(appended.length, 1);
    assert.strictEqual(appended[0].id, "gsa-adsense-script");
    assert.strictEqual(valid.hidden, false);
    assert.strictEqual(valid.ad.dataset.adSlot, "1234567890");
    assert.strictEqual(valid.ad.dataset.adClient, "ca-pub-4372859798489282");
    console.log("adsense-check: ok");
  });
}

const observed = [];
const navigationLink = {
  attributes: {},
  setAttribute(name, value) { this.attributes[name] = value; },
};
const pending = {
  hidden: true,
  dataset: {},
  getAttribute(name) {
    if (name === "data-gsa-ad") return "home";
    return null;
  },
};
const observerWindow = {
  document: Object.assign({}, document, {
    querySelectorAll(selector) {
      if (selector === "a[href]") return [navigationLink];
      return [pending];
    },
  }),
  location: { hostname: "globalskiatlas.com" },
  IntersectionObserver: class {
    observe(element) { observed.push(element); }
  },
};
vm.runInNewContext(source, {
  window: observerWindow,
  document: observerWindow.document,
  console,
  Promise,
  URL,
});
assert.strictEqual(pending.hidden, false);
assert.strictEqual(pending.dataset.gsaAdPending, "true");
assert.deepStrictEqual(observed, [pending]);
assert.strictEqual(navigationLink.attributes["data-google-vignette"], "false");

const existingScript = { addEventListener() { throw new Error("should already be loaded"); } };
const existingDocument = Object.assign({}, document, {
  querySelector(selector) {
    assert.strictEqual(
      selector,
      "#gsa-adsense-script, script[src*='/pagead/js/adsbygoogle.js']",
    );
    return existingScript;
  },
});
const existingWindow = {
  document: existingDocument,
  location: { hostname: "globalskiatlas.com" },
  adsbygoogle: [],
};
vm.runInNewContext(source, {
  window: existingWindow,
  document: existingDocument,
  console,
  Promise,
  URL,
});
existingWindow.gsaAds.render({
  hidden: true,
  dataset: {},
  getAttribute() { return "home"; },
  replaceChildren() {},
});
assert.strictEqual(appended.length, 1);
