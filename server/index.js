/*
 * index.js — Office Buddy Server (Phase 2).
 * Express + Postgres. Auth: dual — OIDC via Authentik UND/OR interne Benutzerverwaltung
 * (Argon2id), umschaltbar via AUTH_MODE=oidc|local|both (Default: both).
 *
 * Routen:
 *   GET  /health
 *   OIDC:    GET /auth/oidc/login | /auth/oidc/callback | /auth/logout
 *   Lokal:   POST /api/auth/register | /api/auth/login     { username, password }
 *   GET  /extension/verbinden?t=<token>                     (Pairing-Seite)
 *   POST /api/pairing/claim        { token }                (Session nötig)
 *   POST /api/pairing/register                             (legt one-time Token an)
 *   GET  /api/pairing/poll?token=                           (liefert Device-Token einmalig)
 *   POST /api/sync                 (Bearer Device-Token, serverseitige Whitelist)
 *   GET  /api/sync?since=<ts>      (Bearer Device-Token, Delta via updated_at)
 *   GET  /api/devices | POST /api/devices/revoke {jti}     (Session)
 *   GET  /api/auth/meta                                     (public: localEnabled, registrationOpen)
 *   Admin (Session + is_admin, ADMIN_USERNAMES aus ENV):
 *   GET  /admin                                            (Admin-Panel-Seite)
 *   GET  /api/admin/overview | GET/POST /api/admin/settings { registrationOpen }
 *   GET  /api/admin/users | POST /api/admin/users/:id/toggle-admin { isAdmin } | DELETE /api/admin/users/:id
 *   GET/POST /api/admin/invitations | POST /api/admin/invitations/:id/revoke
 *   Register: POST /api/auth/register { username, password, invite? } — bei
 *   registration_open=false ist ein gueltiger Einladungscode Pflicht (invite only).
 *   Social (Session; Besuche/Board nur zwischen accepted friends):
 *   GET  /api/social/friends | GET /api/social/requests | POST /api/social/requests { username }
 *   POST /api/social/requests/:id/accept | /decline | DELETE /api/social/friends/:userId
 *   GET  /api/social/leaderboard?scope=global|friends | POST /api/social/visit/:userId | GET /api/social/visits
 *   Pinnwand (Companion-Seite, asynchron): GET /api/social/board?owner=me|<id> | POST /api/social/board { ownerId?, body }
 *   DELETE /api/social/board/:id (Autor oder Owner)
 *   E2E-Chat (online-only; Server relayed nur Ciphertext, speichert nichts):
 *   PUT /api/chat/keys { publicKey } | GET /api/chat/keys?user=<id> (friends only)
 *   GET  /api/chat/stream (SSE: presence + relay) | GET /api/chat/online | POST /api/chat/send { to, env } (409 wenn offline)
 *   Veröffentlicht werden nur whitelisted Companion-Felder (name/speciesId/color/level/xp/stats/mood).
 */
'use strict';

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieSession = require('cookie-session');

const { openDb } = require('./db');
const whitelist = require('./lib/whitelist');
const pairing = require('./lib/pairing');
const deviceToken = require('./lib/deviceToken');
const password = require('./lib/password');
const species = require('./lib/species');
const invitations = require('./lib/invitations');
const settingsLib = require('./lib/settings');
const social = require('./lib/social');
const chat = require('./lib/chat');

const PORT = Number(process.env.APP_PORT || 3000);
const BASE_URL = process.env.APP_BASE_URL || 'http://localhost:3000';
const SESSION_SECRET = process.env.SESSION_SECRET || 'dev-only-secret';
const DEVICE_SECRET = process.env.DEVICE_TOKEN_SECRET || 'dev-only-device-secret';
const TOKEN_TTL_SECONDS = Number(process.env.DEVICE_TOKEN_TTL_DAYS || 30) * 24 * 60 * 60;
const AUTH_MODE = (process.env.AUTH_MODE || 'both').toLowerCase(); // oidc | local | both
const OIDC_ENABLED = AUTH_MODE === 'oidc' || AUTH_MODE === 'both';
const LOCAL_ENABLED = AUTH_MODE === 'local' || AUTH_MODE === 'both';
// Admins werden ueber ENV bestimmt (local_username oder display_name, case-insensitive).
// Ist die Liste leer, bleibt das is_admin-Flag unangetastet (Admin kann andere per API setzen).
const ADMIN_USERNAMES = (process.env.ADMIN_USERNAMES || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

function computeIsAdmin(username, displayName) {
  if (ADMIN_USERNAMES.length === 0) return null; // ENV leer -> DB-Flag nicht ueberschreiben
  const names = [username, displayName].map((x) => String(x || '').trim().toLowerCase());
  return names.some((n) => n && ADMIN_USERNAMES.indexOf(n) !== -1) ? 1 : 0;
}

let db;
let oidcClient = null;

async function getOidcClient() {
  if (oidcClient) return oidcClient;
  const { Issuer } = require('openid-client');
  const issuer = await Issuer.discover(process.env.OIDC_ISSUER);
  oidcClient = new issuer.Client({
    client_id: process.env.OIDC_CLIENT_ID,
    client_secret: process.env.OIDC_CLIENT_SECRET,
    redirect_uris: [BASE_URL + '/auth/oidc/callback'],
    response_types: ['code'],
    // Authentik signiert ohne zugewiesenes Signing Key mit HS256 (Client-Secret),
    // mit Zertifikat RS256. Default RS256; bei HS256 in .env setzen: OIDC_ID_TOKEN_ALG=HS256
    id_token_signed_response_alg: process.env.OIDC_ID_TOKEN_ALG || 'RS256',
  });
  return oidcClient;
}

const app = express();
// CORS: Extension-Seiten (chrome-extension:// / moz-extension://) duerfen ohne host_permissions
// nur mit ACAO antwortende Server callen — Device-Token schuetzt die Sync-API trotzdem.
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use(cookieSession({ name: 'ob_session', keys: [SESSION_SECRET], maxAge: 7 * 24 * 60 * 60 * 1000 }));
app.use(express.static(path.join(__dirname, 'web')));
// Extension-Downloads (werden von scripts/pack-extensions.sh nach web/download/ gebaut)
app.use('/download', express.static(path.join(__dirname, 'web', 'download'), {
  setHeaders: (res) => res.setHeader('Content-Disposition', 'attachment'),
}));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function rowToRecord(row) {
  if (!row) return row;
  return {
    token: row.token,
    userId: row.user_id,
    expiresAt: Number(row.expires_at),
    claimedAt: row.claimed_at === null ? null : Number(row.claimed_at),
    deliveredAt: row.delivered_at === null ? null : Number(row.delivered_at),
  };
}

/* ---------- Health ---------- */
app.get('/health', (req, res) => res.json({ ok: true, phase: 2, authMode: AUTH_MODE, oidcEnabled: OIDC_ENABLED, localEnabled: LOCAL_ENABLED }));

/* ---------- OIDC (Authentik) ---------- */
if (OIDC_ENABLED) {
  app.get('/auth/oidc/login', async (req, res, next) => {
    try {
      const client = await getOidcClient();
      const state = crypto.randomBytes(16).toString('hex');
      const nonce = crypto.randomBytes(16).toString('hex');
      req.session.oidcState = state;
      req.session.oidcNonce = nonce;
      req.session.next = req.query.next || '/';
      res.redirect(client.authorizationUrl({ scope: 'openid profile email', state, nonce }));
    } catch (e) { next(e); }
  });

  app.get('/auth/oidc/callback', async (req, res, next) => {
    try {
      const client = await getOidcClient();
      const params = client.callbackParams(req);
      const tokens = await client.callback(BASE_URL + '/auth/oidc/callback', params, {
        state: req.session.oidcState,
        nonce: req.session.oidcNonce,
      });
      const userinfo = await client.userinfo(tokens);
      const now = Date.now();
      const existing = await db.query('SELECT id FROM users WHERE authentik_sub = $1', [userinfo.sub]);
      let userId;
      const dn = userinfo.name || userinfo.preferred_username || null;
      const adminFlag = computeIsAdmin(null, dn);
      if (existing.rows.length > 0) {
        userId = existing.rows[0].id;
        let q = 'UPDATE users SET display_name = $1 WHERE id = $2';
        const params = [dn, userId];
        if (adminFlag !== null) { q = 'UPDATE users SET display_name = $1, is_admin = $3 WHERE id = $2'; params.push(adminFlag); }
        await db.query(q, params);
      } else {
        const cols = adminFlag === null
          ? 'INSERT INTO users (authentik_sub, display_name, created_at) VALUES ($1, $2, $3) RETURNING id'
          : 'INSERT INTO users (authentik_sub, display_name, created_at, is_admin) VALUES ($1, $2, $3, $4) RETURNING id';
        const params = adminFlag === null ? [userinfo.sub, dn, now] : [userinfo.sub, dn, now, adminFlag];
        const ins = await db.query(cols, params);
        userId = ins.rows[0].id;
      }
      req.session.userId = userId;
      res.redirect(req.session.next || '/');
    } catch (e) { next(e); }
  });
}

/* ---------- Settings (Key/Value in DB, Seed via ENV) ---------- */

async function getSetting(key) {
  const row = await db.query('SELECT value FROM settings WHERE key = $1', [key]);
  return row.rows.length > 0 ? row.rows[0].value : null;
}

async function isRegistrationOpen() {
  const v = await getSetting('registration_open');
  return settingsLib.isRegistrationOpen(v);
}

async function seedSettings() {
  for (const key of Object.keys(settingsLib.DEFAULTS)) {
    const seed = key === 'registration_open' ? (settingsLib.envSeed() || settingsLib.DEFAULTS[key]) : settingsLib.DEFAULTS[key];
    await db.query(
      'INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING',
      [key, seed, Date.now()]
    );
  }
}

// Public: Login-Seite braucht das, um das Einladungsfeld nur bei "invite only" zu zeigen.
app.get('/api/auth/meta', wrap(async (req, res) => {
  res.json({ ok: true, localEnabled: LOCAL_ENABLED, oidcEnabled: OIDC_ENABLED, registrationOpen: await isRegistrationOpen() });
}));

/* ---------- Lokale Benutzerverwaltung (Argon2id) ---------- */
if (LOCAL_ENABLED) {
  app.post('/api/auth/register', wrap(async (req, res) => {
    const username = String(req.body.username || '').trim();
    const pw = String(req.body.password || '');
    const inviteNormalized = invitations.normalizeCode(req.body.invite || '');
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ ok: false, error: 'invalid username' });
    const open = await isRegistrationOpen();
    if (!open && !inviteNormalized) {
      return res.status(403).json({ ok: false, error: 'registration disabled — invitation required' });
    }
    let inviteRow = null;
    if (inviteNormalized) {
      if (!invitations.CODE_RE.test(inviteNormalized)) return res.status(400).json({ ok: false, error: 'invalid invitation code format' });
      const r = await db.query(
        'SELECT id, expires_at, max_uses, used_count, revoked FROM invitations WHERE code_hash = $1',
        [invitations.hashCode(inviteNormalized)]
      );
      inviteRow = r.rows[0] || null;
      if (!invitations.isUsable(inviteRow, Date.now())) {
        return res.status(403).json({ ok: false, error: 'invalid, expired or exhausted invitation' });
      }
    }
    try {
      const hash = await password.hashPassword(pw);
      const now = Date.now();
      const adminFlag = computeIsAdmin(username, username);
      const cols = adminFlag === null
        ? 'INSERT INTO users (local_username, password_hash, display_name, created_at) VALUES ($1, $2, $3, $4) RETURNING id'
        : 'INSERT INTO users (local_username, password_hash, display_name, created_at, is_admin) VALUES ($1, $2, $3, $4, $5) RETURNING id';
      const params = adminFlag === null ? [username, hash, username, now] : [username, hash, username, now, adminFlag];
      const ins = await db.query(cols, params);
      const userId = ins.rows[0].id;
      if (inviteRow) {
        // Race-sicher verbrauchen: nur wenn noch verfuegbar
        const upd = await db.query(
          'UPDATE invitations SET used_count = used_count + 1 WHERE id = $1 AND revoked = 0 AND used_count < max_uses AND (expires_at IS NULL OR expires_at >= $2)',
          [inviteRow.id, now]
        );
        if (upd.rowCount === 0) {
          await db.query('DELETE FROM users WHERE id = $1', [userId]);
          return res.status(403).json({ ok: false, error: 'invitation no longer usable' });
        }
      }
      req.session.userId = userId;
      res.json({ ok: true, registrationOpen: open });
    } catch (e) {
      if (e.message && e.message.indexOf('8 characters') !== -1) return res.status(400).json({ ok: false, error: e.message });
      if (e.code === '23505') return res.status(409).json({ ok: false, error: 'username taken' });
      throw e;
    }
  }));

  app.post('/api/auth/login', wrap(async (req, res) => {
    const username = String(req.body.username || '').trim();
    const pw = String(req.body.password || '');
    const row = await db.query('SELECT id, password_hash, display_name, is_admin FROM users WHERE local_username = $1', [username]);
    if (row.rows.length === 0) return res.status(401).json({ ok: false, error: 'invalid credentials' });
    const ok = await password.verifyPassword(row.rows[0].password_hash, pw);
    if (!ok) return res.status(401).json({ ok: false, error: 'invalid credentials' });
    const adminFlag = computeIsAdmin(username, row.rows[0].display_name);
    if (adminFlag !== null && Number(row.rows[0].is_admin) !== adminFlag) {
      await db.query('UPDATE users SET is_admin = $1 WHERE id = $2', [adminFlag, row.rows[0].id]);
    }
    req.session.userId = row.rows[0].id;
    res.json({ ok: true });
  }));
}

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
    const next = '/extension/verbinden?t=' + encodeURIComponent(String(req.query.t || ''));
    if (OIDC_ENABLED) return res.redirect('/auth/oidc/login?next=' + encodeURIComponent(next));
    return res.redirect('/?login=1&next=' + encodeURIComponent(next));
  }
  res.sendFile(path.join(__dirname, 'web', 'verbinden.html'));
});

app.post('/api/pairing/register', (req, res) => {
  const p = pairing.createPairingToken(Date.now());
  db.query('INSERT INTO pairing_tokens (token, expires_at) VALUES ($1, $2)', [p.token, p.expiresAt])
    .then(() => res.json({ ok: true, token: p.token, expiresAt: p.expiresAt }));
});

app.post('/api/pairing/claim', requireSession, wrap(async (req, res) => {
  const now = Date.now();
  const row = await db.query('SELECT * FROM pairing_tokens WHERE token = $1', [String(req.body.token || '')]);
  const record = rowToRecord(row.rows[0]);
  if (!pairing.isClaimable(record, now)) {
    return res.status(410).json({ ok: false, error: 'token invalid, expired or already claimed' });
  }
  await db.query('UPDATE pairing_tokens SET user_id = $1, claimed_at = $2 WHERE token = $3', [req.session.userId, now, record.token]);
  res.json({ ok: true });
}));

app.get('/api/pairing/poll', wrap(async (req, res) => {
  const now = Date.now();
  const row = await db.query('SELECT * FROM pairing_tokens WHERE token = $1', [String(req.query.token || '')]);
  const record = rowToRecord(row.rows[0]);
  if (!pairing.isDeliverable(record, now)) {
    if (record && record.deliveredAt !== null) return res.status(410).json({ ok: false, error: 'already delivered' });
    return res.status(202).json({ ok: false, pending: true });
  }
  const issued = deviceToken.issueToken(record.userId, DEVICE_SECRET, now, TOKEN_TTL_SECONDS);
  await db.query('INSERT INTO device_tokens (jti, user_id, issued_at, expires_at) VALUES ($1, $2, $3, $4)',
    [issued.jti, record.userId, now, issued.exp * 1000]);
  await db.query('UPDATE pairing_tokens SET delivered_at = $1 WHERE token = $2', [now, record.token]);
  res.json({ ok: true, deviceToken: issued.token });
}));

/* ---------- Sync (Bearer Device-Token) ---------- */
const requireDeviceToken = wrap(async (req, res, next) => {
  const header = req.headers.authorization || '';
  const m = header.match(/^Bearer (.+)$/);
  if (!m) return res.status(401).json({ ok: false, error: 'bearer token required' });
  const revoked = await db.query('SELECT jti FROM device_tokens WHERE revoked = 1');
  const v = deviceToken.verifyToken(m[1], DEVICE_SECRET, Date.now(), revoked.rows.map((r) => r.jti));
  if (!v.ok) return res.status(401).json({ ok: false, error: v.error });
  const row = await db.query('SELECT revoked FROM device_tokens WHERE jti = $1', [v.jti]);
  if (row.rows.length === 0 || row.rows[0].revoked) return res.status(401).json({ ok: false, error: 'token revoked' });
  req.device = v;
  next();
});

app.post('/api/sync', requireDeviceToken, wrap(async (req, res) => {
  const v = whitelist.validateSyncPayload(req.body);
  if (!v.ok) return res.status(422).json({ ok: false, error: 'non-whitelisted keys rejected', rejected: v.rejected });
  const now = Date.now();
  await db.query(
    `INSERT INTO sync_state (user_id, data, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [Number(req.device.userId), JSON.stringify(v.filtered), now]
  );
  res.json({ ok: true, updatedAt: now });
}));

// meta.boardUnread liegt bewusst AUSSERHALB der Whitelist (nur ein Zähler, keine Inhalte):
// die Extension kann so „neue Pinnwand-Einträge" als Notification melden, ohne Daten zu sehen.
async function boardUnreadFor(userId) {
  const r = await db.query(
    'SELECT COUNT(*)::int AS c FROM board_posts WHERE owner = $1 AND author <> $1 AND created_at > COALESCE((SELECT board_seen_at FROM users WHERE id = $1), 0)',
    [userId]
  );
  return r.rows[0].c;
}

app.get('/api/sync', requireDeviceToken, wrap(async (req, res) => {
  const since = Number(req.query.since || 0);
  const userId = Number(req.device.userId);
  const row = await db.query('SELECT data, updated_at FROM sync_state WHERE user_id = $1', [userId]);
  const meta = { boardUnread: await boardUnreadFor(userId) };
  if (row.rows.length === 0 || row.rows[0].updated_at <= since) return res.json({ ok: true, changed: false, meta });
  res.json({ ok: true, changed: true, updatedAt: row.rows[0].updated_at, data: JSON.parse(row.rows[0].data), meta });
}));

/* ---------- Spezies + Companion-Profil (Web-Setup, Session) ---------- */
app.get('/api/species', (req, res) => {
  res.json({ ok: true, species: species.listSpecies() });
});

app.get('/api/me', requireSession, wrap(async (req, res) => {
  const u = await db.query('SELECT id, display_name, is_admin FROM users WHERE id = $1', [req.session.userId]);
  const s = await db.query('SELECT data FROM sync_state WHERE user_id = $1', [req.session.userId]);
  res.json({
    ok: true,
    user: u.rows[0] ? { id: u.rows[0].id, displayName: u.rows[0].display_name, isAdmin: Number(u.rows[0].is_admin) === 1 } : null,
    companion: s.rows.length > 0 ? JSON.parse(s.rows[0].data) : null,
  });
}));

// Companion anlegen/aendern (Name, Spezies, Farbe). Wird in sync_state gespeichert —
// die Extension holt es sich beim Sync (Whitelist-Keys) ab. Stats/Level/XP bleiben erhalten.
app.post('/api/companion', requireSession, wrap(async (req, res) => {
  const v = species.validateCompanionProfile(req.body);
  if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
  const now = Date.now();
  const row = await db.query('SELECT data FROM sync_state WHERE user_id = $1', [req.session.userId]);
  const existing = row.rows.length > 0 ? JSON.parse(row.rows[0].data) : {};
  const companion = Object.assign(
    {
      level: 1,
      xp: 0,
      stats: { hunger: 100, happiness: 100 },
      userStats: { hydration: 100, focus: 100 },
      mood: 'happy',
    },
    whitelist.filterSyncPayload(existing),
    v.value
  );
  await db.query(
    `INSERT INTO sync_state (user_id, data, updated_at) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
    [req.session.userId, JSON.stringify(companion), now]
  );
  res.json({ ok: true, companion, updatedAt: now });
}));

/* ---------- Geräte verwalten ---------- */
app.get('/api/devices', requireSession, wrap(async (req, res) => {
  const rows = await db.query('SELECT jti, issued_at, expires_at, revoked FROM device_tokens WHERE user_id = $1', [req.session.userId]);
  res.json({ ok: true, devices: rows.rows });
}));
app.post('/api/devices/revoke', requireSession, wrap(async (req, res) => {
  await db.query('UPDATE device_tokens SET revoked = 1 WHERE jti = $1 AND user_id = $2', [String(req.body.jti || ''), req.session.userId]);
  res.json({ ok: true });
}));

/* ---------- Admin-Panel (Session + is_admin) ---------- */

const requireAdmin = wrap(async (req, res, next) => {
  if (!req.session || !req.session.userId) return res.status(401).json({ ok: false, error: 'login required' });
  const u = await db.query('SELECT is_admin FROM users WHERE id = $1', [req.session.userId]);
  if (u.rows.length === 0 || Number(u.rows[0].is_admin) !== 1) {
    return res.status(403).json({ ok: false, error: 'admin required' });
  }
  next();
});

app.get('/admin', (req, res) => res.sendFile(path.join(__dirname, 'web', 'admin.html')));
app.get('/social', (req, res) => res.sendFile(path.join(__dirname, 'web', 'social.html')));

app.get('/api/admin/overview', requireAdmin, wrap(async (req, res) => {
  const now = Date.now();
  const users = await db.query('SELECT COUNT(*)::int AS c FROM users');
  const devices = await db.query('SELECT COUNT(*)::int AS c FROM device_tokens WHERE revoked = 0');
  const companions = await db.query('SELECT COUNT(*)::int AS c FROM sync_state');
  const inv = await db.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE revoked = 0 AND used_count < max_uses AND (expires_at IS NULL OR expires_at >= $1))::int AS active,
            COALESCE(SUM(used_count), 0)::int AS used
     FROM invitations`, [now]
  );
  res.json({
    ok: true,
    authMode: AUTH_MODE,
    registrationOpen: await isRegistrationOpen(),
    adminUsernamesEnv: ADMIN_USERNAMES.length > 0,
    users: users.rows[0].c,
    devicesActive: devices.rows[0].c,
    companions: companions.rows[0].c,
    invitations: { total: inv.rows[0].total, active: inv.rows[0].active, used: inv.rows[0].used },
  });
}));

app.get('/api/admin/settings', requireAdmin, wrap(async (req, res) => {
  res.json({ ok: true, registrationOpen: await isRegistrationOpen() });
}));

app.post('/api/admin/settings', requireAdmin, wrap(async (req, res) => {
  if (typeof req.body.registrationOpen !== 'boolean') {
    return res.status(400).json({ ok: false, error: 'registrationOpen (boolean) required' });
  }
  await db.query(
    'INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at',
    ['registration_open', settingsLib.normalizeRegistrationOpen(req.body.registrationOpen), Date.now()]
  );
  res.json({ ok: true, registrationOpen: req.body.registrationOpen });
}));

app.get('/api/admin/users', requireAdmin, wrap(async (req, res) => {
  const rows = await db.query(
    `SELECT u.id, u.local_username, u.display_name, u.is_admin, u.created_at,
            (SELECT COUNT(*)::int FROM device_tokens d WHERE d.user_id = u.id AND d.revoked = 0) AS devices,
            (SELECT s.data FROM sync_state s WHERE s.user_id = u.id) AS companion_data
     FROM users u ORDER BY u.created_at ASC`
  );
  res.json({
    ok: true,
    users: rows.rows.map((r) => ({
      id: r.id,
      username: r.local_username,
      displayName: r.display_name,
      isAdmin: Number(r.is_admin) === 1,
      createdAt: Number(r.created_at),
      devices: r.devices,
      companionName: r.companion_data ? (JSON.parse(r.companion_data).name || null) : null,
    })),
  });
}));

app.post('/api/admin/users/:id/toggle-admin', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'invalid id' });
  if (id === Number(req.session.userId)) return res.status(400).json({ ok: false, error: 'cannot change own admin flag' });
  const r = await db.query('UPDATE users SET is_admin = $1 WHERE id = $2', [req.body.isAdmin === true ? 1 : 0, id]);
  if (r.rowCount === 0) return res.status(404).json({ ok: false, error: 'user not found' });
  res.json({ ok: true });
}));

// Account-Loeschung durch Admin: alle serverseitigen Daten des Users werden entfernt (DSGVO).
app.delete('/api/admin/users/:id', requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'invalid id' });
  if (id === Number(req.session.userId)) return res.status(400).json({ ok: false, error: 'cannot delete own account' });
  await db.query('DELETE FROM sync_state WHERE user_id = $1', [id]);
  await db.query('DELETE FROM device_tokens WHERE user_id = $1', [id]);
  await db.query('UPDATE pairing_tokens SET user_id = NULL WHERE user_id = $1', [id]);
  await db.query('DELETE FROM invitations WHERE created_by = $1', [id]);
  const r = await db.query('DELETE FROM users WHERE id = $1', [id]);
  if (r.rowCount === 0) return res.status(404).json({ ok: false, error: 'user not found' });
  res.json({ ok: true });
}));

app.get('/api/admin/invitations', requireAdmin, wrap(async (req, res) => {
  const now = Date.now();
  const rows = await db.query(
    `SELECT i.id, i.created_at, i.expires_at, i.max_uses, i.used_count, i.revoked, u.local_username AS created_by
     FROM invitations i LEFT JOIN users u ON u.id = i.created_by ORDER BY i.created_at DESC`
  );
  res.json({
    ok: true,
    invitations: rows.rows.map((r) => ({
      id: r.id,
      createdAt: Number(r.created_at),
      expiresAt: r.expires_at === null ? null : Number(r.expires_at),
      maxUses: r.max_uses,
      usedCount: r.used_count,
      revoked: Number(r.revoked) === 1,
      usable: invitations.isUsable(r, now),
      createdBy: r.created_by,
    })),
  });
}));

// Legt eine Einladung an; der Klartext-Code wird genau einmal zurueckgegeben (nur Hash in DB).
app.post('/api/admin/invitations', requireAdmin, wrap(async (req, res) => {
  const ttlRaw = req.body.ttlHours;
  const ttlHours = ttlRaw === null || ttlRaw === undefined || ttlRaw === '' ? null : Number(ttlRaw);
  if (ttlHours !== null && (!isFinite(ttlHours) || ttlHours <= 0)) {
    return res.status(400).json({ ok: false, error: 'ttlHours: positive Zahl oder leer (unbegrenzt)' });
  }
  const maxUses = Math.max(1, Math.floor(Number(req.body.maxUses) || 1));
  const now = Date.now();
  const inv = invitations.createInvitation(now, { ttlMs: ttlHours === null ? null : ttlHours * 3600 * 1000, maxUses });
  const ins = await db.query(
    'INSERT INTO invitations (code_hash, created_by, created_at, expires_at, max_uses, used_count, revoked) VALUES ($1, $2, $3, $4, $5, 0, 0) RETURNING id',
    [inv.codeHash, req.session.userId, now, inv.expiresAt, inv.maxUses]
  );
  res.json({ ok: true, id: ins.rows[0].id, code: inv.code, expiresAt: inv.expiresAt, maxUses: inv.maxUses });
}));

app.post('/api/admin/invitations/:id/revoke', requireAdmin, wrap(async (req, res) => {
  const r = await db.query('UPDATE invitations SET revoked = 1 WHERE id = $1', [Number(req.params.id)]);
  if (r.rowCount === 0) return res.status(404).json({ ok: false, error: 'invitation not found' });
  res.json({ ok: true });
}));

/* ---------- Social: Freunde, Nachrichten, Besuche, Bestenliste (Session) ---------- */

async function publicUser(userId) {
  const r = await db.query('SELECT id, local_username, display_name FROM users WHERE id = $1', [userId]);
  if (r.rows.length === 0) return null;
  return { userId: r.rows[0].id, username: r.rows[0].local_username, displayName: r.rows[0].display_name };
}

// Companion-Profil eines Users — nur whitelisted Keys werden veröffentlicht.
async function getCompanionOf(userId) {
  const row = await db.query('SELECT data FROM sync_state WHERE user_id = $1', [userId]);
  if (row.rows.length === 0) return null;
  return whitelist.filterSyncPayload(JSON.parse(row.rows[0].data));
}

async function friendIdsOf(userId) {
  const rows = await db.query(
    "SELECT user_a, user_b FROM friendships WHERE status = 'accepted' AND (user_a = $1 OR user_b = $1)",
    [userId]
  );
  return rows.rows.map((r) => social.otherUser(r, userId));
}

async function areFriends(a, b) {
  const [x, y] = social.pair(a, b);
  const row = await db.query('SELECT status FROM friendships WHERE user_a = $1 AND user_b = $2', [x, y]);
  return row.rows.length > 0 && row.rows[0].status === 'accepted';
}

app.get('/api/social/friends', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const friends = [];
  for (const id of await friendIdsOf(me)) {
    const u = await publicUser(id);
    if (u) friends.push(Object.assign(u, { companion: await getCompanionOf(id) }));
  }
  res.json({ ok: true, friends });
}));

app.get('/api/social/requests', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const rows = await db.query(
    'SELECT id, user_a, user_b, status, requested_by, created_at FROM friendships WHERE status = $1 ORDER BY created_at ASC',
    ['pending']
  );
  const requests = [];
  for (const r of rows.rows) {
    if (!social.isPendingIncoming(r, me)) continue;
    const from = await publicUser(r.requested_by);
    if (from) requests.push({ id: r.id, from, createdAt: Number(r.created_at) });
  }
  res.json({ ok: true, requests });
}));

app.post('/api/social/requests', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const name = String(req.body.username || '').trim();
  if (!name) return res.status(400).json({ ok: false, error: 'username required' });
  const t = await db.query(
    'SELECT id FROM users WHERE lower(local_username) = lower($1) OR lower(display_name) = lower($1)',
    [name]
  );
  if (t.rows.length === 0) return res.status(404).json({ ok: false, error: 'user not found' });
  const other = Number(t.rows[0].id);
  if (other === me) return res.status(400).json({ ok: false, error: 'cannot befriend yourself' });
  const [a, b] = social.pair(me, other);
  const existing = await db.query('SELECT id, status, requested_by FROM friendships WHERE user_a = $1 AND user_b = $2', [a, b]);
  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    if (row.status === 'accepted') return res.status(409).json({ ok: false, error: 'already friends' });
    if (Number(row.requested_by) === other) {
      // Gegenanfrage existiert bereits -> direkt akzeptieren
      await db.query("UPDATE friendships SET status = 'accepted', updated_at = $1 WHERE id = $2", [Date.now(), row.id]);
      return res.json({ ok: true, accepted: true });
    }
    return res.status(409).json({ ok: false, error: 'request already pending' });
  }
  const now = Date.now();
  await db.query(
    'INSERT INTO friendships (user_a, user_b, status, requested_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)',
    [a, b, 'pending', me, now, now]
  );
  res.json({ ok: true, pending: true });
}));

app.post('/api/social/requests/:id/accept', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'invalid id' });
  const row = await db.query('SELECT id, user_a, user_b, status, requested_by FROM friendships WHERE id = $1', [id]);
  if (row.rows.length === 0) return res.status(404).json({ ok: false, error: 'request not found' });
  const r = row.rows[0];
  const [a, b] = social.pair(r.user_a, r.user_b);
  const involvesMe = a === me || b === me;
  if (!involvesMe || r.status !== 'pending' || Number(r.requested_by) === me) {
    return res.status(403).json({ ok: false, error: 'not an incoming request' });
  }
  await db.query("UPDATE friendships SET status = 'accepted', updated_at = $1 WHERE id = $2", [Date.now(), r.id]);
  res.json({ ok: true });
}));

app.post('/api/social/requests/:id/decline', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'invalid id' });
  const row = await db.query('SELECT id, user_a, user_b, status FROM friendships WHERE id = $1', [id]);
  if (row.rows.length === 0) return res.status(404).json({ ok: false, error: 'request not found' });
  const r = row.rows[0];
  const [a, b] = social.pair(r.user_a, r.user_b);
  if ((a !== me && b !== me) || r.status !== 'pending') return res.status(403).json({ ok: false, error: 'not your request' });
  await db.query('DELETE FROM friendships WHERE id = $1', [r.id]);
  res.json({ ok: true });
}));

app.delete('/api/social/friends/:userId', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const other = Number(req.params.userId);
  if (!Number.isInteger(other)) return res.status(400).json({ ok: false, error: 'invalid userId' });
  const [a, b] = social.pair(me, other);
  const r = await db.query("DELETE FROM friendships WHERE user_a = $1 AND user_b = $2 AND status = 'accepted'", [a, b]);
  if (r.rowCount === 0) return res.status(404).json({ ok: false, error: 'friendship not found' });
  res.json({ ok: true });
}));

// Bestenliste meldet nur Statistiken (HANDOVER): level/xp + Companion-Identität, sortiert nach XP.
app.get('/api/social/leaderboard', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const scope = req.query.scope === 'friends' ? 'friends' : 'global';
  let rows;
  if (scope === 'friends') {
    const ids = await friendIdsOf(me);
    ids.push(me);
    rows = await db.query(
      'SELECT u.id, u.local_username, u.display_name, s.data FROM sync_state s JOIN users u ON u.id = s.user_id WHERE s.user_id = ANY($1)',
      [ids]
    );
  } else {
    rows = await db.query('SELECT u.id, u.local_username, u.display_name, s.data FROM sync_state s JOIN users u ON u.id = s.user_id');
  }
  const entries = rows.rows.map((r) => {
    const c = whitelist.filterSyncPayload(JSON.parse(r.data));
    return {
      userId: r.id,
      displayName: r.display_name || r.local_username,
      name: c.name || null,
      speciesId: c.speciesId || null,
      color: c.color || null,
      level: c.level || 1,
      xp: c.xp || 0,
      mood: c.mood || null,
    };
  });
  res.json({ ok: true, scope, leaderboard: social.leaderboard(entries, req.query.limit) });
}));

/* ---------- Pinnwand auf dem Companion (asynchron, persistent) ---------- */

// Board lesen: Owner oder accepted friend. owner=me -> eigene Pinnwand.
app.get('/api/social/board', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const ownerParam = String(req.query.owner || 'me');
  const owner = ownerParam === 'me' ? me : Number(ownerParam);
  if (!Number.isInteger(owner)) return res.status(400).json({ ok: false, error: 'invalid owner' });
  if (owner !== me && !(await areFriends(me, owner))) return res.status(403).json({ ok: false, error: 'not friends' });
  if (owner === me) {
    // eigene Pinnwand gelesen -> boardUnread-Zähler zurücksetzen
    await db.query('UPDATE users SET board_seen_at = $1 WHERE id = $2', [Date.now(), me]);
  }
  const rows = await db.query(
    'SELECT p.id, p.author, p.body, p.created_at, u.local_username, u.display_name FROM board_posts p JOIN users u ON u.id = p.author WHERE p.owner = $1 ORDER BY p.created_at DESC LIMIT 100',
    [owner]
  );
  res.json({
    ok: true,
    owner,
    posts: rows.rows.map((p) => ({
      id: p.id,
      author: { userId: p.author, username: p.local_username, displayName: p.display_name },
      body: p.body,
      at: Number(p.created_at),
    })),
  });
}));

// Auf eine Pinnwand schreiben (eigene oder eines accepted friends), max 2000 Zeichen.
app.post('/api/social/board', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const owner = req.body.ownerId === undefined || req.body.ownerId === null ? me : Number(req.body.ownerId);
  if (!Number.isInteger(owner)) return res.status(400).json({ ok: false, error: 'invalid ownerId' });
  if (owner !== me && !(await areFriends(me, owner))) return res.status(403).json({ ok: false, error: 'not friends' });
  const v = social.validateMessage(req.body.body);
  if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
  const now = Date.now();
  const ins = await db.query('INSERT INTO board_posts (owner, author, body, created_at) VALUES ($1, $2, $3, $4) RETURNING id', [owner, me, v.value, now]);
  res.json({ ok: true, id: ins.rows[0].id, at: now });
}));

// Post löschen: Autor oder Owner des Boards.
app.delete('/api/social/board/:id', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'invalid id' });
  const row = await db.query('SELECT author, owner FROM board_posts WHERE id = $1', [id]);
  if (row.rows.length === 0) return res.status(404).json({ ok: false, error: 'post not found' });
  if (Number(row.rows[0].author) !== me && Number(row.rows[0].owner) !== me) {
    return res.status(403).json({ ok: false, error: 'only author or board owner' });
  }
  await db.query('DELETE FROM board_posts WHERE id = $1', [id]);
  res.json({ ok: true });
}));

/* ---------- E2E-Chat (online-only): Keys, Presence (SSE), Relay ----------
 * Der Server speichert NUR öffentliche Schlüssel (chat_keys) und relayed das
 * Ciphertext-Envelope live an online Freunde — Klartext und Chat-Verlauf verlassen
 * nie den Client; offline -> 409. */

const onlineUsers = new Map(); // userId -> Set<res> (SSE-Responses)
const chatRateLimit = chat.makeRateLimiter({ limit: chat.RATE_LIMIT, windowMs: chat.RATE_WINDOW_MS });

function sseSend(res, event, data) {
  res.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
}

function onlineFriendIds(userId, friendIds) {
  return friendIds.filter((id) => onlineUsers.has(Number(id)));
}

app.put('/api/chat/keys', requireSession, wrap(async (req, res) => {
  const v = chat.validatePublicJwk(req.body.publicKey);
  if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
  await db.query(
    'INSERT INTO chat_keys (user_id, public_jwk, updated_at) VALUES ($1, $2, $3) ON CONFLICT (user_id) DO UPDATE SET public_jwk = EXCLUDED.public_jwk, updated_at = EXCLUDED.updated_at',
    [req.session.userId, JSON.stringify(req.body.publicKey), Date.now()]
  );
  res.json({ ok: true });
}));

// öffentlicher Schlüssel eines friends (nur friends, sonst 403)
app.get('/api/chat/keys', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const user = Number(req.query.user);
  if (!Number.isInteger(user)) return res.status(400).json({ ok: false, error: 'user required' });
  if (user !== me && !(await areFriends(me, user))) return res.status(403).json({ ok: false, error: 'not friends' });
  const row = await db.query('SELECT public_jwk, updated_at FROM chat_keys WHERE user_id = $1', [user]);
  if (row.rows.length === 0) return res.status(404).json({ ok: false, error: 'no key published' });
  res.json({ ok: true, publicKey: JSON.parse(row.rows[0].public_jwk), updatedAt: Number(row.rows[0].updated_at) });
}));

// SSE-Stream: Presence + Relay. Verbindung offen = online.
app.get('/api/chat/stream', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'Access-Control-Allow-Origin': '*',
  });
  res.write('\n');
  let set = onlineUsers.get(me);
  if (!set) { set = new Set(); onlineUsers.set(me, set); }
  set.add(res);
  const friendIds = await friendIdsOf(me);
  sseSend(res, 'hello', { userId: me, online: onlineFriendIds(me, friendIds) });
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) { /* weg */ } }, 25000);
  req.on('close', () => {
    clearInterval(ping);
    set.delete(res);
    if (set.size === 0) onlineUsers.delete(me);
    // Freunden signalisieren, dass ich offline ging
    for (const fid of friendIds) {
      const fset = onlineUsers.get(Number(fid));
      if (fset) for (const fres of fset) { try { sseSend(fres, 'peer-offline', { userId: me }); } catch (e) { /* weg */ } }
    }
  });
  // peer-online für Freunde, die während meiner Verbindung online kamen, schickt der Sender beim Join nicht —
  // Freunde pollen /api/chat/online; hier genügt hello + msg-Relay.
}));

app.get('/api/chat/online', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const friendIds = await friendIdsOf(me);
  res.json({ ok: true, online: onlineFriendIds(me, friendIds), all: Array.from(onlineUsers.keys()) });
}));

// Relay: nur an online friends; Envelope wird 1:1 durchgereicht, nichts gespeichert.
app.post('/api/chat/send', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const to = Number(req.body.to);
  if (!Number.isInteger(to)) return res.status(400).json({ ok: false, error: 'to required' });
  if (to === me) return res.status(400).json({ ok: false, error: 'cannot chat with yourself' });
  if (!(await areFriends(me, to))) return res.status(403).json({ ok: false, error: 'not friends' });
  const v = chat.validateEnvelope(req.body.env);
  if (!v.ok) return res.status(400).json({ ok: false, error: v.error });
  const rl = chatRateLimit(me, Date.now());
  if (!rl.ok) return res.status(429).json({ ok: false, error: 'rate limited', retryAt: rl.retryAt });
  const set = onlineUsers.get(to);
  if (!set || set.size === 0) return res.status(409).json({ ok: false, error: 'peer offline' });
  let delivered = 0;
  for (const r of set) {
    try { sseSend(r, 'msg', { from: me, env: req.body.env }); delivered++; } catch (e) { /* weg */ }
  }
  res.json({ ok: true, delivered });
}));

// Companion eines Freunds besuchen: Besuch protokollieren + Profil zurückgeben.
app.post('/api/social/visit/:userId', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const owner = Number(req.params.userId);
  if (!Number.isInteger(owner)) return res.status(400).json({ ok: false, error: 'invalid userId' });
  if (owner === me) return res.status(400).json({ ok: false, error: 'cannot visit yourself' });
  if (!(await areFriends(me, owner))) return res.status(403).json({ ok: false, error: 'not friends' });
  await db.query('INSERT INTO visits (visitor, owner, created_at) VALUES ($1, $2, $3)', [me, owner, Date.now()]);
  res.json({ ok: true, visited: await publicUser(owner), companion: await getCompanionOf(owner) });
}));

// Wer hat meinen Companion besucht?
app.get('/api/social/visits', requireSession, wrap(async (req, res) => {
  const me = req.session.userId;
  const rows = await db.query('SELECT visitor, owner, created_at FROM visits WHERE owner = $1', [me]);
  const visitors = [];
  for (const s of social.visitStats(rows.rows, me)) {
    const user = await publicUser(s.userId);
    visitors.push(Object.assign({ user }, { count: s.count, lastAt: s.lastAt }));
  }
  res.json({ ok: true, visitors });
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ ok: false, error: 'internal error', detail: String((err && err.message) || err) });
});

/* ---------- Start ---------- */
async function start(options) {
  const opts = options || {};
  // Prioritaet: explizites opts.databaseUrl (Tests) > PG*-Env (compose setzt PGHOST=db
  // fuer den internen db-Service) > DATABASE_URL (nur externe DB ohne db-Service).
  // So kann ein in der .env stehendes DATABASE_URL (env_file wird nicht interpoliert)
  // den Start nicht crashen, solange PGHOST gesetzt ist.
  const dbUrl = opts.databaseUrl !== undefined ? opts.databaseUrl
    : (process.env.PGHOST ? undefined : process.env.DATABASE_URL);
  db = await openDb(dbUrl || undefined);
  await seedSettings();
  const port = opts.port !== undefined ? Number(opts.port) : PORT;
  const server = app.listen(port, () => console.log('office-buddy server on :' + port + ' (auth: ' + AUTH_MODE + ')'));
  return { server, db };
}

async function main() {
  await start();
}

if (require.main === module) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { app, start };
