const assert = require("assert");
const fs = require("fs");
const path = require("path");

const bundle = fs.readFileSync(
  path.join(__dirname, "..", "..", "playable", "assets", "main-BfWM9urv3.js"),
  "utf8"
);

assert.ok(bundle.includes("L2=new We"), "Ski track needs a second ribbon");
assert.ok(bundle.includes("F.gear===`ski`"), "Gear-specific track branch is missing");
assert.ok(bundle.includes("L.add(zr,Rr,.12),L2.add(Br,Rr,.12)"), "Ski track ribbons are missing");
assert.ok(bundle.includes("I.grounded||(L.gap(I.pos),L2.gap(I.pos))"), "Track gap handling is missing");
assert.ok(bundle.includes("F.model?.canWalk||F.modelId===`classic`"), "Classic rider walking status is missing");

console.log("playable-rider-tracks-check: ok");
