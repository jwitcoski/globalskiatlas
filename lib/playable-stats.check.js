const assert = require('assert');
const stats = require('./playable-stats');

(async () => {
  await stats.recordStart('vail', 'ride', 'session-vail-1');
  await stats.recordStart('vail', 'ride', 'session-vail-2');
  await stats.recordStart('kvitfjell', 'diorama', 'session-kvit-1');
  await stats.recordRun('vail', 'session-vail-1', {
    topSpeedKph: 72, largestJumpMeters: 14.2, walkedMeters: 2500,
    longestPlayedSeconds: 3600, mostTrailsSkied: 8, longestDistanceMeters: 12000,
    mostVerticalDropMeters: 900, highestAltitudeMeters: 2200, longestAirSeconds: 2.4,
    mostJumpTurns: 1.5, mostLiftRides: 4, crashCount: 3,
  });
  await stats.recordRun('kvitfjell', 'session-kvit-1', {
    topSpeedKph: 68, largestJumpMeters: 18, walkedMeters: 900,
    longestPlayedSeconds: 2400, mostTrailsSkied: 12, longestDistanceMeters: 9000,
    mostVerticalDropMeters: 700, highestAltitudeMeters: 1800, longestAirSeconds: 3.1,
    mostJumpTurns: 2.5, mostLiftRides: 2, crashCount: 5,
  });
  await stats.recordRun('vail', 'session-vail-1', {
    walkedMeters: 1200, longestPlayedSeconds: 3600,
  });
  const record = await stats.recordAchievement('vail', 'session-vail-1', 'Snow Rider', 'walkedMeters', {
    walkedMeters: 2500,
  });
  assert.strictEqual(record.ok, true);
  const lowerRecord = await stats.recordAchievement('vail', 'session-vail-1', 'Other Rider', 'walkedMeters', {
    walkedMeters: 2400,
  });
  assert.strictEqual(lowerRecord.conflict, true);
  const crashRecord = await stats.recordAchievement('vail', 'session-vail-1', 'Crash Rider', 'crashCount', {
    crashCount: 6,
  });
  assert.strictEqual(crashRecord.ok, true);
  const invalidUsername = await stats.recordAchievement('vail', 'session-vail-1', 'x', 'walkedMeters', {
    walkedMeters: 2600,
  });
  assert.strictEqual(invalidUsername.ok, false);
  await stats.recordRun('kvitfjell', 'session-kvit-anonymous', { walkedMeters: 3000 });
  let last = null;
  for (let i = 1; i <= 5; i++) {
    last = await stats.recordVerification('vail', `session-vote-${i}`, {
      field: 'night_skiing', answer: 'yes', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(last.ok, true);
  assert.notStrictEqual(last.promoted, true);
  const night = await stats.getVerification('vail', 'night_skiing');
  assert.strictEqual(night.yesCount, 5);
  const repeatedVote = await stats.recordVerification('vail', 'session-vote-1', {
    field: 'night_skiing', answer: 'yes', liftName: 'Vista Lift'
  });
  assert.strictEqual(repeatedVote.duplicate, true);
  for (let i = 1; i <= 5; i++) {
    last = await stats.recordVerification('vail', `session-again-${i}`, {
      field: 'night_skiing', answer: 'no', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(last.ok, true);
  assert.notStrictEqual(last.promoted, true);
  const nightAfter = await stats.getVerification('vail', 'night_skiing');
  assert.strictEqual(nightAfter.yesCount, 5);
  assert.strictEqual(nightAfter.noCount, 5);
  for (let i = 1; i <= 5; i++) {
    last = await stats.recordVerification('vail', `session-pass-${i}`, {
      field: 'passes', answer: 'Ikon', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(last.ok, true);
  assert.notStrictEqual(last.promoted, true);
  for (let i = 1; i <= 5; i++) {
    last = await stats.recordVerification('vail', `session-custom-pass-${i}`, {
      field: 'passes', answer: 'Mountain Passport', liftName: 'Vista Lift'
    });
  }
  assert.strictEqual(last.ok, true);
  assert.notStrictEqual(last.promoted, true);
  const passResults = await stats.getVerification('vail', 'passes');
  assert.strictEqual(passResults.answerCount.Ikon, 5);
  assert.strictEqual(passResults.answerCount['Mountain Passport'], 5);
  const essayRating = await stats.recordVerification('vail', 'session-essay-1', {
    field: 'essay_rating', answer: '4', liftName: 'Vista Lift'
  });
  assert.strictEqual(essayRating.ok, true);
  const essayFeedback = await stats.recordVerification('vail', 'session-essay-1', {
    field: 'essay_feedback', answer: 'other: The trail counts are outdated.', liftName: 'Vista Lift'
  });
  assert.strictEqual(essayFeedback.ok, true);
  const essayResults = await stats.getVerification('vail', 'essay_rating');
  const feedbackResults = await stats.getVerification('vail', 'essay_feedback');
  assert.strictEqual(essayResults.answerCount['4'], 1);
  assert.strictEqual(feedbackResults.answerCount['other: The trail counts are outdated.'], 1);
  const invalidEssayRating = await stats.recordVerification('vail', 'session-essay-2', {
    field: 'essay_rating', answer: '11'
  });
  assert.strictEqual(invalidEssayRating.ok, false);
  const now = await stats.getStats('all');
  assert.strictEqual(now.resorts[0].worldId, 'vail');
  assert.strictEqual(now.resorts[0].plays, 2);
  assert.strictEqual(now.resorts[0].playingNow, 2);
  assert.strictEqual(now.playingNow, 3);
  assert.strictEqual(now.fun.fastest.worldId, 'vail');
  assert.strictEqual(now.fun.biggestJump.worldId, 'kvitfjell');
  assert.strictEqual(now.fun.mostTrails.worldId, 'kvitfjell');
  assert.strictEqual(now.fun.longestSession.worldId, 'vail');
  assert.strictEqual(now.fun.mostWalked.worldId, 'vail');
  assert.strictEqual(now.fun.mostWalked.walkedMeters, 2500);
  assert.strictEqual(now.fun.mostJumpTurns.worldId, 'kvitfjell');
  assert.strictEqual(now.fun.mostJumpTurns.mostJumpTurns, 2.5);
  assert.strictEqual(now.fun.mostLiftRides.worldId, 'vail');
  assert.strictEqual(now.fun.mostLiftRides.mostLiftRides, 4);
  assert.strictEqual(now.records.walkedMeters.username, 'Snow Rider');
  assert.strictEqual(now.records.walkedMeters.worldId, 'vail');
  assert.strictEqual(now.fun.fastest.topSpeedKph, 72);
  const today = await stats.getStats('day');
  const thisMonth = await stats.getStats('month');
  assert.strictEqual(today.fun.fastest.topSpeedKph, 72);
  assert.strictEqual(thisMonth.fun.fastest.topSpeedKph, 72);
  assert.strictEqual(today.records.walkedMeters.username, 'Snow Rider');
  assert.strictEqual(thisMonth.records.walkedMeters.username, 'Snow Rider');
  await stats.recordRun('hemus', 'session-hemu-1', { topSpeedKph: 81 }, new Date('2025-01-15T12:00:00Z'));
  const january2025 = await stats.getStats('day', new Date('2025-01-15T12:00:00Z'));
  const oldMonth = await stats.getStats('month', new Date('2025-01-15T12:00:00Z'));
  assert.strictEqual(january2025.fun.fastest.worldId, 'hemus');
  assert.strictEqual(oldMonth.fun.fastest.worldId, 'hemus');
  assert.strictEqual(january2025.records.walkedMeters, undefined);
  assert.strictEqual(oldMonth.records.walkedMeters, undefined);
  assert.strictEqual((await stats.getStats('all')).fun.fastest.topSpeedKph, 81);
  const invalid = await stats.recordStart('../bad', 'ride', 'session-bad-1');
  assert.strictEqual(invalid.ok, false);
  console.log('playable-stats-check: ok');
})();
