const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const ride = read("playable/assets/main-BfWM9urv3.js");
const ridePage = read("playable/play.html");
const dioramaPage = read("playable/diorama.html");
const world = read("playable/data/world.json");
const dioramaWorld = read("playable/data/diorama/world.json");

assert.ok(!ride.includes("OpenStreetMap / OpenSkiMap"), "Shorthand OpenStreetMap/OpenSkiMap attribution remains");
assert.ok(!ride.includes("AWS Terrain Tiles (Mapzen Skadi / SRTM)"), "Old ride DEM attribution remains");
assert.ok(ride.includes("Pistes and lifts: OpenStreetMap contributors"), "Ride OSM attribution is missing");
assert.ok(ridePage.includes('href="https://mapterhorn.com/"'), "Ride page Mapterhorn credit is missing");
assert.ok(ridePage.includes("#play-data-credit { display: none; }"), "Ride page mobile credit is not hidden");
assert.ok(dioramaPage.includes('href="https://mapterhorn.com/"'), "Diorama Mapterhorn credit is missing");
assert.ok(dioramaPage.includes(".dio-credit { display: none; }"), "Diorama mobile credit is not hidden");
assert.ok(dioramaPage.includes("Pistes &amp; lifts: © OpenStreetMap contributors"), "Diorama credit is incomplete");
assert.ok(world.includes("Mapterhorn"), "World DEM metadata is outdated");
assert.ok(dioramaWorld.includes("Mapterhorn"), "Diorama world DEM metadata is outdated");
assert.ok(dioramaPage.includes("Piste and lift geometry processing: Global Ski Atlas"), "Diorama geometry-processing credit is incomplete");
assert.ok(dioramaPage.includes('data-clay-trail-scheme="american"'), "Diorama American trail scheme is missing");
assert.ok(dioramaPage.includes('data-clay-trail-scheme="european"'), "Diorama European trail scheme is missing");
assert.ok(dioramaPage.includes('data-clay-trail-scheme="japanese"'), "Diorama Japanese trail scheme is missing");
assert.ok(dioramaPage.includes("gsa-diff-scheme"), "Diorama trail scheme persistence is missing");
assert.ok(dioramaPage.includes('data-dio-unit="metric"'), "Diorama metric unit control is missing");
assert.ok(dioramaPage.includes('data-dio-unit="imperial"'), "Diorama American unit control is missing");
assert.ok(read("playable/index.html").includes('data-playable-unit="metric"'), "Playable index metric unit control is missing");
assert.ok(read("playable/index.html").includes('data-playable-unit="imperial"'), "Playable index US/feet unit control is missing");
assert.ok(read("playable/index.html").includes("observer.observe(document.body"), "Playable index unit observer is missing");

console.log("playable-attribution-check: ok");
