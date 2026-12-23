const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("scripts/adsense.js", "utf8");
const wikiResort = fs.readFileSync("wiki/resort.html", "utf8");
assert.ok(wikiResort.includes('data-gsa-ad="wiki"'));
assert.ok(wikiResort.includes('scripts/adsense.js'));
assert.ok(wikiResort.includes('scripts/bot-guard.js'));
assert.ok(wikiResort.includes('gsaLoadAdSense()'));
assert.ok(wikiResort.includes('css/ads.css'));
assert.ok(wikiResort.indexOf('resort-map-clay') < wikiResort.indexOf('data-gsa-ad="wiki"'));
const playable = fs.readFileSync("playable/play.html", "utf8");
assert.ok(playable.includes('const sponsorBreakSeconds = 5 * 60;'));
assert.ok(playable.includes('const sponsorIdleSeconds = 30;'));
assert.ok(!playable.includes('const activeInputGraceSeconds = 1;'));
assert.ok(!playable.includes('(now - lastRidingInteraction) / 1000 >= activeInputGraceSeconds'));
assert.ok(playable.includes('{ metric: "crashCount", record: "mostCrashes"'));
assert.ok(playable.includes('showSponsorBreak("idle");'));
assert.ok(playable.includes('if (document.hidden || recordPaused || sponsorPaused || window.__game?.bigMap?.isOpen) return;'));
assert.ok(playable.includes('sponsorMapWasOpen = Boolean(window.__game?.bigMap?.isOpen);'));
assert.ok(playable.includes('window.__game.bigMap.isOpen = true;'));
assert.ok(playable.includes('id="sponsor-break-close">Close ad and keep riding</button>'));
assert.ok(playable.includes('data-gsa-ad="playable"'));
assert.ok(playable.includes('id="lift-prompt-ad" data-gsa-ad="playable"'));
assert.ok(playable.includes('data-gsa-ad-defer aria-label="Advertisement"'));
assert.ok(playable.includes('function showLiftPromptAd(afterQuestion = false)'));
assert.ok(playable.includes('liftAdVisibleUntil = performance.now() + 5000'));
assert.ok(playable.includes('showLiftPromptAd(true)'));
assert.ok(playable.includes('window.dispatchEvent(new CustomEvent("gsa-game-lift-start"));'));
assert.ok(playable.includes('window.addEventListener("gsa-game-lift-start"'));
assert.ok(playable.includes('sessionStorage.getItem(leaveAloneKey) === "true"'));
assert.ok(playable.includes('sessionStorage.setItem(leaveAloneKey, "true")'));
assert.ok(playable.includes('closeVerificationAndShowAd()'));
assert.ok(playable.includes('playable_lift_ad_view'));
assert.ok(playable.includes('fetch("/api/resorts/facts?winterSportsId="'));
assert.ok(playable.includes('gameDataBase + "worlds.json"'));
assert.ok(playable.includes('worldsBySource.flat().find'));
assert.ok(playable.includes("button.classList.add(\"ai-selected\")"));
assert.ok(playable.includes('resortFacts[currentField + "Source"]'));
assert.ok(playable.includes("The highlighted answer is Muse Ember's current pick, based on web research."));
assert.ok(playable.includes('Rate this essay from 1 to 10.'));
assert.ok(playable.includes('function loadResortEssay(pageId)'));
assert.ok(playable.includes('https://globalskiatlas.com/api/wiki/'));
assert.ok(playable.includes('resortEssay && !answered.has("essay_rating") ? 0'));
assert.ok(playable.includes('sessionStorage.getItem(essayAnsweredKey) !== "true"'));
assert.ok(playable.includes('sessionStorage.setItem(essayAnsweredKey, "true")'));
assert.ok(playable.includes('function showEssayFeedback()'));
assert.ok(playable.includes('if (currentField === "essay_rating" && Number(answer) < 5)'));
assert.ok(playable.includes('answer = "other: " + detail'));
assert.ok(playable.includes('const allQuestions = params.get("questions") === "all";'));
assert.ok(playable.includes('function finishQuestion()'));
assert.ok(playable.includes('function showQuestionComplete()'));
assert.ok(playable.includes('function renderQuestionSummary()'));
assert.ok(playable.includes('/wiki/r/" + encodeURIComponent(wikiUrlSlug) + "/"'));
assert.ok(playable.includes('questions.push(["passes", "Megapass"])'));
assert.ok(playable.includes('questions.push([fact[0], fact[1].charAt(0)'));
assert.ok(playable.includes('if (!promptForLift(true)) showQuestionComplete();'));
assert.ok(playable.includes('gsa-question-flow-close'));
const diorama = fs.readFileSync("playable/diorama.html", "utf8");
assert.ok(diorama.includes('id="answer-ski-area"'));
assert.ok(diorama.includes('questions: "all"'));
assert.ok(diorama.includes('id="diorama-questions"'));
assert.ok(diorama.includes('id="open-support-diorama"'));
assert.ok(diorama.includes('data-gsa-ad="playable" data-gsa-ad-defer'));
assert.ok(diorama.includes('if (!window.__diorama?.runMap) return;'));
assert.ok(!diorama.includes("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"));
const playableIndex = fs.readFileSync("playable/index.html", "utf8");
assert.ok(playableIndex.includes('id="playable-support-open"'));
assert.ok(playableIndex.includes('id="playable-support-ad" data-gsa-ad="playable" data-gsa-ad-defer'));
assert.ok(playableIndex.includes("playable_support_open"));
assert.ok(source.includes('container.hasAttribute("data-gsa-ad-defer")'));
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
  { home: "9549232005", blog: "7016090513", wiki: "7016090513", playable: "7162741810" },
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
  hasAttribute() { return false; },
  getAttribute(name) {
    if (name === "data-gsa-ad") return "home";
    return null;
  },
};
const deferred = {
  hidden: true,
  dataset: {},
  hasAttribute(name) { return name === "data-gsa-ad-defer"; },
};
const observerWindow = {
  document: Object.assign({}, document, {
    querySelectorAll(selector) {
      if (selector === "a[href]") return [navigationLink];
      return [pending, deferred];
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
assert.strictEqual(deferred.hidden, true);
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
