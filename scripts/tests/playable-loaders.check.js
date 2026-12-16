const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "..");
for (const page of ["playable/index.html", "playable/play.html", "playable/diorama.html"]) {
  const html = fs.readFileSync(path.join(root, page), "utf8");
  assert.ok(!html.includes("emrldtp.cc"), `${page} eagerly loads Travelpayouts`);
  assert.ok(!html.includes("scripts.stay22.com"), `${page} eagerly loads Stay22`);
  assert.ok(!html.includes("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"), `${page} eagerly loads AdSense`);
}

console.log("playable-loaders-check: ok");
