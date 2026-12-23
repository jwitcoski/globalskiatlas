const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("scripts/bot-guard.js", "utf8");

function run(overrides) {
  const listeners = {};
  const appended = [];
  const document = {
    head: { appendChild(node) { appended.push(node); } },
    querySelector() { return null; },
    addEventListener(name, fn) { listeners[name] = fn; },
    createElement() { return { async: false }; },
  };
  const window = {
    document,
    location: { hostname: "globalskiatlas.com" },
    navigator: Object.assign({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0.0.0", webdriver: false }, overrides.navigator),
    screen: Object.assign({ width: 1920, height: 1080 }, overrides.screen),
  };
  vm.runInNewContext(source, { window, document });
  return { window, document, listeners, appended };
}

const human = run({});
assert.strictEqual(human.window.gsaBotGuard.hold(), false);
let humanReady = false;
human.window.gsaBotGuard.whenReady(() => { humanReady = true; });
assert.strictEqual(humanReady, true);

const google = run({ navigator: { userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", webdriver: true }, screen: { width: 1280, height: 1200 } });
assert.strictEqual(google.window.gsaBotGuard.isGoogleCrawler(), true);
assert.strictEqual(google.window.gsaBotGuard.hold(), false);

const adsBot = run({ navigator: { userAgent: "AdsBot-Google (+http://www.google.com/adsbot.html)" } });
assert.strictEqual(adsBot.window.gsaBotGuard.hold(), false);

const inspect = run({ navigator: { userAgent: "Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)" } });
assert.strictEqual(inspect.window.gsaBotGuard.hold(), false);

const headless = run({ navigator: { userAgent: "Mozilla/5.0 HeadlessChrome/120.0.0.0", webdriver: false } });
assert.strictEqual(headless.window.gsaBotGuard.isHardBot(), true);
assert.strictEqual(headless.window.gsaBotGuard.hold(), true);
let headlessReady = false;
headless.window.gsaBotGuard.whenReady(() => { headlessReady = true; });
assert.strictEqual(headlessReady, false);

const webdriver = run({ navigator: { webdriver: true } });
assert.strictEqual(webdriver.window.gsaBotGuard.hold(), true);

const suspect = run({ screen: { width: 1280, height: 1200 } });
assert.strictEqual(suspect.window.gsaBotGuard.isSuspectViewport(), true);
assert.strictEqual(suspect.window.gsaBotGuard.hold(), true);
let suspectReady = false;
suspect.window.gsaBotGuard.whenReady(() => { suspectReady = true; });
assert.strictEqual(suspectReady, false);
suspect.listeners.pointerdown();
assert.strictEqual(suspectReady, true);
assert.strictEqual(suspect.window.gsaBotGuard.hold(), false);

suspect.window.gsaBootGa();
assert.ok(suspect.appended.some((node) => String(node.src || "").includes("gtag/js?id=G-KJGNL3KJL0")));

const blockedGa = run({ navigator: { userAgent: "Mozilla/5.0 HeadlessChrome/120.0.0.0" } });
blockedGa.window.gsaBootGa();
assert.strictEqual(blockedGa.appended.length, 0);

const diorama = fs.readFileSync("playable/diorama.html", "utf8");
assert.ok(diorama.includes("scripts/bot-guard.js"));
assert.ok(diorama.includes("gsaBotGuard.whenReady(loadDiorama)"));
assert.ok(!diorama.includes('src="./assets/diorama-wzciB8893.js"'));

console.log("bot-guard-check: ok");
