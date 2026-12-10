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

function utcDay(now) {
  return now.toISOString().slice(0, 10);
}

function utcMonth(now) {
  return now.toISOString().slice(0, 7);
}

function safeWorldId(worldId) {
  return /^[a-zA-Z0-9_-]{1,160}$/.test(String(worldId || '').trim()) ? String(worldId).trim() : '';
}

function safeSessionId(sessionId) {
  return /^[a-zA-Z0-9_-]{8,160}$/.test(String(sessionId || '').trim()) ? String(sessionId).trim() : '';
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
    crashCount: Math.max(0, Math.min(10000, Number(metrics.crashCount) || 0)),
  };

  if (!useDynamo) {
    const prior = memoryFun.get(worldId) || {
      topSpeedKph: 0, largestJumpMeters: 0, walkedMeters: 0,
      longestPlayedSeconds: 0, mostTrailsSkied: 0, longestDistanceMeters: 0,
      mostVerticalDropMeters: 0, highestAltitudeMeters: 0, longestAirSeconds: 0, crashCount: 0,
    };
    memoryFun.set(worldId, {
      topSpeedKph: Math.max(prior.topSpeedKph, run.topSpeedKph),
      largestJumpMeters: Math.max(prior.largestJumpMeters, run.largestJumpMeters),
      walkedMeters: prior.walkedMeters + run.walkedMeters,
      longestPlayedSeconds: Math.max(prior.longestPlayedSeconds, run.longestPlayedSeconds),
      mostTrailsSkied: Math.max(prior.mostTrailsSkied, run.mostTrailsSkied),
      longestDistanceMeters: Math.max(prior.longestDistanceMeters, run.longestDistanceMeters),
      mostVerticalDropMeters: Math.max(prior.mostVerticalDropMeters, run.mostVerticalDropMeters),
      highestAltitudeMeters: Math.max(prior.highestAltitudeMeters, run.highestAltitudeMeters),
      longestAirSeconds: Math.max(prior.longestAirSeconds, run.longestAirSeconds),
      crashCount: Math.max(prior.crashCount, run.crashCount),
    });
    return { ok: true };
  }

  const table = tableName();
  const key = { pk: 'FUN', sk: `WORLD#${worldId}` };
  const found = await docClient.send(new GetCommand({ TableName: table, Key: key }));
  const prior = found.Item || {
    topSpeedKph: 0, largestJumpMeters: 0, walkedMeters: 0,
    longestPlayedSeconds: 0, mostTrailsSkied: 0, longestDistanceMeters: 0,
    mostVerticalDropMeters: 0, highestAltitudeMeters: 0, longestAirSeconds: 0, crashCount: 0,
  };
  await docClient.send(new PutCommand({
    TableName: table,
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
  return { ok: true };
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
    funRows = [...memoryFun.entries()].map(([worldId, row]) => ({ worldId, ...row }));
  } else {
    let exclusiveStartKey;
    do {
      const result = await docClient.send(new QueryCommand({
        TableName: tableName(),
        KeyConditionExpression: 'pk = :pk',
        ExpressionAttributeValues: { ':pk': 'FUN' },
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
  const mostCrashes = funRows.reduce((best, row) => row.crashCount > (best?.crashCount || 0) ? row : best, null);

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
      mostCrashes: mostCrashes ? { worldId: mostCrashes.worldId, crashCount: mostCrashes.crashCount } : null,
    },
  };
}

module.exports = { recordStart, heartbeat, recordRun, getStats };
