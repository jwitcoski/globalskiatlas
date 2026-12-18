const assert = require("node:assert/strict");
const { joinPath, loadEssay } = require("./diorama-wiki.js");

const world = "montage_mountain_pa";
assert.equal(joinPath({ resorts: [{ id: world, winter_sports_id: "45096232" }] }, world).winter_sports_id, "45096232");
assert.equal(joinPath({ resorts: [] }, world), null);

const responses = [
  { ok: true, json: async () => ({ resorts: [{ id: world, winter_sports_id: "45096232", display_name: "Montage Mountain" }] }) },
  { ok: true, json: async () => ({ resorts: [{ pageId: "montage-mountain" }] }) },
  { ok: true, json: async () => ({ title: "Montage Mountain", content: "A resort essay." }) }
];
const urls = [];
loadEssay(world, async (url) => {
  urls.push(url);
  return responses.shift();
}).then((essay) => {
  assert.equal(essay.href, "/wiki/resort.html?page=montage-mountain");
  assert.equal(essay.content, "A resort essay.");
  assert.match(urls[1], /winterSportsId=45096232/);
  assert.equal(urls[2], "/api/wiki/montage-mountain");
  console.log("diorama wiki essay checks passed");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
