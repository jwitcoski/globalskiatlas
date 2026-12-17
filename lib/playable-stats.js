/**
 * Public playable-resort activity counters.
 * Uses DynamoDB when DYNAMODB_TABLE_PREFIX is set; otherwise memory is used locally.
 */
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, QueryCommand, UpdateCommand, PutCommand, GetCommand } = require('@aws-sdk/lib-dynamodb');

const prefix = process.env.DYNAMODB_TABLE_PREFIX || '';
const region = process.env.AWS_REGION || 'us-east-1';
const useDynamo = Boolean(prefix);
const tableName = () => `${prefix}-PlayableStats`;

let docClient;
if (useDynamo) {
  docClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));
}

const memoryStats = new Map();
const memoryLive = new Map();
const memoryFun = new Map();
const memoryFunDay = new Map();
const memoryFunMonth = new Map();
const memoryVerificationVotes = new Map();
const memoryVerificationTotals = new Map();
const memoryRecords = new Map();
const memoryRecordsDay = new Map();
const memoryRecordsMonth = new Map();

function utcDay(now) {
  return now.toISOString().slice(0, 10);
}

function utcMonth(now) {
  return now.toISOString().slice(0, 7);
}

function funRowMap(period, now) {
  if (period === 'day') return memoryFunDay.get(utcDay(now)) || new Map();
  if (period === 'month') return memoryFunMonth.get(utcMonth(now)) || new Map();
  return memoryFun;
}

function recordMap(period, now) {
  if (period === 'day') return memoryRecordsDay.get(utcDay(now)) || new Map();
  if (period === 'month') return memoryRecordsMonth.get(utcMonth(now)) || new Map();
  return memoryRecords;
}

function safeWorldId(worldId) {
  return /^[a-zA-Z0-9_-]{1,160}$/.test(String(worldId || '').trim()) ? String(worldId).trim() : '';
}

function safeSessionId(sessionId) {
  return /^[a-zA-Z0-9_-]{8,160}$/.test(String(sessionId || '').trim()) ? String(sessionId).trim() : '';
}

function safeUsername(value) {
  const username = String(value || '').trim().replace(/\s+/g, ' ');
  return /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,23}$/.test(username) ? username : '';
}

async function recordStart(worldId, surface, sessionId, now = new Date()) {
  worldId = safeWorldId(worldId);
  sessionId = safeSessionId(sessionId);
  if (!worldId) return { ok: false, error: 'Invalid world_id' };
  if (!['ride', 'diorama'].includes(surface)) surface = 'unknown';

  if (!useDynamo) {
    const periods = [
      `day:${utcDay(now)}`,
      `month:${utcMonth(now)}`,
      'all',
    ];
    for (const key of periods) {
      const item = memoryStats.get(key) || {};
      item[worldId] = (item[worldId] || 0) + 1;
      memoryStats.set(key, item);
    }
    if (sessionId) {
      memoryLive.set(sessionId, { worldId, expiresAt: Math.floor(now.getTime() / 1000) + 180 });
    }
    return { ok: true };
  }

  const day = utcDay(now);
  const month = utcMonth(now);
  const table = tableName();
  const updates = [
    [`DAY#${day}#${worldId}`, { ':surface': surface }],
    [`MONTH#${month}#${worldId}`, { ':surface': surface }],
    [`ALL#${worldId}`, { ':surface': surface }],
  ];
  for (const [sk, values] of updates) {
    await docClient.send(new UpdateCommand({
      TableName: table,
      Key: { pk: 'STATS', sk },
      UpdateExpression: 'SET plays = if_not_exists(plays, :zero) + :one, worldId = :world, surface = :surface',
      ExpressionAttributeValues: {
        ':zero': 0,
        ':one': 1,
        ':world': worldId,
        ...values,
      },
    }));
  }
  if (sessionId) await heartbeat(worldId, sessionId, now);
  return { ok: true };
}

async function heartbeat(worldId, sessionId, now = new Date()) {
  worldId = safeWorldId(worldId);
  sessionId = safeSessionId(sessionId);
  if (!worldId || !sessionId) return { ok: false, error: 'Invalid activity' };
  const expiresAt = Math.floor(now.getTime() / 1000) + 180;

  if (!useDynamo) {
    memoryLive.set(sessionId, { worldId, expiresAt });
    return { ok: true };
  }

  await docClient.send(new PutCommand({
    TableName: tableName(),
    Item: {
      pk: 'LIVE',
      sk: `SESSION#${sessionId}`,
      worldId,
      expiresAt,
    },
  }));
  return { ok: true };
}

async function recordVerification(worldId, sessionId, verification = {}, now = new Date()) {
  worldId = safeWorldId(worldId);
  sessionId = safeSessionId(sessionId);
  const booleanFields = new Set(['snowtubing', 'ski_rentals', 'ski_instructors', 'night_skiing', 'terrain_park', 'nordic', 'childcare', 'snowmaking', 'glacier']);
  const field = String(verification.field || '');
  const validField = booleanFields.has(field) || field === 'passes';
  const answer = String(verification.answer || '');
  const validAnswer = booleanFields.has(field)
    ? ['yes', 'no', 'unknown'].includes(answer)
    : field === 'passes' && (answer === 'none' || (answer.length >= 1 && answer.length <= 80));
  const liftName = String(verification.liftName || '').trim().slice(0, 160);
  const winterSportsId = /^[a-zA-Z0-9_-]{1,160}$/.test(String(verification.winterSportsId || '').trim())
    ? String(verification.winterSportsId).trim()
    : '';
  if (!worldId || !sessionId || !validField || !validAnswer) {
    return { ok: false, error: 'Invalid verification' };
  }

  const voteKey = `world:${worldId}|field:${field}|session:${sessionId}`;
  const previousAnswer = memoryVerificationVotes.get(voteKey);

  if (!useDynamo) {
    if (previousAnswer === answer) return { ok: true, duplicate: true };
    memoryVerificationVotes.set(voteKey, answer);
    const totalKey = `${worldId}|${field}`;
    const cycle = memoryVerificationTotals.get(totalKey) || {
      yesCount: 0,
      noCount: 0,
      unknownCount: 0,
      answerCount: {},
    };
    if (field === 'passes') {
      cycle.answerCount = cycle.answerCount || {};
      cycle.answerCount[answer] = Number(cycle.answerCount[answer] || 0) + 1;
    } else if (answer === 'yes') cycle.yesCount = Number(cycle.yesCount || 0) + 1;
    else if (answer === 'no') cycle.noCount = Number(cycle.noCount || 0) + 1;
    else cycle.unknownCount = Number(cycle.unknownCount || 0) + 1;
    memoryVerificationTotals.set(totalKey, cycle);
    // ponytail: index-only tallies; never auto-write ResortFacts (upgrade: admin review queue)
    return { ok: true };
  }

  const table = tableName();
  const voteItemKey = { pk: 'VOTE', sk: `WORLD#${worldId}#FIELD#${field}#SESSION#${sessionId}` };
  const foundVote = await docClient.send(new GetCommand({ TableName: table, Key: voteItemKey }));
  const previous = foundVote.Item?.answer;
  if (previous === answer) return { ok: true, duplicate: true };
  await docClient.send(new PutCommand({
    TableName: table,
    Item: {
      ...voteItemKey,
      worldId,
      sessionId,
      field,
      answer,
      liftName,
      winterSportsId,
      submittedAt: now.toISOString(),
    },
  }));
  const totalKey = `WORLD#${worldId}#FIELD#${field}`;
  const verifyKey = { pk: 'VERIFY', sk: totalKey };
  const foundVerify = await docClient.send(new GetCommand({ TableName: table, Key: verifyKey }));
  let verify = foundVerify.Item || { worldId, field, yesCount: 0, noCount: 0, unknownCount: 0 };
  if (field === 'passes') {
    verify.answerCount = (verify.answerCount || {});
    verify.answerCount[answer] = Number(verify.answerCount[answer] || 0) + 1;
  } else if (answer === 'yes') verify.yesCount = Number(verify.yesCount || 0) + 1;
  else if (answer === 'no') verify.noCount = Number(verify.noCount || 0) + 1;
  else verify.unknownCount = Number(verify.unknownCount || 0) + 1;
  // Drop legacy promote-cycle fields; votes stay as index tallies only.
  delete verify.candidateAnswer;
  delete verify.candidateCount;
  delete verify.promotedAnswer;
  delete verify.promotedAt;
  verify.updatedAt = now.toISOString();
  await docClient.send(new PutCommand({ TableName: table, Item: { ...verifyKey, ...verify } }));
  return { ok: true };
}

async function getVerification(worldId, field) {
  worldId = safeWorldId(worldId);
  if (!worldId || !['snowtubing', 'ski_rentals', 'ski_instructors', 'night_skiing', 'terrain_park', 'nordic', 'childcare', 'snowmaking', 'glacier', 'passes'].includes(field)) {
    return { ok: false, error: 'Invalid verification query' };
  }
  if (!useDynamo) {
    const cycle = memoryVerificationTotals.get(`${worldId}|${field}`) || {};
    return {
      ok: true,
      worldId,
      field,
      yesCount: Number(cycle.yesCount || 0),
      noCount: Number(cycle.noCount || 0),
      unknownCount: Number(cycle.unknownCount || 0),
      answerCount: cycle.answerCount || {},
    };
  }
  const found = await docClient.send(new GetCommand({
    TableName: tableName(),
    Key: { pk: 'VERIFY', sk: `WORLD#${worldId}#FIELD#${field}` },
  }));
  const item = found.Item || {};
  return {
    ok: true,
    worldId,
    field,
    yesCount: Number(item.yesCount || 0),
    noCount: Number(item.noCount || 0),
    unknownCount: Number(item.unknownCount || 0),
    answerCount: item.answerCount || {},
  };
}

async function recordRun(worldId, sessionId, metrics = {}, now = new Date()) {
  worldId = safeWorldId(worldId);
  sessionId = safeSessionId(sessionId);
  if (!worldId || !sessionId) return { ok: false, error: 'Invalid run' };
  const run = {
    topSpeedKph: Math.max(0, Math.min(250, Number(metrics.topSpeedKph) || 0)),
    largestJumpMeters: Math.max(0, Math.min(50, Number(metrics.largestJumpMeters) || 0)),
    walkedMeters: Math.max(0, Math.min(1000000, Number(metrics.walkedMeters) || 0)),
    longestPlayedSeconds: Math.max(0, Math.min(604800, Number(metrics.longestPlayedSeconds) || 0)),
    mostTrailsSkied: Math.max(0, Math.min(10000, Number(metrics.mostTrailsSkied) || 0)),
    longestDistanceMeters: Math.max(0, Math.min(1000000, Number(metrics.longestDistanceMeters) || 0)),
    mostVerticalDropMeters: Math.max(0, Math.min(100000, Number(metrics.mostVerticalDropMeters) || 0)),
    highestAltitudeMeters: Math.max(0, Math.min(10000, Number(metrics.highestAltitudeMeters) || 0)),
    longestAirSeconds: Math.max(0, Math.min(300, Number(metrics.longestAirSeconds) || 0)),
    mostJumpTurns: Math.max(0, Math.min(100, Number(metrics.mostJumpTurns) || 0)),
    mostLiftRides: Math.max(0, Math.min(10000, Number(metrics.mostLiftRides) || 0)),
    crashCount: Math.max(0, Math.min(10000, Number(metrics.crashCount) || 0)),
  };

  if (!useDynamo) {
    const buckets = [
      [memoryFun, worldId],
      [memoryFunDay.get(utcDay(now)) || new Map(), worldId],
      [memoryFunMonth.get(utcMonth(now)) || new Map(), worldId],
    ];
    for (const [bucket] of buckets) {
      const prior = bucket.get(worldId) || Object.fromEntries(Object.keys(run).map((key) => [key, 0]));
      bucket.set(worldId, Object.fromEntries(Object.keys(run).map((key) => [
        key, Math.max(Number(prior[key] || 0), run[key]),
      ])));
    }
    memoryFunDay.set(utcDay(now), buckets[1][0]);
    memoryFunMonth.set(utcMonth(now), buckets[2][0]);
    return { ok: true };
  }

  const table = tableName();
  const keys = [
    { pk: 'FUN', sk: `WORLD#${worldId}` },
    { pk: 'FUN', sk: `DAY#${utcDay(now)}#${worldId}` },
    { pk: 'FUN', sk: `MONTH#${utcMonth(now)}#${worldId}` },
  ];
  for (const key of keys) {
    const found = await docClient.send(new GetCommand({ TableName: table, Key: key }));
    const prior = found.Item || {};
    await docClient.send(new PutCommand({
      TableName: table,
      Item: {
        ...key,
        worldId,
        ...Object.fromEntries(Object.keys(run).map((metric) => [
          metric, Math.max(Number(prior[metric] || 0), run[metric]),
        ])),
        updatedAt: now.toISOString(),
      },
    }));
  }
  return { ok: true };
}

async function recordAchievement(worldId, sessionId, username, metric, metrics = {}, now = new Date()) {
  worldId = safeWorldId(worldId);
  sessionId = safeSessionId(sessionId);
  username = safeUsername(username);
  const limits = {
    topSpeedKph: 250,
    largestJumpMeters: 50,
    walkedMeters: 1000000,
    longestPlayedSeconds: 604800,
    mostTrailsSkied: 10000,
    longestDistanceMeters: 1000000,
    mostVerticalDropMeters: 100000,
    highestAltitudeMeters: 10000,
    longestAirSeconds: 300,
    mostJumpTurns: 100,
    mostLiftRides: 10000,
  };
  if (!worldId || !sessionId || !username || !Object.hasOwn(limits, metric)) {
    return { ok: false, error: 'Invalid achievement' };
  }
  const value = Math.max(0, Math.min(limits[metric], Number(metrics[metric]) || 0));
  if (!value) return { ok: false, error: 'Invalid achievement value' };
  const record = { worldId, sessionId, username, metric, value, recordedAt: now.toISOString() };
  const scopes = ['all', 'month', 'day'];
  const saved = [];

  if (!useDynamo) {
    for (const period of scopes) {
      let leaderboard = null;
      for (const [leaderWorldId, row] of funRowMap(period, now)) {
        const leaderValue = Number(row[metric] || 0);
        if (!leaderboard || leaderValue > leaderboard.value) leaderboard = { worldId: leaderWorldId, metric, value: leaderValue };
      }
      if (leaderboard && value < leaderboard.value) continue;
      const records = recordMap(period, now);
      const prior = records.get(metric);
      if (prior && prior.value >= value) continue;
      records.set(metric, record);
      if (period === 'day') memoryRecordsDay.set(utcDay(now), records);
      if (period === 'month') memoryRecordsMonth.set(utcMonth(now), records);
      saved.push(period);
    }
    return saved.length ? { ok: true, record, periods: saved } : { ok: false, conflict: true, record: null };
  }

  const prefixes = { all: 'WORLD#', day: `DAY#${utcDay(now)}#`, month: `MONTH#${utcMonth(now)}#` };
  for (const period of scopes) {
    let leaderboard = null;
    let exclusiveStartKey;
    do {
      const result = await docClient.send(new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': 'FUN', ':prefix': prefixes[period] },
        ExclusiveStartKey: exclusiveStartKey,
      }));
      for (const row of result.Items || []) {
        const leaderValue = Number(row[metric] || 0);
        if (!leaderboard || leaderValue > leaderboard.value) leaderboard = { worldId: row.worldId, metric, value: leaderValue };
      }
      exclusiveStartKey = result.LastEvaluatedKey;
    } while (exclusiveStartKey);
    if (leaderboard && value < leaderboard.value) continue;
    const sk = period === 'all' ? `METRIC#${metric}` : `${period === 'day' ? 'DAY#' + utcDay(now) : 'MONTH#' + utcMonth(now)}#METRIC#${metric}`;
    try {
      await docClient.send(new PutCommand({
        TableName: tableName(),
        Item: { pk: 'RECORD', sk, ...record, period },
        ConditionExpression: 'attribute_not_exists(#value) OR #value < :value',
        ExpressionAttributeNames: { '#value': 'value' },
        ExpressionAttributeValues: { ':value': value },
      }));
      saved.push(period);
    } catch (error) {
      if (error?.name !== 'ConditionalCheckFailedException') throw error;
    }
  }
  return saved.length ? { ok: true, record, periods: saved } : { ok: false, conflict: true, record: null };
}

async function getStats(period = 'all', now = new Date()) {
  const safePeriod = ['day', 'month', 'all'].includes(period) ? period : 'all';
  let counters = {};

  if (!useDynamo) {
    if (safePeriod === 'day') counters = memoryStats.get(`day:${utcDay(now)}`) || {};
    else if (safePeriod === 'month') counters = memoryStats.get(`month:${utcMonth(now)}`) || {};
    else counters = memoryStats.get('all') || {};
  } else {
    const prefixMap = {
      day: `DAY#${utcDay(now)}#`,
      month: `MONTH#${utcMonth(now)}#`,
      all: 'ALL#',
    };
    const skPrefix = prefixMap[safePeriod];
    let exclusiveStartKey;
    do {
      const result = await docClient.send(new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': 'STATS', ':prefix': skPrefix },
        ExclusiveStartKey: exclusiveStartKey,
      }));
      for (const item of result.Items || []) {
        if (item.worldId) counters[item.worldId] = Number(item.plays || 0);
      }
      exclusiveStartKey = result.LastEvaluatedKey;
    } while (exclusiveStartKey);
  }

  const nowSeconds = Math.floor(now.getTime() / 1000);
  const playing = {};
  if (!useDynamo) {
    for (const [sessionId, item] of memoryLive) {
      if (item.expiresAt <= nowSeconds) {
        memoryLive.delete(sessionId);
        continue;
      }
      playing[item.worldId] = (playing[item.worldId] || 0) + 1;
    }
  } else {
    let exclusiveStartKey;
    do {
      const result = await docClient.send(new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': 'LIVE' },
        ExclusiveStartKey: exclusiveStartKey,
      }));
      for (const item of result.Items || []) {
        if (Number(item.expiresAt || 0) <= nowSeconds) continue;
        if (item.worldId) playing[item.worldId] = (playing[item.worldId] || 0) + 1;
      }
      exclusiveStartKey = result.LastEvaluatedKey;
    } while (exclusiveStartKey);
  }

  let funRows = [];
  if (!useDynamo) {
    funRows = [...funRowMap(safePeriod, now).entries()].map(([worldId, row]) => ({ worldId, ...row }));
  } else {
    let exclusiveStartKey;
    const funPrefix = safePeriod === 'all' ? 'WORLD#'
      : safePeriod === 'day' ? `DAY#${utcDay(now)}#`
      : `MONTH#${utcMonth(now)}#`;
    do {
      const result = await docClient.send(new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': 'FUN', ':prefix': funPrefix },
        ExclusiveStartKey: exclusiveStartKey,
      }));
      for (const item of result.Items || []) {
        funRows.push({
          worldId: item.worldId,
          topSpeedKph: Number(item.topSpeedKph || 0),
          largestJumpMeters: Number(item.largestJumpMeters || 0),
          walkedMeters: Number(item.walkedMeters || 0),
          longestPlayedSeconds: Number(item.longestPlayedSeconds || 0),
          mostTrailsSkied: Number(item.mostTrailsSkied || 0),
          longestDistanceMeters: Number(item.longestDistanceMeters || 0),
          mostVerticalDropMeters: Number(item.mostVerticalDropMeters || 0),
          highestAltitudeMeters: Number(item.highestAltitudeMeters || 0),
          longestAirSeconds: Number(item.longestAirSeconds || 0),
          mostJumpTurns: Number(item.mostJumpTurns || 0),
          mostLiftRides: Number(item.mostLiftRides || 0),
          crashCount: Number(item.crashCount || 0),
        });
      }
      exclusiveStartKey = result.LastEvaluatedKey;
    } while (exclusiveStartKey);
  }
  const fastest = funRows.reduce((best, row) => row.topSpeedKph > (best?.topSpeedKph || 0) ? row : best, null);
  const biggestJump = funRows.reduce((best, row) => row.largestJumpMeters > (best?.largestJumpMeters || 0) ? row : best, null);
  const mostWalked = funRows.reduce((best, row) => row.walkedMeters > (best?.walkedMeters || 0) ? row : best, null);
  const mostTrails = funRows.reduce((best, row) => row.mostTrailsSkied > (best?.mostTrailsSkied || 0) ? row : best, null);
  const longestSession = funRows.reduce((best, row) => row.longestPlayedSeconds > (best?.longestPlayedSeconds || 0) ? row : best, null);
  const longestDistance = funRows.reduce((best, row) => row.longestDistanceMeters > (best?.longestDistanceMeters || 0) ? row : best, null);
  const mostVertical = funRows.reduce((best, row) => row.mostVerticalDropMeters > (best?.mostVerticalDropMeters || 0) ? row : best, null);
  const highestAltitude = funRows.reduce((best, row) => row.highestAltitudeMeters > (best?.highestAltitudeMeters || 0) ? row : best, null);
  const longestAir = funRows.reduce((best, row) => row.longestAirSeconds > (best?.longestAirSeconds || 0) ? row : best, null);
  const mostJumpTurns = funRows.reduce((best, row) => row.mostJumpTurns > (best?.mostJumpTurns || 0) ? row : best, null);
  const mostLiftRides = funRows.reduce((best, row) => row.mostLiftRides > (best?.mostLiftRides || 0) ? row : best, null);
  const mostCrashes = funRows.reduce((best, row) => row.crashCount > (best?.crashCount || 0) ? row : best, null);
  let records = {};
  if (!useDynamo) {
    records = Object.fromEntries([...recordMap(safePeriod, now).entries()]);
  } else {
    let exclusiveStartKey;
    const recordPrefix = safePeriod === 'all' ? 'METRIC#'
      : safePeriod === 'day' ? `DAY#${utcDay(now)}#METRIC#`
      : `MONTH#${utcMonth(now)}#METRIC#`;
    do {
      const result = await docClient.send(new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'pk = :pk AND begins_with(sk, :prefix)',
        ExpressionAttributeValues: { ':pk': 'RECORD', ':prefix': recordPrefix },
        ExclusiveStartKey: exclusiveStartKey,
      }));
      for (const item of result.Items || []) {
        if (item.metric) records[item.metric] = {
          worldId: item.worldId,
          username: item.username,
          value: Number(item.value || 0),
          recordedAt: item.recordedAt,
        };
      }
      exclusiveStartKey = result.LastEvaluatedKey;
    } while (exclusiveStartKey);
  }

  return {
    period: safePeriod,
    generatedAt: now.toISOString(),
    resorts: Object.entries(counters)
      .map(([worldId, plays]) => ({ worldId, plays: Number(plays || 0), playingNow: Number(playing[worldId] || 0) }))
      .sort((a, b) => b.plays - a.plays || a.worldId.localeCompare(b.worldId)),
    playingNow: Object.values(playing).reduce((sum, count) => sum + count, 0),
    fun: {
      fastest: fastest ? { worldId: fastest.worldId, topSpeedKph: fastest.topSpeedKph } : null,
      biggestJump: biggestJump ? { worldId: biggestJump.worldId, largestJumpMeters: biggestJump.largestJumpMeters } : null,
      mostWalked: mostWalked ? { worldId: mostWalked.worldId, walkedMeters: mostWalked.walkedMeters } : null,
      mostTrails: mostTrails ? { worldId: mostTrails.worldId, mostTrailsSkied: mostTrails.mostTrailsSkied } : null,
      longestSession: longestSession ? { worldId: longestSession.worldId, longestPlayedSeconds: longestSession.longestPlayedSeconds } : null,
      longestDistance: longestDistance ? { worldId: longestDistance.worldId, longestDistanceMeters: longestDistance.longestDistanceMeters } : null,
      mostVertical: mostVertical ? { worldId: mostVertical.worldId, mostVerticalDropMeters: mostVertical.mostVerticalDropMeters } : null,
      highestAltitude: highestAltitude ? { worldId: highestAltitude.worldId, highestAltitudeMeters: highestAltitude.highestAltitudeMeters } : null,
      longestAir: longestAir ? { worldId: longestAir.worldId, longestAirSeconds: longestAir.longestAirSeconds } : null,
      mostJumpTurns: mostJumpTurns ? { worldId: mostJumpTurns.worldId, mostJumpTurns: mostJumpTurns.mostJumpTurns } : null,
      mostLiftRides: mostLiftRides ? { worldId: mostLiftRides.worldId, mostLiftRides: mostLiftRides.mostLiftRides } : null,
      mostCrashes: mostCrashes ? { worldId: mostCrashes.worldId, crashCount: mostCrashes.crashCount } : null,
    },
    records,
  };
}

module.exports = { recordStart, heartbeat, recordRun, recordAchievement, recordVerification, getVerification, getStats };
