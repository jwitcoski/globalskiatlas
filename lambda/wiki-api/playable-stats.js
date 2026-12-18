const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');

const region = process.env.COGNITO_REGION || process.env.AWS_REGION || 'us-east-1';
const prefix = process.env.DYNAMODB_TABLE_PREFIX || 'atlas';
const tableName = `${prefix}-PlayableStats`;
const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region }));

function day(now) { return now.toISOString().slice(0, 10); }
function month(now) { return now.toISOString().slice(0, 7); }
function safeWorldId(value) {
  return /^[a-zA-Z0-9_-]{1,160}$/.test(String(value || '').trim()) ? String(value).trim() : '';
}
function safeSessionId(value) {
  return /^[a-zA-Z0-9_-]{8,160}$/.test(String(value || '').trim()) ? String(value).trim() : '';
}
function safeUsername(value) {
  const username = String(value || '').trim().replace(/\s+/g, ' ');
  return /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{1,23}$/.test(username) ? username : '';
}

async function recordStart(body, now = new Date()) {
  const worldId = safeWorldId(body.worldId || body.world_id);
  const sessionId = safeSessionId(body.sessionId || body.session_id);
  if (!worldId) return { status: 400, body: { ok: false, error: 'Invalid world_id' } };
  const surface = ['ride', 'diorama'].includes(body.surface) ? body.surface : 'unknown';
  for (const sk of [`DAY#${day(now)}#${worldId}`, `MONTH#${month(now)}#${worldId}`, `ALL#${worldId}`]) {
    await client.send(new UpdateCommand({
      TableName: tableName,
      Key: { pk: 'STATS', sk },
      UpdateExpression: 'SET plays = if_not_exists(plays, :zero) + :one, worldId = :world, surface = :surface',
      ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':world': worldId, ':surface': surface },
    }));
  }
  if (sessionId) await heartbeat({ worldId, sessionId }, now);
  return { status: 204, body: null };
}

async function heartbeat(body, now = new Date()) {
  const worldId = safeWorldId(body.worldId || body.world_id);
  const sessionId = safeSessionId(body.sessionId || body.session_id);
  if (!worldId || !sessionId) return { status: 400, body: { ok: false, error: 'Invalid activity' } };
  await client.send(new PutCommand({
    TableName: tableName,
    Item: { pk: 'LIVE', sk: `SESSION#${sessionId}`, worldId, expiresAt: Math.floor(now.getTime() / 1000) + 180 },
  }));
  return { status: 204, body: null };
}

async function recordVerification(body, now = new Date()) {
  const worldId = safeWorldId(body.worldId || body.world_id);
  const sessionId = safeSessionId(body.sessionId || body.session_id);
  const booleanFields = new Set(['snowtubing', 'ski_rentals', 'ski_instructors', 'night_skiing', 'terrain_park', 'nordic', 'childcare', 'snowmaking', 'glacier']);
  const field = String(body.field || '');
  const answer = String(body.answer || '');
  const validField = booleanFields.has(field) || field === 'passes' || field === 'essay_rating' || field === 'essay_feedback';
  const validAnswer = booleanFields.has(field)
    ? ['yes', 'no', 'unknown'].includes(answer)
    : field === 'passes'
      ? (answer === 'none' || (answer.length >= 1 && answer.length <= 80))
      : field === 'essay_rating'
        ? /^(?:[1-9]|10)$/.test(answer)
        : field === 'essay_feedback' && (['inaccurate', 'ai_jargon'].includes(answer) || /^other: .{1,500}$/.test(answer));
  const liftName = String(body.liftName || body.lift_name || '').trim().slice(0, 160);
  const winterSportsId = /^[a-zA-Z0-9_-]{1,160}$/.test(String(body.winterSportsId || '').trim())
    ? String(body.winterSportsId).trim()
    : '';
  if (!worldId || !sessionId || !validField || !validAnswer) {
    return { status: 400, body: { ok: false, error: 'Invalid verification' } };
  }
  const voteKey = { pk: 'VOTE', sk: `WORLD#${worldId}#FIELD#${field}#SESSION#${sessionId}` };
  const foundVote = await client.send(new GetCommand({ TableName: tableName, Key: voteKey }));
  const previous = foundVote.Item?.answer;
  if (previous === answer) return { status: 200, body: { ok: true, duplicate: true } };
  await client.send(new PutCommand({
    TableName: tableName,
    Item: {
      ...voteKey,
      worldId,
      sessionId,
      field,
      answer,
      liftName,
      winterSportsId,
      submittedAt: now.toISOString(),
    },
  }));
  const verifyKey = { pk: 'VERIFY', sk: `WORLD#${worldId}#FIELD#${field}` };
  const foundVerify = await client.send(new GetCommand({ TableName: tableName, Key: verifyKey }));
  const verify = foundVerify.Item || { worldId, field, yesCount: 0, noCount: 0, unknownCount: 0 };
  if (field === 'passes' || field === 'essay_rating' || field === 'essay_feedback') {
    verify.answerCount = verify.answerCount || {};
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
  await client.send(new PutCommand({ TableName: tableName, Item: { ...verifyKey, ...verify } }));
  return { status: 204, body: null };
}

async function getVerification(query) {
  const worldId = safeWorldId(query.worldId || query.world_id);
  const field = String(query.field || '');
  const validFields = new Set(['snowtubing', 'ski_rentals', 'ski_instructors', 'night_skiing', 'terrain_park', 'nordic', 'childcare', 'snowmaking', 'glacier', 'passes', 'essay_rating', 'essay_feedback']);
  if (!worldId || !validFields.has(field)) {
    return { status: 400, body: { ok: false, error: 'Invalid verification query' } };
  }
  const found = await client.send(new GetCommand({
    TableName: tableName,
    Key: { pk: 'VERIFY', sk: `WORLD#${worldId}#FIELD#${field}` },
  }));
  const item = found.Item || {};
  return {
    status: 200,
    body: {
      ok: true,
      worldId,
      field,
      yesCount: Number(item.yesCount || 0),
      noCount: Number(item.noCount || 0),
      unknownCount: Number(item.unknownCount || 0),
      answerCount: item.answerCount || {},
    },
  };
}

async function recordRun(body, now = new Date()) {
  const worldId = safeWorldId(body.worldId || body.world_id);
  const sessionId = safeSessionId(body.sessionId || body.session_id);
  if (!worldId || !sessionId) return { status: 400, body: { ok: false, error: 'Invalid run' } };
  const metrics = body.metrics || {};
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
  const keys = [
    { pk: 'FUN', sk: `WORLD#${worldId}` },
    { pk: 'FUN', sk: `DAY#${day(now)}#${worldId}` },
    { pk: 'FUN', sk: `MONTH#${month(now)}#${worldId}` },
  ];
  for (const key of keys) {
    const found = await client.send(new GetCommand({ TableName: tableName, Key: key }));
    const prior = found.Item || {};
    await client.send(new PutCommand({
      TableName: tableName,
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
  if (body.username && body.metric) return recordAchievement(body, now);
  return { status: 204, body: null };
}

async function recordAchievement(body, now = new Date()) {
  const worldId = safeWorldId(body.worldId || body.world_id);
  const sessionId = safeSessionId(body.sessionId || body.session_id);
  const username = safeUsername(body.username);
  const metric = String(body.metric || '');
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
    crashCount: 10000,
  };
  if (!worldId || !sessionId || !username || !Object.hasOwn(limits, metric)) {
    return { status: 400, body: { ok: false, error: 'Invalid achievement' } };
  }
  const value = Math.max(0, Math.min(limits[metric], Number(body.metrics?.[metric]) || 0));
  if (!value) return { status: 400, body: { ok: false, error: 'Invalid achievement value' } };
  const record = { worldId, sessionId, username, metric, value, recordedAt: now.toISOString() };
  const saved = [];
  for (const period of ['all', 'month', 'day']) {
    const sk = period === 'all' ? `METRIC#${metric}` : `${period === 'day' ? 'DAY#' + day(now) : 'MONTH#' + month(now)}#METRIC#${metric}`;
    try {
      await client.send(new PutCommand({
        TableName: tableName,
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
  return saved.length
    ? { status: 200, body: { ok: true, record, periods: saved } }
    : { status: 409, body: { ok: false, conflict: true, record: null } };
}

async function queryItems(pk, skPrefix) {
  const items = [];
  let exclusiveStartKey;
  do {
    const input = {
      TableName: tableName,
      KeyConditionExpression: 'pk = :pk',
      ExpressionAttributeValues: { ':pk': pk },
      ExclusiveStartKey: exclusiveStartKey,
    };
    if (skPrefix) {
      input.KeyConditionExpression = 'pk = :pk AND begins_with(sk, :prefix)';
      input.ExpressionAttributeValues[':prefix'] = skPrefix;
    }
    const result = await client.send(new QueryCommand(input));
    items.push(...(result.Items || []));
    exclusiveStartKey = result.LastEvaluatedKey;
  } while (exclusiveStartKey);
  return items;
}

async function getStats(period, now = new Date()) {
  const safePeriod = ['day', 'month', 'all'].includes(period) ? period : 'all';
  const skPrefix = safePeriod === 'day' ? `DAY#${day(now)}#`
    : safePeriod === 'month' ? `MONTH#${month(now)}#`
    : 'ALL#';
  const counters = {};
  for (const item of await queryItems('STATS', skPrefix)) {
    if (item.worldId) counters[item.worldId] = Number(item.plays || 0);
  }
  const playing = {};
  const nowSeconds = Math.floor(now.getTime() / 1000);
  for (const item of await queryItems('LIVE')) {
    if (Number(item.expiresAt || 0) <= nowSeconds) continue;
    if (item.worldId) playing[item.worldId] = (playing[item.worldId] || 0) + 1;
  }
  const funPrefix = safePeriod === 'all' ? 'WORLD#'
    : safePeriod === 'day' ? `DAY#${day(now)}#`
    : `MONTH#${month(now)}#`;
  const funRows = (await queryItems('FUN', funPrefix)).map((item) => ({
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
  }));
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
  const records = {};
  const recordPrefix = safePeriod === 'all' ? 'METRIC#'
    : safePeriod === 'day' ? `DAY#${day(now)}#METRIC#`
    : `MONTH#${month(now)}#METRIC#`;
  for (const item of await queryItems('RECORD', recordPrefix)) {
    if (item.metric) records[item.metric] = {
      worldId: item.worldId,
      username: item.username,
      value: Number(item.value || 0),
      recordedAt: item.recordedAt,
    };
  }
  const named = (metric, fallback) => records[metric]
    ? { worldId: records[metric].worldId, [metric]: records[metric].value }
    : fallback;
  return {
    status: 200,
    body: {
      period: safePeriod,
      generatedAt: now.toISOString(),
      resorts: Object.entries(counters).map(([worldId, plays]) => ({
        worldId, plays: Number(plays), playingNow: Number(playing[worldId] || 0),
      })).sort((a, b) => b.plays - a.plays || a.worldId.localeCompare(b.worldId)),
      playingNow: Object.values(playing).reduce((sum, count) => sum + count, 0),
      fun: {
        fastest: named('topSpeedKph', fastest ? { worldId: fastest.worldId, topSpeedKph: fastest.topSpeedKph } : null),
        biggestJump: named('largestJumpMeters', biggestJump ? { worldId: biggestJump.worldId, largestJumpMeters: biggestJump.largestJumpMeters } : null),
        mostWalked: named('walkedMeters', mostWalked ? { worldId: mostWalked.worldId, walkedMeters: mostWalked.walkedMeters } : null),
        mostTrails: named('mostTrailsSkied', mostTrails ? { worldId: mostTrails.worldId, mostTrailsSkied: mostTrails.mostTrailsSkied } : null),
        longestSession: named('longestPlayedSeconds', longestSession ? { worldId: longestSession.worldId, longestPlayedSeconds: longestSession.longestPlayedSeconds } : null),
        longestDistance: named('longestDistanceMeters', longestDistance ? { worldId: longestDistance.worldId, longestDistanceMeters: longestDistance.longestDistanceMeters } : null),
        mostVertical: named('mostVerticalDropMeters', mostVertical ? { worldId: mostVertical.worldId, mostVerticalDropMeters: mostVertical.mostVerticalDropMeters } : null),
        highestAltitude: named('highestAltitudeMeters', highestAltitude ? { worldId: highestAltitude.worldId, highestAltitudeMeters: highestAltitude.highestAltitudeMeters } : null),
        longestAir: named('longestAirSeconds', longestAir ? { worldId: longestAir.worldId, longestAirSeconds: longestAir.longestAirSeconds } : null),
        mostJumpTurns: named('mostJumpTurns', mostJumpTurns ? { worldId: mostJumpTurns.worldId, mostJumpTurns: mostJumpTurns.mostJumpTurns } : null),
        mostLiftRides: named('mostLiftRides', mostLiftRides ? { worldId: mostLiftRides.worldId, mostLiftRides: mostLiftRides.mostLiftRides } : null),
        mostCrashes: named('crashCount', mostCrashes ? { worldId: mostCrashes.worldId, crashCount: mostCrashes.crashCount } : null),
      },
      records,
    },
  };
}

async function handlePlayableRequest({ method, pathParts, query, body }) {
  if (pathParts[0] !== 'playable') return null;
  if (method === 'GET' && pathParts.length === 2 && pathParts[1] === 'stats') {
    return getStats(String(query.period || 'all'));
  }
  if (method === 'GET' && pathParts.length === 2 && pathParts[1] === 'verify') return getVerification(query);
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'start') return recordStart(body || {});
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'heartbeat') return heartbeat(body || {});
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'run') return recordRun(body || {});
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'record') return recordAchievement(body || {});
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'verify') return recordVerification(body || {});
  return null;
}

module.exports = { handlePlayableRequest };
