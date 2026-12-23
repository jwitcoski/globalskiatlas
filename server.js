/**
 * Global Ski Atlas — Express server.
 * Serves all static frontend files at / and the wiki API at /wiki/*.
 * Wiki UI pages live in ./wiki/ and are served at /wiki/*.
 * Cognito: set in .env or project.local.properties.
 * DynamoDB: set DYNAMODB_TABLE_PREFIX (e.g. "atlas") and AWS_REGION in .env.
 */
const fs = require('fs');
const path = require('path');

// Load project.local.properties (Cognito overrides, same format as ywiki)
const localPropsPath = path.join(__dirname, 'project.local.properties');
if (fs.existsSync(localPropsPath)) {
  const content = fs.readFileSync(localPropsPath, 'utf8');
  const map = { userPoolId: 'COGNITO_USER_POOL_ID', region: 'COGNITO_REGION', clientId: 'COGNITO_CLIENT_ID', domain: 'COGNITO_DOMAIN' };
  content.split(/\r?\n/).forEach((line) => {
    const m = line.trim().match(/^\s*cognito\.(userPoolId|region|clientId|domain)\s*=\s*(.*)$/);
    if (m && map[m[1]]) {
      const val = m[2].trim();
      if (val) process.env[map[m[1]]] = process.env[map[m[1]]] || val;
    }
  });
}

require('dotenv').config({ path: path.join(__dirname, '.env') });

const express = require('express');
const { createServer } = require('http');

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT) || 3000;

// --- Cognito config ----------------------------------------------------------
function readAuthConfigFile() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'auth', 'config'), 'utf8'));
  } catch (e) {
    return {};
  }
}
const fileAuth = readAuthConfigFile();
const cognito = {
  userPoolId: process.env.COGNITO_USER_POOL_ID || fileAuth.userPoolId || '',
  region:     process.env.COGNITO_REGION || fileAuth.region || 'us-east-1',
  clientId:   process.env.COGNITO_CLIENT_ID || fileAuth.clientId || '',
  domain:     process.env.COGNITO_DOMAIN || fileAuth.domain || '',
};
const domainUrl = cognito.domain
  ? (cognito.domain.includes('://') ? cognito.domain : `https://${cognito.domain}.auth.${cognito.region}.amazoncognito.com`)
  : '';
const isCognitoConfigured = !!(cognito.userPoolId && cognito.clientId);

// --- Wiki store (DynamoDB if DYNAMODB_TABLE_PREFIX set, else in-memory) ------
const wikiStore = require('./lib/wiki-store');
const playableStats = require('./lib/playable-stats');

// --- JWT validation ----------------------------------------------------------
let jwtValidator = null;
if (isCognitoConfigured) {
  try {
    const { JwksClient } = require('jwks-rsa');
    const jwt = require('jsonwebtoken');
    const jwksUri = `https://cognito-idp.${cognito.region}.amazonaws.com/${cognito.userPoolId}/.well-known/jwks.json`;
    const jwksClient = new JwksClient({ jwksUri, cache: true });
    const expectedIssuer = `https://cognito-idp.${cognito.region}.amazonaws.com/${cognito.userPoolId}`;
    jwtValidator = {
      async validate(bearerToken) {
        if (!bearerToken || !bearerToken.startsWith('Bearer ')) return null;
        const token = bearerToken.slice(7).trim();
        if (!token) return null;
        try {
          const decoded = jwt.decode(token, { complete: true });
          if (!decoded || !decoded.header.kid) return null;
          const key = await jwksClient.getSigningKey(decoded.header.kid);
          const pubKey = key.getPublicKey();
          const payload = jwt.verify(token, pubKey, {
            algorithms: ['RS256'],
            issuer: expectedIssuer,
            audience: cognito.clientId,
          });
          if (payload.token_use !== 'id') return null;
          return {
            sub: payload.sub,
            email: payload.email,
            username: payload['cognito:username'] || payload.preferred_username,
          };
        } catch (err) {
          return null;
        }
      },
    };
  } catch (err) {
    console.warn('Cognito JWT validation disabled:', err.message);
  }
}

async function requireCognito(req, res, next) {
  if (!isCognitoConfigured) return next();
  if (!jwtValidator) return next();
  const principal = await jwtValidator.validate(req.headers.authorization);
  if (principal) {
    req.cognitoPrincipal = principal;
    return next();
  }
  res.status(401).json({ error: 'Unauthorized', message: 'Valid Cognito token required' });
}

const adminUserIds = (process.env.ADMIN_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
function isAdmin(principal) {
  return principal && adminUserIds.length > 0 && adminUserIds.includes(principal.sub);
}
async function requireAdmin(req, res, next) {
  await requireCognito(req, res, function () {
    if (isAdmin(req.cognitoPrincipal)) return next();
    res.status(403).json({ error: 'Forbidden', message: 'Admin required' });
  });
}

/** Optional auth: set req.cognitoPrincipal if valid token present; never 401. */
async function optionalCognito(req, res, next) {
  if (!isCognitoConfigured || !jwtValidator) return next();
  const principal = await jwtValidator.validate(req.headers.authorization);
  if (principal) req.cognitoPrincipal = principal;
  next();
}

function userDisplayName(principal) {
  if (!principal) return null;
  return principal.username || principal.email || principal.sub || null;
}

// --- Rate limiting (per user per minute) -------------------------------------
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = {
  save:   parseInt(process.env.WIKI_RATE_LIMIT_SAVE, 10) || 10,
  flag:   parseInt(process.env.WIKI_RATE_LIMIT_FLAG, 10) || 5,
  refresh: parseInt(process.env.WIKI_RATE_LIMIT_REFRESH, 10) || 3,
  osmFix: parseInt(process.env.WIKI_RATE_LIMIT_OSM_FIX, 10) || 5,
};
const rateLimitBuckets = new Map(); // key (userId:action) -> [timestamps]

function pruneOldTimestamps(timestamps) {
  const cutoff = Date.now() - RATE_LIMIT_WINDOW_MS;
  while (timestamps.length && timestamps[0] < cutoff) timestamps.shift();
}

function rateLimitByUser(action, maxPerMinute, options = {}) {
  const onlyWhen = options.onlyWhen || (() => true);
  return (req, res, next) => {
    if (!onlyWhen(req)) return next();
    const userId = req.cognitoPrincipal ? req.cognitoPrincipal.sub : null;
    if (!userId) return next();
    const key = userId + ':' + action;
    let timestamps = rateLimitBuckets.get(key);
    if (!timestamps) {
      timestamps = [];
      rateLimitBuckets.set(key, timestamps);
    }
    pruneOldTimestamps(timestamps);
    if (timestamps.length >= maxPerMinute) {
      res.set('Retry-After', '60');
      return res.status(429).json({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded. Try again in a minute.',
      });
    }
    timestamps.push(Date.now());
    next();
  };
}

function rateLimitByIp(action, maxPerMinute) {
  return (req, res, next) => {
    const ip = req.ip || req.headers['x-forwarded-for'] || 'anon';
    const key = String(ip) + ':' + action;
    let timestamps = rateLimitBuckets.get(key);
    if (!timestamps) {
      timestamps = [];
      rateLimitBuckets.set(key, timestamps);
    }
    pruneOldTimestamps(timestamps);
    if (timestamps.length >= maxPerMinute) {
      res.set('Retry-After', '60');
      return res.status(429).json({
        error: 'Too Many Requests',
        message: 'Rate limit exceeded. Try again in a minute.',
      });
    }
    timestamps.push(Date.now());
    next();
  };
}

// --- Wiki API handlers (used for both /wiki and /api/wiki) --------------------
async function handleWikiIndex(req, res) {
  try {
    const staticPath = path.join(__dirname, 'wiki-index.json');
    if (fs.existsSync(staticPath)) {
      res.set('Content-Type', 'application/json; charset=utf-8');
      return res.sendFile(staticPath);
    }
    const pages = await wikiStore.listPages();
    res.json({ pages });
  } catch (err) {
    console.error('GET wiki/index', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function handleWikiGetPage(req, res) {
  const pageId = req.params.pageId;
  try {
    const entry = await wikiStore.getPage(pageId);
    if (entry && entry.hidden && !isAdmin(req.cognitoPrincipal)) {
      return res.status(404).json(null);
    }
    if (process.env.NODE_ENV !== 'production') {
      console.log('GET page "%s" -> %s', pageId, entry ? 'found' : 'null');
    }
    res.json(entry || null);
  } catch (err) {
    console.error('GET wiki page', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function handleWikiRevisions(req, res) {
  const pageId = req.params.pageId;
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
  try {
    const items = await wikiStore.listRevisions(pageId, limit);
    res.json({ revisions: items });
  } catch (err) {
    console.error('GET wiki revisions', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function handleWikiComments(req, res) {
  const pageId = req.params.pageId;
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200);
  try {
    const items = await wikiStore.listComments(pageId, limit);
    res.json({ comments: items });
  } catch (err) {
    console.error('GET wiki comments', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function handleWikiPostPage(req, res) {
  const entry = req.body;
  if (!entry || typeof entry.path !== 'string') {
    return res.status(400).json({ error: 'Bad Request', message: 'path required' });
  }
  const pageId = entry.path.replace(/^\/+/, '');
  if (!pageId) return res.status(400).json({ error: 'Bad Request', message: 'path required' });
  const comment = typeof entry.comment === 'string' ? entry.comment.trim() : '';
  if (!comment) return res.status(400).json({ error: 'Bad Request', message: 'comment required (describe what you changed)' });
  const content = typeof entry.content === 'string' ? entry.content : '';
  const title = typeof entry.title === 'string' ? entry.title : pageId;
  const userId = req.cognitoPrincipal ? req.cognitoPrincipal.sub : null;
  const now = new Date().toISOString();
  const displayName = userDisplayName(req.cognitoPrincipal);
  try {
  let page = await wikiStore.getPage(pageId);
  if (!page) {
    page = { pageId, title, content, createdAt: now, updatedAt: now, createdBy: userId, updatedBy: userId, status: 'published', currentRevisionId: null };
    await wikiStore.putPage(page);
    const rev = await wikiStore.createRevision(pageId, content, userId, comment, 'approved', displayName, '');
    await wikiStore.updatePageContent(pageId, content, now, userId, rev.revisionId);
    await wikiStore.addComment(pageId, userId, 'Edit: ' + comment, null, displayName);
    return res.status(200).end();
  }
  if (page.locked && !isAdmin(req.cognitoPrincipal)) {
    return res.status(403).json({ error: 'Forbidden', message: 'This page is locked. Only admins can edit.' });
  }
  const rev = await wikiStore.createRevision(pageId, content, userId, comment, 'pending', displayName, page.content || '');
    await wikiStore.addComment(pageId, userId, 'Proposed: ' + comment, null, displayName);
    res.status(202).json({ revisionId: rev.revisionId, status: 'pending', message: 'Change proposed; pending accept/reject' });
  } catch (err) {
    console.error('POST wiki', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function handleWikiAcceptRevision(req, res) {
  const { pageId, revisionId } = req.params;
  const comment = typeof req.body === 'object' && typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
  if (!comment) return res.status(400).json({ error: 'Bad Request', message: 'comment required' });
  const userId = req.cognitoPrincipal ? req.cognitoPrincipal.sub : null;
  const displayName = userDisplayName(req.cognitoPrincipal);
  try {
    const rev = await wikiStore.getRevision(pageId, revisionId);
    if (!rev) return res.status(404).json({ error: 'Not Found', message: 'Revision not found' });
    if (rev.status !== 'pending') return res.status(404).json({ error: 'Not Found', message: 'Revision not pending' });
    if (rev.userId && rev.userId === userId) {
      return res.status(403).json({ error: 'Forbidden', message: 'You cannot accept your own revision; another user must accept it.' });
    }
    const accepted = await wikiStore.acceptRevision(pageId, revisionId, userId, { adminOverride: isAdmin(req.cognitoPrincipal) });
    await wikiStore.addComment(pageId, userId, 'Accepted: ' + comment, null, displayName);
    res.json(accepted);
  } catch (err) {
    console.error('POST accept revision', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function handleWikiRejectRevision(req, res) {
  const { pageId, revisionId } = req.params;
  const comment = typeof req.body === 'object' && typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
  if (!comment) return res.status(400).json({ error: 'Bad Request', message: 'comment required' });
  const userId = req.cognitoPrincipal ? req.cognitoPrincipal.sub : null;
  const displayName = userDisplayName(req.cognitoPrincipal);
  try {
    const rev = await wikiStore.rejectRevision(pageId, revisionId, { adminOverride: isAdmin(req.cognitoPrincipal) });
    if (!rev) return res.status(404).json({ error: 'Not Found', message: 'Revision not found or not pending' });
    await wikiStore.addComment(pageId, userId, 'Rejected: ' + comment, null, displayName);
    res.json(rev);
  } catch (err) {
    console.error('POST reject revision', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

// --- API routes (before static middleware) -----------------------------------
app.get('/version', (req, res) => {
  const pkg = require('./package.json');
  res.type('text/plain').send(pkg.version || '0.0.0');
});

app.get('/auth/config', (req, res) => {
  res.json({
    configured: isCognitoConfigured,
    region:     cognito.region,
    userPoolId: cognito.userPoolId || '',
    clientId:   cognito.clientId || '',
    domain:     domainUrl,
  });
});

// Explicit routes so GET /api/wiki and GET /api/wiki/index both return the index
app.get('/wiki-index.json', handleWikiIndex);
app.get('/api/wiki/index', handleWikiIndex);
app.get('/api/wiki', handleWikiIndex);

app.get('/api/wiki/admin/me', requireCognito, (req, res) => {
  res.json({ admin: isAdmin(req.cognitoPrincipal) });
});

const PASS_CONFIRMED_TSV = path.join(__dirname, 'data/passes/confirmed.tsv');
const PASS_CONFIRMED_JSONL = path.join(__dirname, 'data/passes/confirmed.jsonl');
const PASS_REVIEW_QUEUE = path.join(__dirname, 'data/passes/reports/review-queue.json');

function readConfirmedRows() {
  if (!fs.existsSync(PASS_CONFIRMED_JSONL)) return [];
  return fs.readFileSync(PASS_CONFIRMED_JSONL, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
}

app.get('/api/pass-review/queue', (req, res) => {
  if (!fs.existsSync(PASS_REVIEW_QUEUE)) {
    return res.status(404).json({
      error: 'Review queue missing',
      message: 'Run: node scripts/join-pass-affiliations.mjs',
    });
  }
  const queue = JSON.parse(fs.readFileSync(PASS_REVIEW_QUEUE, 'utf8'));
  const confirmed = readConfirmedRows().filter((r) => r.action === 'confirm');
  const skipped = new Set(
    readConfirmedRows().filter((r) => r.action === 'skip').map((r) => r.storm_name + '|' + (r.region || ''))
  );
  const osmMissing = readConfirmedRows().filter((r) => r.action === 'osm_missing');
  res.json({
    season: queue.season,
    confirmed_count: confirmed.length,
    items: queue.items || [],
    confirmed,
    skipped: [...skipped],
    osm_missing: osmMissing,
  });
});

app.get('/api/pass-review/confirmed', (req, res) => {
  res.json({ rows: readConfirmedRows() });
});

app.post('/api/pass-review/confirm', (req, res) => {
  const body = req.body || {};
  const storm_name = String(body.storm_name || '').trim();
  const atlas_name = String(body.atlas_name || '').trim();
  const pass = String(body.pass || (Array.isArray(body.passes) ? body.passes.join(',') : '')).trim();
  if (!storm_name || !atlas_name) {
    return res.status(400).json({ error: 'storm_name and atlas_name required' });
  }
  fs.mkdirSync(path.dirname(PASS_CONFIRMED_TSV), { recursive: true });
  if (!fs.existsSync(PASS_CONFIRMED_TSV)) {
    fs.writeFileSync(PASS_CONFIRMED_TSV, 'storm_name\tatlas_name\tpass\n');
  }
  fs.appendFileSync(PASS_CONFIRMED_TSV, [storm_name, atlas_name, pass].join('\t') + '\n');
  const record = {
    action: 'confirm',
    storm_name,
    atlas_name,
    pass,
    passes: Array.isArray(body.passes) ? body.passes : pass.split(',').filter(Boolean),
    region: String(body.region || ''),
    winter_sports_id: String(body.winter_sports_id || ''),
    page_id: String(body.page_id || ''),
    confirmed_at: new Date().toISOString(),
  };
  fs.appendFileSync(PASS_CONFIRMED_JSONL, JSON.stringify(record) + '\n');
  try {
    require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'scripts/sync-pass-overrides.mjs')], {
      cwd: __dirname,
      stdio: 'ignore'
    });
  } catch (err) {
    console.warn('sync-pass-overrides', err.message);
  }
  res.json({ ok: true, record });
});

app.post('/api/pass-review/skip', (req, res) => {
  const storm_name = String((req.body || {}).storm_name || '').trim();
  if (!storm_name) return res.status(400).json({ error: 'storm_name required' });
  fs.mkdirSync(path.dirname(PASS_CONFIRMED_JSONL), { recursive: true });
  const record = {
    action: 'skip',
    storm_name,
    atlas_name: '',
    pass: String((req.body || {}).pass || ''),
    region: String((req.body || {}).region || ''),
    confirmed_at: new Date().toISOString(),
  };
  fs.appendFileSync(PASS_CONFIRMED_JSONL, JSON.stringify(record) + '\n');
  try {
    require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'scripts/sync-pass-overrides.mjs')], {
      cwd: __dirname,
      stdio: 'ignore'
    });
  } catch (err) {
    console.warn('sync-pass-overrides', err.message);
  }
  res.json({ ok: true, record });
});

app.post('/api/pass-review/osm-missing', (req, res) => {
  const body = req.body || {};
  const storm_name = String(body.storm_name || '').trim();
  if (!storm_name) return res.status(400).json({ error: 'storm_name required' });
  fs.mkdirSync(path.dirname(PASS_CONFIRMED_JSONL), { recursive: true });
  const record = {
    action: 'osm_missing',
    storm_name,
    atlas_name: '',
    pass: String(body.pass || (Array.isArray(body.passes) ? body.passes.join(',') : '')),
    passes: Array.isArray(body.passes) ? body.passes : String(body.pass || '').split(',').filter(Boolean),
    region: String(body.region || ''),
    confirmed_at: new Date().toISOString(),
  };
  fs.appendFileSync(PASS_CONFIRMED_JSONL, JSON.stringify(record) + '\n');
  try {
    require('child_process').execFileSync(process.execPath, [path.join(__dirname, 'scripts/sync-pass-overrides.mjs')], {
      cwd: __dirname,
      stdio: 'ignore'
    });
  } catch (err) {
    console.warn('sync-pass-overrides', err.message);
  }
  res.json({ ok: true, record });
});

// Iceberg stats (local dev: empty; prod: Lambda serves from S3 iceberg-stats/latest.json)
app.get('/api/iceberg-stats', (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.json({
    source: 'Apache Iceberg via AWS Glue',
    table_counts: {},
    versioning: {},
    sample_resorts: [],
    message: 'Stats appear when deployed with IcebergStatsBucket and iceberg-stats/latest.json in S3 (from query_iceberg.py --json).',
  });
});

app.get('/api/playable/stats', async (req, res) => {
  try {
    const stats = await playableStats.getStats(String(req.query.period || 'all'));
    res.set('Cache-Control', 'no-store');
    res.json(stats);
  } catch (err) {
    console.error('GET playable/stats', err);
    res.status(500).json({ error: 'Playable stats unavailable' });
  }
});

app.get('/api/playable/verify', async (req, res) => {
  try {
    const result = await playableStats.getVerification(
      req.query.worldId || req.query.world_id,
      req.query.field
    );
    if (!result.ok) return res.status(400).json(result);
    res.set('Cache-Control', 'no-store');
    res.json(result);
  } catch (err) {
    console.error('GET playable/verify', err);
    res.status(500).json({ error: 'Playable verification unavailable' });
  }
});

app.post('/api/playable/start', rateLimitByIp('playableStart', 60), async (req, res) => {
  try {
    const result = await playableStats.recordStart(
      req.body?.worldId || req.body?.world_id,
      req.body?.surface,
      req.body?.sessionId || req.body?.session_id
    );
    if (!result.ok) return res.status(400).json(result);
    res.status(204).end();
  } catch (err) {
    console.error('POST playable/start', err);
    res.status(500).json({ error: 'Could not record playable start' });
  }
});

app.post('/api/playable/heartbeat', rateLimitByIp('playableHeartbeat', 240), async (req, res) => {
  try {
    const result = await playableStats.heartbeat(
      req.body?.worldId || req.body?.world_id,
      req.body?.sessionId || req.body?.session_id
    );
    if (!result.ok) return res.status(400).json(result);
    res.status(204).end();
  } catch (err) {
    console.error('POST playable/heartbeat', err);
    res.status(500).json({ error: 'Could not record playable activity' });
  }
});

app.post('/api/playable/verify', rateLimitByIp('playableVerify', 120), async (req, res) => {
  try {
    const result = await playableStats.recordVerification(
      req.body?.worldId || req.body?.world_id,
      req.body?.sessionId || req.body?.session_id,
      {
        field: req.body?.field,
        answer: req.body?.answer,
        liftName: req.body?.liftName || req.body?.lift_name,
        rideId: req.body?.rideId || req.body?.ride_id,
        winterSportsId: req.body?.winterSportsId || req.body?.winterSports_id,
      }
    );
    if (!result.ok) return res.status(400).json(result);
    if (result.duplicate) return res.json({ ok: true, duplicate: true });
    res.status(204).end();
  } catch (err) {
    console.error('POST playable/verify', err);
    res.status(500).json({ error: 'Could not record lift verification' });
  }
});

app.post('/api/playable/run', rateLimitByIp('playableRun', 30), async (req, res) => {
  try {
    const result = await playableStats.recordRun(
      req.body?.worldId || req.body?.world_id,
      req.body?.sessionId || req.body?.session_id,
      req.body?.metrics || {}
    );
    if (!result.ok) return res.status(400).json(result);
    if (req.body?.username && req.body?.metric) {
      const record = await playableStats.recordAchievement(
        req.body?.worldId || req.body?.world_id,
        req.body?.sessionId || req.body?.session_id,
        req.body.username,
        req.body.metric,
        req.body?.metrics || {}
      );
      if (record.conflict) return res.status(409).json(record);
      if (!record.ok) return res.status(400).json(record);
      return res.json(record);
    }
    res.status(204).end();
  } catch (err) {
    console.error('POST playable/run', err);
    res.status(500).json({ error: 'Could not record playable run' });
  }
});

app.post('/api/playable/record', rateLimitByIp('playableRecord', 30), async (req, res) => {
  try {
    const result = await playableStats.recordAchievement(
      req.body?.worldId || req.body?.world_id,
      req.body?.sessionId || req.body?.session_id,
      req.body?.username,
      req.body?.metric,
      req.body?.metrics || {}
    );
    if (result.conflict) return res.status(409).json(result);
    if (!result.ok) return res.status(400).json(result);
    res.json(result);
  } catch (err) {
    console.error('POST playable/record', err);
    res.status(500).json({ error: 'Could not record playable achievement' });
  }
});

// Drive-time isochrones proxy (Valhalla supports 1h, 2h, 4h; no API key)
const VALHALLA_ISOCHRONE_URL = 'https://valhalla1.openstreetmap.de/isochrone';
app.post('/api/isochrone', async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const response = await fetch(VALHALLA_ISOCHRONE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    const status = response.status;
    res.status(status).type('application/json').send(text);
  } catch (err) {
    console.error('POST /api/isochrone proxy error:', err.message);
    res.status(502).json({ error: 'Bad Gateway', message: 'Isochrone service unavailable' });
  }
});

app.get('/api/admin-boundary', async (req, res) => {
  try {
    const osmId = String(req.query.osm_id || '').trim();
    const state = String(req.query.state || '').trim();
    const country = String(req.query.country || '').trim();
    const pageType = String(req.query.pageType || '').trim();
    let url;
    if (/^[NWR]\d+$/i.test(osmId)) {
      url = `https://nominatim.openstreetmap.org/lookup?format=json&polygon_geojson=1&osm_ids=${encodeURIComponent(osmId)}`;
    } else {
      const params = new URLSearchParams({ format: 'json', polygon_geojson: '1', limit: '1' });
      if (pageType === 'country') params.set('country', country);
      else {
        if (state) params.set('state', state);
        if (country) params.set('country', country);
      }
      url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
    }
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'GlobalSkiAtlas/1.0 (wiki region map)' },
    });
    const rows = await response.json();
    const geom = rows?.[0]?.geojson;
    if (!geom || (geom.type !== 'Polygon' && geom.type !== 'MultiPolygon')) {
      return res.status(404).json({ error: 'Not Found' });
    }
    res.json({ type: 'Feature', properties: {}, geometry: geom });
  } catch (err) {
    console.error('GET /api/admin-boundary', err.message);
    res.status(502).json({ error: 'Bad Gateway', message: 'Admin boundary unavailable' });
  }
});

const { handleResortJobRequest } = require('./lambda/wiki-api/resort-jobs');
const { handleResortSearchRequest } = require('./lambda/wiki-api/resort-search');

async function handleResortJobs(req, res) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const result = await handleResortJobRequest({
    method: req.method,
    pathParts: ['wiki', 'resort-jobs'].concat(req.params.jobId ? [req.params.jobId] : []),
    token,
    body: req.body,
    validateToken: async (raw) => {
      if (!raw) return null;
      if (!isCognitoConfigured || !jwtValidator) return { sub: 'local' };
      return jwtValidator.validate('Bearer ' + raw);
    },
    fetchImpl: fetch,
    env: process.env,
    findExisting: async (winterSportsId) => {
      const pages = await wikiStore.listPages();
      const hit = pages.find((page) => String(page.winterSportsId || '') === String(winterSportsId));
      return hit ? { pageId: hit.pageId, title: hit.title || hit.englishName || '' } : null;
    },
  });
  res.status(result.status).json(result.body);
}

app.post('/api/wiki/resort-jobs', handleResortJobs);
app.get('/api/wiki/resort-jobs', handleResortJobs);
app.get('/api/wiki/resort-jobs/:jobId', handleResortJobs);

const { handleResortFactsRequest } = require('./lambda/wiki-api/resort-facts');

async function handleResortFacts(req, res) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const parts = req.path.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  try {
    const result = await handleResortFactsRequest({
      method: req.method,
      pathParts: parts,
      query: req.query,
      body: req.body,
      token,
      validateToken: async (raw) => {
        if (!raw) return null;
        if (!isCognitoConfigured || !jwtValidator) return { sub: 'local' };
        return jwtValidator.validate('Bearer ' + raw);
      },
    });
    if (!result) return res.status(404).json({ error: 'Not Found' });
    res.status(result.status).json(result.body);
  } catch (err) {
    console.error('resort facts', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

app.get('/api/resorts/facts', handleResortFacts);
app.get('/api/resorts/facts/stats', handleResortFacts);
app.get('/api/resorts/facts/filter-index', handleResortFacts);
app.post('/api/resorts/facts/:winterSportsId', handleResortFacts);

app.get('/api/wiki/resorts/facts', handleResortFacts);
app.get('/api/wiki/resorts/facts/stats', handleResortFacts);
app.get('/api/wiki/resorts/facts/filter-index', handleResortFacts);
app.post('/api/wiki/resorts/facts/:winterSportsId', handleResortFacts);

app.get('/api/wiki/resort-search', async (req, res) => {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const result = await handleResortSearchRequest({
    method: 'GET',
    pathParts: ['wiki', 'resort-search'],
    token,
    query: req.query.q,
    validateToken: async (raw) => {
      if (!raw) return null;
      if (!isCognitoConfigured || !jwtValidator) return { sub: 'local' };
      return jwtValidator.validate('Bearer ' + raw);
    },
    fetchImpl: fetch,
  });
  res.status(result.status).json(result.body);
});

// Mount /api/wiki so GET /api/wiki/index is always matched before :pageId
const apiWikiRouter = require('express').Router({ mergeParams: true });
apiWikiRouter.get('/index', handleWikiIndex);
apiWikiRouter.get('/:pageId/revisions', handleWikiRevisions);
apiWikiRouter.get('/:pageId/comments', handleWikiComments);
apiWikiRouter.get('/:pageId', optionalCognito, handleWikiGetPage);
app.use('/api/wiki', apiWikiRouter);

async function handleOsmFixReport(req, res) {
  const body = req.body || {};
  if (String(body.website || '').trim()) return res.status(201).json({ ok: true });
  const note = String(body.note || '').trim();
  if (note.length < 8 || note.length > 1500) {
    return res.status(400).json({ error: 'Bad Request', message: 'note required (8–1500 characters)' });
  }
  try {
    // TODO: publish to SNS to enqueue a game_scenes rebuild for body.path
    const report = await wikiStore.addOsmFixReport({
      note,
      resort: body.resort,
      path: body.path,
      course: body.course,
      osmUrl: body.osmUrl,
    });
    res.status(201).json({ ok: true, id: report.commentId });
  } catch (err) {
    console.error('POST wiki osm-fix-report', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

app.post('/wiki/osm-fix-report', rateLimitByIp('osmFix', RATE_LIMIT_MAX.osmFix), handleOsmFixReport);
app.post('/api/wiki/osm-fix-report', rateLimitByIp('osmFix', RATE_LIMIT_MAX.osmFix), handleOsmFixReport);

async function handleWikiPostComment(req, res) {
  const pageId = req.params.pageId;
  const { content, parentCommentId } = req.body || {};
  if (typeof content !== 'string' || !content.trim()) {
    return res.status(400).json({ error: 'Bad Request', message: 'content required' });
  }
  const userId = req.cognitoPrincipal ? req.cognitoPrincipal.sub : null;
  const displayName = userDisplayName(req.cognitoPrincipal);
  try {
    const comment = await wikiStore.addComment(pageId, userId, content.trim(), parentCommentId, displayName);
    res.status(201).json(comment);
  } catch (err) {
    console.error('POST wiki comments', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

app.post('/wiki/:pageId/comments', requireCognito, handleWikiPostComment);
app.post('/api/wiki/:pageId/comments', requireCognito, handleWikiPostComment);

app.post('/wiki', requireCognito, rateLimitByUser('save', RATE_LIMIT_MAX.save), handleWikiPostPage);
app.post('/api/wiki', requireCognito, rateLimitByUser('save', RATE_LIMIT_MAX.save), handleWikiPostPage);

app.post('/wiki/:pageId/revisions/:revisionId/accept', requireCognito, handleWikiAcceptRevision);
app.post('/api/wiki/:pageId/revisions/:revisionId/accept', requireCognito, handleWikiAcceptRevision);

app.post('/wiki/:pageId/revisions/:revisionId/reject', requireCognito, handleWikiRejectRevision);
app.post('/api/wiki/:pageId/revisions/:revisionId/reject', requireCognito, handleWikiRejectRevision);

async function handleWikiPatchPage(req, res) {
  const pageId = req.params.pageId;
  const body = req.body || {};
  const allowed = ['dataFlaggedWrong', 'fixedInOsm', 'fixedInOsmAt', 'visibleFactRanks', 'flaggedAt', 'flaggedBy'];
  const adminOnlyFields = ['hidden', 'hiddenAt', 'hiddenBy', 'resortSizeCategory', 'finished', 'finishedAt', 'finishedBy'];
  const updates = {};
  for (const k of allowed) {
    if (body[k] !== undefined) updates[k] = body[k];
  }
  for (const k of adminOnlyFields) {
    if (body[k] !== undefined && isAdmin(req.cognitoPrincipal)) updates[k] = body[k];
  }
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Bad Request', message: 'No allowed fields to update' });
  }
  if (updates.fixedInOsm === true && !updates.fixedInOsmAt) {
    updates.fixedInOsmAt = new Date().toISOString();
  }
  if (updates.dataFlaggedWrong === true && !updates.flaggedAt) {
    updates.flaggedAt = new Date().toISOString();
    if (req.cognitoPrincipal) updates.flaggedBy = req.cognitoPrincipal.sub;
  }
  if (updates.hidden === true) {
    updates.hiddenAt = updates.hiddenAt || new Date().toISOString();
    if (req.cognitoPrincipal) updates.hiddenBy = req.cognitoPrincipal.sub;
  }
  if (updates.hidden === false) {
    updates.hiddenAt = null;
    updates.hiddenBy = null;
  }
  if (updates.finished === true) {
    updates.finishedAt = updates.finishedAt || new Date().toISOString();
    if (req.cognitoPrincipal) updates.finishedBy = req.cognitoPrincipal.sub;
  }
  if (updates.finished === false) {
    updates.finishedAt = null;
    updates.finishedBy = null;
  }
  try {
    await wikiStore.updatePageFields(pageId, updates);
    const page = await wikiStore.getPage(pageId);
    res.json(page || { pageId, ...updates });
  } catch (err) {
    console.error('PATCH wiki page', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

app.patch('/wiki/:pageId', requireCognito, rateLimitByUser('flag', RATE_LIMIT_MAX.flag, { onlyWhen: (req) => req.body && req.body.dataFlaggedWrong === true }), handleWikiPatchPage);
app.patch('/api/wiki/:pageId', requireCognito, rateLimitByUser('flag', RATE_LIMIT_MAX.flag, { onlyWhen: (req) => req.body && req.body.dataFlaggedWrong === true }), handleWikiPatchPage);

async function handleWikiRefreshFromParquet(req, res) {
  const pageId = req.params.pageId;
  try {
    const page = await wikiStore.getPage(pageId);
    if (!page) return res.status(404).json({ error: 'Not Found', message: 'Page not found' });
    if (page.pageType === 'country' || page.pageType === 'state') {
      return res.status(400).json({ error: 'Bad Request', message: 'Refresh applies only to resort pages' });
    }
    res.status(501).json({ error: 'Not Implemented', message: 'Single-resort refresh from parquet not implemented on this server. Re-run wiki ingest to refresh all data.' });
  } catch (err) {
    console.error('POST wiki refresh-from-parquet', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

app.post('/wiki/:pageId/refresh-from-parquet', requireCognito, rateLimitByUser('refresh', RATE_LIMIT_MAX.refresh), handleWikiRefreshFromParquet);
app.post('/api/wiki/:pageId/refresh-from-parquet', requireCognito, rateLimitByUser('refresh', RATE_LIMIT_MAX.refresh), handleWikiRefreshFromParquet);

async function handleWikiLockPage(req, res) {
  const pageId = req.params.pageId;
  const now = new Date().toISOString();
  const userId = req.cognitoPrincipal ? req.cognitoPrincipal.sub : null;
  try {
    await wikiStore.updatePageFields(pageId, { locked: true, lockedAt: now, lockedBy: userId });
    const page = await wikiStore.getPage(pageId);
    res.json(page || { pageId, locked: true });
  } catch (err) {
    console.error('POST wiki lock', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}
async function handleWikiUnlockPage(req, res) {
  const pageId = req.params.pageId;
  try {
    await wikiStore.updatePageFields(pageId, { locked: false });
    const page = await wikiStore.getPage(pageId);
    res.json(page || { pageId, locked: false });
  } catch (err) {
    console.error('DELETE wiki lock', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

app.post('/wiki/:pageId/lock', requireAdmin, handleWikiLockPage);
app.post('/api/wiki/:pageId/lock', requireAdmin, handleWikiLockPage);
app.delete('/wiki/:pageId/lock', requireAdmin, handleWikiUnlockPage);
app.delete('/api/wiki/:pageId/lock', requireAdmin, handleWikiUnlockPage);

app.get('/wiki/index', handleWikiIndex);
app.get('/wiki/:pageId/revisions', handleWikiRevisions);
app.get('/wiki/:pageId/comments', handleWikiComments);

// --- Wiki UI static files (before catch-all GET /wiki*) ---------------------
// Serves /wiki/resort.html, /wiki/browse.html, /wiki/js/*, /wiki/css/*
app.use('/wiki', express.static(path.join(__dirname, 'wiki')));

// Redirect /wiki and /wiki/ to the wiki main page
app.get('/wiki', (req, res) => res.redirect(302, '/wiki/main.html'));
// Common typo: browser.html → browse.html
app.get('/wiki/browser.html', (req, res) => res.redirect(302, '/wiki/browse.html'));

// Catch-all: GET /wiki/:pageId → return page JSON from DynamoDB/memory
app.get('/wiki*', optionalCognito, async (req, res) => {
  const wikiPath = req.path.slice(5) || '';
  const key = wikiPath.replace(/^\/+/, '');
  if (!key) return res.redirect(302, '/wiki/main.html');
  try {
    const entry = await wikiStore.getPage(key);
    if (entry && entry.hidden && !isAdmin(req.cognitoPrincipal)) {
      return res.status(404).json(null);
    }
    res.json(entry || null);
  } catch (err) {
    console.error('GET /wiki', err);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

// --- game_scenes proxy (Montage Mountain DEM + ski game assets) --------------
const https = require('https');
const GAME_SCENES_UPSTREAM = 'globalskiatlas-backend-k8s-output.s3.us-east-1.amazonaws.com';

function proxyS3Prefix(prefix, req, res) {
  const opts = {
    hostname: GAME_SCENES_UPSTREAM,
    path: req.path,
    method: req.method === 'HEAD' ? 'HEAD' : 'GET',
    headers: { 'Accept-Encoding': 'identity' },
  };
  if (req.headers.range) opts.headers.Range = req.headers.range;
  const upstream = https.request(opts, (up) => {
    res.status(up.statusCode || 502);
    const pass = [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
      'cache-control',
    ];
    for (const h of pass) {
      if (up.headers[h]) res.setHeader(h, up.headers[h]);
    }
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'HEAD') res.end();
    else up.pipe(res);
  });
  upstream.on('error', (err) => {
    console.warn(`${prefix} proxy`, req.path, err.message);
    res.status(502).json({ error: `${prefix} proxy failed`, message: err.message });
  });
  upstream.end();
}

app.get(/^\/game_scenes\/.*/, (req, res) => {
  proxyS3Prefix('game_scenes', req, res);
});

app.head(/^\/game_scenes\/.*/, (req, res) => {
  proxyS3Prefix('game_scenes', req, res);
});

app.get(/^\/clay_scenes\/.*/, (req, res) => {
  /* Always use remote catalog so a tiny local stub cannot hide S3 resorts (e.g. Killington). */
  if (req.path === '/clay_scenes/catalog.json') {
    return proxyS3Prefix('clay_scenes', req, res);
  }
  const localPath = path.join(__dirname, req.path.replace(/^\//, ''));
  if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    return res.sendFile(localPath);
  }
  proxyS3Prefix('clay_scenes', req, res);
});

app.head(/^\/clay_scenes\/.*/, (req, res) => {
  if (req.path === '/clay_scenes/catalog.json') {
    return proxyS3Prefix('clay_scenes', req, res);
  }
  const localPath = path.join(__dirname, req.path.replace(/^\//, ''));
  if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    return res.sendFile(localPath);
  }
  proxyS3Prefix('clay_scenes', req, res);
});

app.get(/^\/pmtiles\/.*/, (req, res) => {
  proxyS3Prefix('pmtiles', req, res);
});
app.head(/^\/pmtiles\/.*/, (req, res) => {
  proxyS3Prefix('pmtiles', req, res);
});
app.get(/^\/game_play\/.*/, (req, res) => {
  proxyS3Prefix('game_play', req, res);
});
app.head(/^\/game_play\/.*/, (req, res) => {
  proxyS3Prefix('game_play', req, res);
});

/* Legacy alias while old links/caches clear. */
app.get(/^\/homepage_scene\/.*/, (req, res) => {
  const rewritten = req.path.replace(/^\/homepage_scene/, '/clay_scenes');
  const localPath = path.join(__dirname, rewritten.replace(/^\//, ''));
  if (fs.existsSync(localPath) && fs.statSync(localPath).isFile()) {
    return res.sendFile(localPath);
  }
  proxyS3Prefix('clay_scenes', req, res);
});

// Pipeline sweep writes this on the homeserver. Do not read Docker logs.
// The public site serves the copy in s3://globalskiatlas.com/resort-jobs/status.json.
const RESORT_JOBS_STATUS =
  process.env.RESORT_JOBS_STATUS || '/home/lola/globalskiatlas/output/resort-jobs/status.json';
const RESORT_JOBS_STATUS_URL =
  process.env.RESORT_JOBS_STATUS_URL || 'https://globalskiatlas.com/resort-jobs/status.json';

function sendResortStatus(res, statusCode, body, contentType) {
  if (res.headersSent) return;
  res.status(statusCode);
  res.set('Cache-Control', 'no-store');
  if (contentType) res.set('Content-Type', contentType);
  res.send(body);
}

function proxyPublishedStatus(res, url, publicPath) {
  const req = https.get(url, { headers: { 'Accept-Encoding': 'identity' } }, (up) => {
    const chunks = [];
    up.on('data', (chunk) => chunks.push(chunk));
    up.on('end', () => {
      const body = Buffer.concat(chunks);
      const code = up.statusCode || 502;
      if (code >= 400) {
        sendResortStatus(res, code, JSON.stringify({
          error: code === 404 ? 'Not Found' : 'Failed to read status',
          path: publicPath,
        }), 'application/json; charset=utf-8');
        return;
      }
      sendResortStatus(res, 200, body, up.headers['content-type'] || 'application/json');
    });
  });
  req.setTimeout(8000, () => req.destroy(new Error('status fetch timed out')));
  req.on('error', (err) => {
    sendResortStatus(res, 502, JSON.stringify({
      error: err.message,
      path: publicPath,
    }), 'application/json; charset=utf-8');
  });
}

app.get('/resort-jobs/status.json', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!fs.existsSync(RESORT_JOBS_STATUS)) {
    proxyPublishedStatus(res, RESORT_JOBS_STATUS_URL, '/resort-jobs/status.json');
    return;
  }
  res.sendFile(RESORT_JOBS_STATUS, (err) => {
    if (!err || res.headersSent) return;
    proxyPublishedStatus(res, RESORT_JOBS_STATUS_URL, '/resort-jobs/status.json');
  });
});

// Homeserver AI copy queue. Separate from OSM resort-jobs.
const AI_COPY_STATUS =
  process.env.AI_COPY_STATUS || '/home/lola/ski/output/resort_copy_status.json';
const AI_COPY_STATUS_URL =
  process.env.AI_COPY_STATUS_URL || 'https://globalskiatlas.com/ai-copy/status.json';

app.get('/ai-copy/status.json', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!fs.existsSync(AI_COPY_STATUS)) {
    proxyPublishedStatus(res, AI_COPY_STATUS_URL, '/ai-copy/status.json');
    return;
  }
  res.sendFile(AI_COPY_STATUS, (err) => {
    if (!err || res.headersSent) return;
    proxyPublishedStatus(res, AI_COPY_STATUS_URL, '/ai-copy/status.json');
  });
});

// --- Root static files (existing GlobalSkiAtlas_2 HTML/CSS/JS) --------------
express.static.mime.define({
  'model/gltf-binary': ['glb'],
  'image/svg+xml': ['svg'],
});
app.use(express.static(__dirname, {
  index: 'index.html',
  dotfiles: 'ignore',
  // Don't serve node_modules or lib as static files
}));

// 404 fallback
app.use((req, res) => {
  console.warn('404', req.method, req.url);
  res.status(404).json({ error: 'Not Found', path: req.path });
});

// --- Start -------------------------------------------------------------------
const server = createServer(app);
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('Port %s is in use. Set PORT to another number (e.g. PORT=3001 npm run start:server).', PORT);
  } else {
    console.error(err);
  }
  process.exit(1);
});
server.listen(PORT, async () => {
  console.log('Global Ski Atlas server on http://localhost:' + PORT);
  if (wikiStore.useDynamo) {
    console.log('Wiki store: DynamoDB (prefix=%s)', process.env.DYNAMODB_TABLE_PREFIX);
    try {
      const pages = await wikiStore.listPages();
      console.log('Wiki pages in DynamoDB: %d', pages.length);
      if (pages.length === 0) {
        console.log('  → Run: npm run wiki:ingest (then restart) to populate resort pages.');
      } else {
        const firstResort = pages.find((p) => p.pageType === 'resort');
        const pid = firstResort && (firstResort.pageId || firstResort.PageId);
        if (pid) {
          const got = await wikiStore.getPage(pid);
          console.log('  getPage("%s"): %s', pid, got ? 'found' : 'NULL (bug: list has it, get does not)');
        }
      }
    } catch (e) {
      console.error('Wiki DynamoDB check failed:', e.message);
    }
  } else {
    console.log('Wiki store: in-memory (set DYNAMODB_TABLE_PREFIX in .env to use DynamoDB)');
  }
  if (isCognitoConfigured) {
    console.log('Cognito configured: region=%s, userPoolId=%s', cognito.region, cognito.userPoolId);
  } else {
    console.log('Cognito not configured; auth disabled.');
  }
});
