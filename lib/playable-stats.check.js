const assert = require('assert');
const stats = require('./playable-stats');

(async () => {
  await stats.recordStart('vail', 'ride', 'session-vail-1');
  await stats.recordStart('vail', 'ride', 'session-vail-2');
  await stats.recordStart('kvitfjell', 'diorama', 'session-kvit-1');
  await stats.recordRun('vail', 'session-vail-1', { topSpeedKph: 72, largestJumpMeters: 14.2, walkedMeters: 2500 });
  await stats.recordRun('kvitfjell', 'session-kvit-1', { topSpeedKph: 68, largestJumpMeters: 18, walkedMeters: 900 });
  const now = await stats.getStats('all');
  assert.strictEqual(now.resorts[0].worldId, 'vail');
  assert.strictEqual(now.resorts[0].plays, 2);
  assert.strictEqual(now.resorts[0].playingNow, 2);
  assert.strictEqual(now.playingNow, 3);
  assert.strictEqual(now.fun.fastest.worldId, 'vail');
  assert.strictEqual(now.fun.biggestJump.worldId, 'kvitfjell');
  const invalid = await stats.recordStart('../bad', 'ride', 'session-bad-1');
  assert.strictEqual(invalid.ok, false);
  console.log('playable-stats-check: ok');
})();
