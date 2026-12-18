const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
const index = fs.readFileSync(path.join(root, "playable/index.html"), "utf8");
const play = fs.readFileSync(path.join(root, "playable/play.html"), "utf8");

assert.ok(
  index.includes("Number((km * 0.621371).toFixed(1)).toLocaleString()"),
  "Miles must retain tenths for sub-mile records",
);
assert.ok(
  index.includes("renderedText.get(node) !== node.textContent"),
  "Unit conversion must preserve metric text updated after initial render",
);
assert.ok(
  /window\.setInterval\(\(\) => \{\s*if \(!document\.hidden\) sendRunMetrics\(\);\s*\}, 30000\)/.test(play),
  "Active runs must checkpoint metrics every 30 seconds",
);
assert.ok(
  /if \(document\.hidden\) sendRunMetrics\(true\);/.test(play),
  "Hidden tabs must checkpoint metrics with keepalive",
);
assert.ok(
  /runMetrics\.longestDistanceMeters \+= Math\.max\(0, speed\) \* dt \/ 3\.6;/.test(play),
  "Distance must accumulate from actual speed, including coasting",
);
assert.ok(
  !play.includes("if (!heldKeys.size &&"),
  "Metrics must not stop accumulating when the rider releases every key",
);

console.log("playable-stats-writer-check: ok");
