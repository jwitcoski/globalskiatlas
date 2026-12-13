import assert from "assert";
import { matchesPass, matchesResort, tierPassFilter, passesForId, setPassIndex, passBadgeLabel, filterTokensForId, pmtilesResortFilter } from "./pass-filter.js";

assert.equal(matchesPass(["Epic"], "all"), true);
assert.equal(matchesPass(["Epic"], "pass:Epic"), true);
assert.equal(matchesPass(["Epic", "Ikon"], "pass:Ikon"), true);
assert.equal(matchesPass(["Epic"], "pass:Ikon"), false);

const epic = tierPassFilter("large", "pass:Epic");
assert.equal(epic[0], "all");
assert.deepEqual(epic[2], ["in", "pass:Epic", ["get", "_filter"]]);
assert.deepEqual(tierPassFilter("small", "all"), ["==", ["get", "_tier"], "small"]);

setPassIndex(
  { "45096232": { passes: ["Indy"], facts: ["night_skiing"] } },
  { passes: ["Indy"], facts: [{ id: "night_skiing", label: "Night skiing" }] }
);
assert.deepEqual(passesForId("45096232"), ["Indy"]);
assert.deepEqual(passesForId("missing"), []);
assert.equal(matchesResort("45096232", undefined, "amenity:night_skiing"), true);
assert.equal(filterTokensForId("45096232"), "pass:Indy\namenity:night_skiing");
assert.deepEqual(pmtilesResortFilter("amenity:night_skiing"), [
  "in",
  ["to-string", ["get", "winter_sports_id"]],
  ["literal", ["45096232"]]
]);
assert.equal(passBadgeLabel("Mountain Collective"), "MC");
assert.equal(passBadgeLabel("Epic"), "EP");

console.log("pass-filter.check ok");
