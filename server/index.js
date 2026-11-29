/*
 * index.js — Office Buddy Server (Phase 2).
 * Express + OIDC (Authentik) + Pairing + Whitelist-Sync (SQLite).
 *
 * Routen:
 *   GET  /health
 *   GET  /auth/login | /auth/callback | /auth/logout        (OIDC via Authentik)
 *   GET  /extension/verbinden?t=<token>                     (Pairing-Seite)
 *   POST /api/pairing/claim        { token }                (Session nötig, claimt Token)
 *   GET  /api/pairing/poll?token=                           (liefert Device-Token einmalig)
 *   POST /api/sync                 (Bearer Device-Token, Whitelist serverseitig)
 *   GET  /api/sync?since=<ts>      (Bearer Device-Token, Delta via updatedAt)
 *   GET  /api/devices              (Session, Geräte widerrufen: POST /api/devices/revoke {jti})
 */
'use strict';

const path = require('path');
const express = require('express');
const cookieSession = require('cookie-session');
const { Issuer } = require('openid-client');

const { openDb } = require('./db');
const whitelist = require('./lib/whitelist');
const pairing = require('./lib/pairing');
const deviceToken = require('./lib/deviceToken');

const PORT = Number(process.env.APP_PORT || 3000);
const BASE_URL = process.env.APP_BASE_URL || 'http://localhost:3000';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-secret';
const DEVICE_SECRET = process.env.DEVICE_TOKEN_SECRET || 'dev-only-device-secret';
const TOKEN_TTL_SECONDS = Number(process.env.DEVICE_TOKEN_TTL_DAYS || 30) * 24 * 60 * 60;

const db = openDb(process.env.SQLITE_PATH || path.join(__dirname, 'office-buddy.db'));
const app = express();
app.use(express.json({ limit: '64kb' }));
app.use(cookieSession({ name: 'ob_session', keys: [SESSION_SECRET], maxAge: 7 * 24 * 60 * 60 * 1000 }));
app.use(express.static(path.join(__dirname, 'web')));

let oidcClient = null;
async function getOidcClient() {
  if (oidcClient) return oidcClient;
  const issuer = await Issuer.discover(process.env.OIDC_ISSUER);
  oidcClient = new issuer.Client({
    client_id: process.env.OIDC_CLIENT_ID,
    client_secret: process.env.OIDC_CLIENT_SECRET,
    redirect_uris: [BASE_URL + '/auth/callback'],
    response_types: ['code'],
  });
  return oidcClient;
}

/* ---------- Health ---------- */
app.get('/health', (req, res) => res.json({ ok: true, phase: 2 }));

/* ---------- OIDC Auth ---------- */
app.get('/auth/login', async (req, res, next) => {
  try {
    const client = await getOidcClient();
    const state = require('crypto').randomBytes(16).toString('hex');
    const nonce = require('crypto').randomBytes(16).toString('hex');
    req.session.oidcState = state;
    req.session.oidcNonce = nonce;
    req.session.next = req.query.next || '/';
    res.redirect(client.authorizationUrl({ scope: 'openid profile email', state, nonce }));
  } catch (e) { next(e); }
});

app.get('/auth/callback', async (req, res, next) => {
  try {
    const client = await getOidcClient();
    const params = client.callbackParams(req);
    const tokens = await client.callback(BASE_URL + '/auth/callback', params, {
      state: req.session.oidcState,
      nonce: req.session.oidcNonce,
    });
    const userinfo = await client.userinfo(tokens);
    const now = Date.now();
    const existing = db.prepare('SELECT id FROM users WHERE authentik_sub = ?').get(userinfo.sub);
    let userId;
    if (existing) {
      userId = existing.id;
      db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(userinfo.name || userinfo.preferred_username || null, userId);
    } else {
      userId = db.prepare('INSERT INTO users (authentik_sub, display_name, created_at) VALUES (?, ?, ?)')
        .run(userinfo.sub, userinfo.name || userinfo.preferred_username || null, now).lastInsertRowid;
    }
    req.session.userId = userId;
    res.redirect(req.session.next || '/');
  } catch (e) { next(e); }
});

app.get('/auth/logout', (req, res) => {
  req.session = null;
  res.redirect('/');
});

function requireSession(req, res, next) {
  if (!req.session || !req.session.userId) return res.status(401).json({ ok: false, error: 'login required' });
  next();
}

/* ---------- Pairing ---------- */
app.get('/extension/verbinden', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.redirect('/auth/login?next=' + encodeURIComponent('/extension/verbinden?t=' + (req.query.t || '')));
  }
  res.sendFile(path.join(__dirname, 'web', 'verbinden.html'));
});

app.post('/api/pairing/claim', requireSession, (req, res) => {
  const record = db.prepare('SELECT * FROM pairing_tokens WHERE token = ?').get(String(req.body.token || ''));
  if (!pairing.isClaimable(record, Date.now())) {
    return res.status(410).json({ ok: false, error: 'token invalid, expired or already claimed' });
  }
  db.prepare('UPDATE pairing_tokens SET user_id = ?, claimed_at = ? WHERE token = ?')
    .run(req.session.userId, Date.now(), record.token);
  res.json({ ok: true });
});

app.get('/api/pairing/poll', (req, res) => {
  const record = db.prepare('SELECT * FROM pairing_tokens WHERE token = ?').get(String(req.query.token || ''));
  if (!pairing.isDeliverable(record, Date.now())) {
    if (record && record.deliveredAt !== null) return res.status(410).json({ ok: false, error: 'already delivered' });
    return res.status(202).json({ ok: false, pending: true });
  }
  const issued = deviceToken.issueToken(record.user_id, DEVICE_SECRET, Date.now(), TOKEN_TTL_SECONDS);
  db.prepare('INSERT INTO device_tokens (jti, user_id, issued_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(issued.jti, record.user_id, Date.now(), issued.exp * 1000);
  db.prepare('UPDATE pairing_tokens SET delivered_at = ? WHERE token = ?').run(Date.now(), record.token);
  res.json({ ok: true, deviceToken: issued.token });
});

// Extension meldet den Token (z. B. aus onInstalled) — hier nur Store + Poll-Flow.
app.post('/api/pairing/register', (req, res) => {
  const p = pairing.createPairingToken(Date.now());
  db.prepare('INSERT INTO pairing_tokens (token, expires_at) VALUES (?, ?)').run(p.token, p.expiresAt);
  res.json({ ok: true, token: p.token, expiresAt: p.expiresAt });
});

/* ---------- Sync (Bearer Device-Token) ---------- */
function requireDeviceToken(req, res, next) {
  const header = req.headers.authorization || '';
  const m = header.match(/^Bearer (.+)$/);
  if (!m) return res.status(401).json({ ok: false, error: 'bearer token required' });
  const revoked = db.prepare('SELECT jti FROM device_tokens WHERE revoked = 1').all().map((r) => r.jti);
  const v = deviceToken.verifyToken(m[1], DEVICE_SECRET, Date.now(), revoked);
  if (!v.ok) return res.status(401).json({ ok: false, error: v.error });
  const row = db.prepare('SELECT revoked FROM device_tokens WHERE jti = ?').get(v.jti);
  if (!row || row.revoked) return res.status(401).json({ ok: false, error: 'token revoked' });
  req.device = v;
  next();
}

app.post('/api/sync', requireDeviceToken, (req, res) => {
  const v = whitelist.validateSyncPayload(req.body);
  if (!v.ok) return res.status(422).json({ ok: false, error: 'non-whitelisted keys rejected', rejected: v.rejected });
  const now = Date.now();
  db.prepare('INSERT INTO sync_state (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .run(Number(req.device.userId), JSON.stringify(v.filtered), now);
  res.json({ ok: true, updatedAt: now });
});

app.get('/api/sync', requireDeviceToken, (req, res) => {
  const since = Number(req.query.since || 0);
  const row = db.prepare('SELECT data, updated_at FROM sync_state WHERE user_id = ?').get(Number(req.device.userId));
  if (!row || row.updated_at <= since) return res.json({ ok: true, changed: false });
  res.json({ ok: true, changed: true, updatedAt: row.updated_at, data: JSON.parse(row.data) });
});

/* ---------- Geräte verwalten (Session) ---------- */
app.get('/api/devices', requireSession, (req, res) => {
  const rows = db.prepare('SELECT jti, issued_at, expires_at, revoked FROM device_tokens WHERE user_id = ?').all(req.session.userId);
  res.json({ ok: true, devices: rows });
});
app.post('/api/devices/revoke', requireSession, (req, res) => {
  db.prepare('UPDATE device_tokens SET revoked = 1 WHERE jti = ? AND user_id = ?')
    .run(String(req.body.jti || ''), req.session.userId);
  res.json({ ok: true });
});

/* ---------- Start ---------- */
if (require.main === module) {
  app.listen(PORT, () => console.log('office-buddy server on :' + PORT));
}

module.exports = { app };
