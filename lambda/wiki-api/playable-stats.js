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
    crashCount: Math.max(0, Math.min(10000, Number(metrics.crashCount) || 0)),
  };
  const key = { pk: 'FUN', sk: `WORLD#${worldId}` };
  const found = await client.send(new GetCommand({ TableName: tableName, Key: key }));
  const prior = found.Item || {};
  await client.send(new PutCommand({
    TableName: tableName,
    Item: {
      ...key,
      worldId,
      topSpeedKph: Math.max(Number(prior.topSpeedKph || 0), run.topSpeedKph),
      largestJumpMeters: Math.max(Number(prior.largestJumpMeters || 0), run.largestJumpMeters),
      walkedMeters: Number(prior.walkedMeters || 0) + run.walkedMeters,
      longestPlayedSeconds: Math.max(Number(prior.longestPlayedSeconds || 0), run.longestPlayedSeconds),
      mostTrailsSkied: Math.max(Number(prior.mostTrailsSkied || 0), run.mostTrailsSkied),
      longestDistanceMeters: Math.max(Number(prior.longestDistanceMeters || 0), run.longestDistanceMeters),
      mostVerticalDropMeters: Math.max(Number(prior.mostVerticalDropMeters || 0), run.mostVerticalDropMeters),
      highestAltitudeMeters: Math.max(Number(prior.highestAltitudeMeters || 0), run.highestAltitudeMeters),
      longestAirSeconds: Math.max(Number(prior.longestAirSeconds || 0), run.longestAirSeconds),
      crashCount: Math.max(Number(prior.crashCount || 0), run.crashCount),
      updatedAt: now.toISOString(),
    },
  }));
  return { status: 204, body: null };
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
  const funRows = (await queryItems('FUN')).map((item) => ({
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
  const mostCrashes = funRows.reduce((best, row) => row.crashCount > (best?.crashCount || 0) ? row : best, null);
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
        fastest: fastest ? { worldId: fastest.worldId, topSpeedKph: fastest.topSpeedKph } : null,
        biggestJump: biggestJump ? { worldId: biggestJump.worldId, largestJumpMeters: biggestJump.largestJumpMeters } : null,
        mostWalked: mostWalked ? { worldId: mostWalked.worldId, walkedMeters: mostWalked.walkedMeters } : null,
        mostTrails: mostTrails ? { worldId: mostTrails.worldId, mostTrailsSkied: mostTrails.mostTrailsSkied } : null,
        longestSession: longestSession ? { worldId: longestSession.worldId, longestPlayedSeconds: longestSession.longestPlayedSeconds } : null,
        longestDistance: longestDistance ? { worldId: longestDistance.worldId, longestDistanceMeters: longestDistance.longestDistanceMeters } : null,
        mostVertical: mostVertical ? { worldId: mostVertical.worldId, mostVerticalDropMeters: mostVertical.mostVerticalDropMeters } : null,
        highestAltitude: highestAltitude ? { worldId: highestAltitude.worldId, highestAltitudeMeters: highestAltitude.highestAltitudeMeters } : null,
        longestAir: longestAir ? { worldId: longestAir.worldId, longestAirSeconds: longestAir.longestAirSeconds } : null,
        mostCrashes: mostCrashes ? { worldId: mostCrashes.worldId, crashCount: mostCrashes.crashCount } : null,
      },
    },
  };
}

async function handlePlayableRequest({ method, pathParts, query, body }) {
  if (pathParts[0] !== 'playable') return null;
  if (method === 'GET' && pathParts.length === 2 && pathParts[1] === 'stats') {
    return getStats(String(query.period || 'all'));
  }
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'start') return recordStart(body || {});
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'heartbeat') return heartbeat(body || {});
  if (method === 'POST' && pathParts.length === 2 && pathParts[1] === 'run') return recordRun(body || {});
  return null;
}

module.exports = { handlePlayableRequest };
