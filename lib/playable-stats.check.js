const assert = require('assert');
const stats = require('./playable-stats');

(async () => {
  await stats.recordStart('vail', 'ride', 'session-vail-1');
  await stats.recordStart('vail', 'ride', 'session-vail-2');
  await stats.recordStart('kvitfjell', 'diorama', 'session-kvit-1');
  const now = await stats.getStats('all');
  assert.strictEqual(now.resorts[0].worldId, 'vail');
  assert.strictEqual(now.resorts[0].plays, 2);
  assert.strictEqual(now.resorts[0].playingNow, 2);
  assert.strictEqual(now.playingNow, 3);
  const invalid = await stats.recordStart('../bad', 'ride', 'session-bad-1');
  assert.strictEqual(invalid.ok, false);
  console.log('playable-stats-check: ok');
})();
