const assert = require('assert');
const stats = require('./playable-stats');

(async () => {
  await stats.recordStart('vail', 'ride', 'session-vail-1');
  await stats.recordStart('vail', 'ride', 'session-vail-2');
  await stats.recordStart('kvitfjell', 'diorama', 'session-kvit-1');
  await stats.recordRun('vail', 'session-vail-1', {
    topSpeedKph: 72, largestJumpMeters: 14.2, walkedMeters: 2500,
    longestPlayedSeconds: 3600, mostTrailsSkied: 8, longestDistanceMeters: 12000,
    mostVerticalDropMeters: 900, highestAltitudeMeters: 2200, longestAirSeconds: 2.4, crashCount: 3,
  });
  await stats.recordRun('kvitfjell', 'session-kvit-1', {
    topSpeedKph: 68, largestJumpMeters: 18, walkedMeters: 900,
    longestPlayedSeconds: 2400, mostTrailsSkied: 12, longestDistanceMeters: 9000,
    mostVerticalDropMeters: 700, highestAltitudeMeters: 1800, longestAirSeconds: 3.1, crashCount: 5,
  });
  let promoted = null;
  for (let i = 1; i <= 5; i++) {
    promoted = await stats.recordVerification('vail', `session-vote-${i}`, {
      field: 'night_skiing', answer: 'yes', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(promoted.promoted, true);
  const repeatedVote = await stats.recordVerification('vail', 'session-vote-1', {
    field: 'night_skiing', answer: 'yes', liftName: 'Vista Lift'
  });
  assert.strictEqual(repeatedVote.duplicate, true);
  let opposite = null;
  for (let i = 1; i <= 5; i++) {
    opposite = await stats.recordVerification('vail', `session-again-${i}`, {
      field: 'night_skiing', answer: 'no', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(opposite.promoted, true);
  assert.strictEqual(opposite.answer, 'no');
  let passPromoted = null;
  for (let i = 1; i <= 5; i++) {
    passPromoted = await stats.recordVerification('vail', `session-pass-${i}`, {
      field: 'passes', answer: 'Ikon', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(passPromoted.promoted, true);
  assert.strictEqual(passPromoted.answer, 'Ikon');
  let customPassPromoted = null;
  for (let i = 1; i <= 5; i++) {
    customPassPromoted = await stats.recordVerification('vail', `session-custom-pass-${i}`, {
      field: 'passes', answer: 'Mountain Passport', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(customPassPromoted.promoted, true);
  assert.strictEqual(customPassPromoted.answer, 'Mountain Passport');
  const passResults = await stats.getVerification('vail', 'passes');
  assert.strictEqual(passResults.answerCount.Ikon, 5);
  assert.strictEqual(passResults.answerCount['Mountain Passport'], 5);
  const now = await stats.getStats('all');
  assert.strictEqual(now.resorts[0].worldId, 'vail');
  assert.strictEqual(now.resorts[0].plays, 2);
  assert.strictEqual(now.resorts[0].playingNow, 2);
  assert.strictEqual(now.playingNow, 3);
  assert.strictEqual(now.fun.fastest.worldId, 'vail');
  assert.strictEqual(now.fun.biggestJump.worldId, 'kvitfjell');
  assert.strictEqual(now.fun.mostTrails.worldId, 'kvitfjell');
  assert.strictEqual(now.fun.longestSession.worldId, 'vail');
  const invalid = await stats.recordStart('../bad', 'ride', 'session-bad-1');
  assert.strictEqual(invalid.ok, false);
  console.log('playable-stats-check: ok');
})();
