/*
 * tests/integration-test.js — erster echter Integrationstest (npm run test:integration).
 * Bootet den Server in-process auf 127.0.0.1 (ephemeraler Port) gegen eine echte
 * Postgres (DATABASE_URL) und testet den kompletten Flow per HTTP:
 * Register/Login → Pairing (register/claim/poll) → Device-JWT → Whitelist-Sync → Revoke.
 *
 * Voraussetzung: DATABASE_URL, z. B.
 *   DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/office_buddy_test npm run test:integration
 * In CI läuft das automatisch mit Postgres-Service (.github/workflows/ci.yml).
 */
'use strict';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL fehlt. Beispiel:');
  console.error('  DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/office_buddy_test npm run test:integration');
  process.exit(1);
}

process.env.AUTH_MODE = 'local';
process.env.SESSION_SECRET = 'integration-test-session-secret';
process.env.DEVICE_TOKEN_SECRET = 'integration-test-device-secret';
process.env.ADMIN_USERNAMES = 'itest_admin'; // ENV-basierter Admin für die Admin-Tests

const { start } = require('../server/index.js');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function assert(cond, msg) {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}
function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error('Assertion failed: ' + msg + ' (expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual) + ')');
  }
}

let base;
function client() {
  let cookie = '';
  return async function req(path, options) {
    const opts = options || {};
    const headers = {};
    if (opts.body) headers['Content-Type'] = 'application/json';
    if (cookie) headers['Cookie'] = cookie;
    if (opts.auth) headers['Authorization'] = 'Bearer ' + opts.auth;
    const res = await fetch(base + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      redirect: 'manual',
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookies.length > 0) cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    let json = null;
    try { json = await res.json(); } catch (e) { /* leer */ }
    return { status: res.status, json, location: res.headers.get('location'), acao: res.headers.get('access-control-allow-origin') };
  };
}

let web;
let anon;
let admin;
let adminReg; // eigener Client fuer die Admin-Registrierung, damit `anon` wirklich anonym bleibt
let deviceTokenValue;
let syncUpdatedAt;

test('GET /health → 200 ok, AUTH_MODE=local, oidcEnabled=false, localEnabled=true', async () => {
  const r = await anon('/health');
  assertEq(r.status, 200, 'status');
  assert(r.json.ok === true, 'ok');
  assertEq(r.json.authMode, 'local', 'authMode');
  assertEq(r.json.oidcEnabled, false, 'oidc aus bei local');
  assertEq(r.json.localEnabled, true, 'local an');
});

test('AUTH_MODE=local: /auth/oidc/login nicht registriert → 404; /api/auth/meta meldet oidcEnabled=false', async () => {
  const r = await anon('/auth/oidc/login');
  assertEq(r.status, 404, 'oidc-Route bei local nicht vorhanden');
  const m = await anon('/api/auth/meta');
  assertEq(m.status, 200, 'meta 200');
  assert(m.json.ok === true && m.json.localEnabled === true && m.json.oidcEnabled === false, 'meta-Flags');
  assert(m.json.registrationOpen === true, 'registrationOpen default true');
});

test('CORS: API antwortet mit Access-Control-Allow-Origin:* (Extension-Fetch), OPTIONS → 204', async () => {
  const r = await anon('/health');
  assertEq(r.acao, '*', 'ACAO auf /health');
  const o = await anon('/api/sync', { method: 'OPTIONS' });
  assertEq(o.status, 204, 'OPTIONS preflight 204');
  assertEq(o.acao, '*', 'ACAO auf OPTIONS');
});

test('POST /api/auth/register → ok (Argon2id, Session gesetzt)', async () => {
  const r = await web('/api/auth/register', { method: 'POST', body: { username: 'itest_user', password: 'test-passwort-123' } });
  assertEq(r.status, 200, 'status ' + JSON.stringify(r.json));
  assert(r.json.ok === true, 'ok');
});

test('POST /api/auth/register doppelt → 409 username taken', async () => {
  const r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_user', password: 'test-passwort-123' } });
  assertEq(r.status, 409, 'status');
});

test('POST /api/auth/register zu kurzes Passwort → 400', async () => {
  const r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_other', password: 'kurz' } });
  assertEq(r.status, 400, 'status');
});

test('POST /api/auth/login falsches Passwort → 401', async () => {
  const r = await anon('/api/auth/login', { method: 'POST', body: { username: 'itest_user', password: 'falsch' } });
  assertEq(r.status, 401, 'status');
});

test('POST /api/auth/login → ok', async () => {
  const r = await web('/api/auth/login', { method: 'POST', body: { username: 'itest_user', password: 'test-passwort-123' } });
  assertEq(r.status, 200, 'status');
  assert(r.json.ok === true, 'ok');
});

test('GET /api/species → 200, schleim erste Spezies mit 4 Farben', async () => {
  const r = await anon('/api/species');
  assertEq(r.status, 200, 'status');
  assertEq(r.json.species.length, 4, '4 Spezies');
  assertEq(r.json.species[0].id, 'schleim', 'schleim zuerst');
  assertEq(r.json.species[0].colors.length, 4, '4 Farben');
});

test('GET /api/me ohne Session → 401', async () => {
  const r = await anon('/api/me');
  assertEq(r.status, 401, 'status');
});

test('POST /api/companion ohne Session → 401', async () => {
  const r = await anon('/api/companion', { method: 'POST', body: { name: 'X', speciesId: 'schleim', color: '#5fd35f' } });
  assertEq(r.status, 401, 'status');
});

test('POST /api/companion: Validierung → 400 bei schlechter Spezies/Farbe/Name', async () => {
  let r = await web('/api/companion', { method: 'POST', body: { name: 'X', speciesId: 'egal', color: '#5fd35f' } });
  assertEq(r.status, 400, 'bad species');
  r = await web('/api/companion', { method: 'POST', body: { name: 'X', speciesId: 'schleim', color: '#ff0000' } });
  assertEq(r.status, 400, 'bad color');
  r = await web('/api/companion', { method: 'POST', body: { name: '', speciesId: 'schleim', color: '#5fd35f' } });
  assertEq(r.status, 400, 'bad name');
});

test('POST /api/companion valide → ok, Defaults (Level 1, XP 0, Stats 100, mood happy)', async () => {
  const r = await web('/api/companion', { method: 'POST', body: { name: 'WebBuddy', speciesId: 'schleim', color: '#5fd35f' } });
  assertEq(r.status, 200, 'status ' + JSON.stringify(r.json));
  assert(r.json.ok === true, 'ok');
  assertEq(r.json.companion.name, 'WebBuddy', 'name');
  assertEq(r.json.companion.level, 1, 'level 1');
  assertEq(r.json.companion.xp, 0, 'xp 0');
  assertEq(r.json.companion.stats.hunger, 100, 'stats v2 default (hunger)');
  assertEq(r.json.companion.stats.happiness, 100, 'stats v2 default (happiness)');
  assert(r.json.companion.userStats && r.json.companion.userStats.hydration === 100, 'userStats default');
  assertEq(r.json.companion.mood, 'happy', 'mood happy');
});

test('GET /api/me → Companion sichtbar + User', async () => {
  const r = await web('/api/me');
  assertEq(r.status, 200, 'status');
  assertEq(r.json.companion.name, 'WebBuddy', 'companion name');
  assert(r.json.user && r.json.user.displayName === 'itest_user', 'user displayName');
});

test('POST /api/companion erneut (Rename + Farbe) → Stats/Level bleiben erhalten', async () => {
  const r = await web('/api/companion', { method: 'POST', body: { name: 'WebBuddy2', speciesId: 'schleim', color: '#4fc3f7' } });
  assertEq(r.status, 200, 'status');
  assertEq(r.json.companion.name, 'WebBuddy2', 'neuer Name');
  assertEq(r.json.companion.color, '#4fc3f7', 'neue Farbe');
  assertEq(r.json.companion.stats.hunger, 100, 'stats v2 erhalten');
  assertEq(r.json.companion.level, 1, 'level erhalten');
});

test('POST /api/pairing/claim ohne Session → 401', async () => {
  const r = await anon('/api/pairing/claim', { method: 'POST', body: { token: 'egal' } });
  assertEq(r.status, 401, 'status');
});

test('GET /extension/verbinden ohne Session → 302 zum Login', async () => {
  const r = await anon('/extension/verbinden?t=abc');
  assertEq(r.status, 302, 'status');
  assert(r.location && r.location.indexOf('login=1') !== -1, 'redirect zu Login, war: ' + r.location);
});

test('POST /api/pairing/register → one-time Token', async () => {
  const r = await web('/api/pairing/register', { method: 'POST' });
  assertEq(r.status, 200, 'status');
  assert(typeof r.json.token === 'string' && r.json.token.length > 0, 'token vorhanden');
  test.token = r.json.token;
});

test('GET /api/pairing/poll vor Claim → 202 pending', async () => {
  const r = await anon('/api/pairing/poll?token=' + test.token);
  assertEq(r.status, 202, 'status');
  assert(r.json.pending === true, 'pending');
});

test('POST /api/pairing/claim mit Session → ok', async () => {
  const r = await web('/api/pairing/claim', { method: 'POST', body: { token: test.token } });
  assertEq(r.status, 200, 'status ' + JSON.stringify(r.json));
  assert(r.json.ok === true, 'ok');
});

test('POST /api/pairing/claim zweites Mal → 410 (einmalig)', async () => {
  const r = await web('/api/pairing/claim', { method: 'POST', body: { token: test.token } });
  assertEq(r.status, 410, 'status');
});

test('GET /api/pairing/poll → Device-JWT (einmalig lieferbar)', async () => {
  const r = await anon('/api/pairing/poll?token=' + test.token);
  assertEq(r.status, 200, 'status ' + JSON.stringify(r.json));
  assert(typeof r.json.deviceToken === 'string' && r.json.deviceToken.split('.').length === 3, 'JWT');
  deviceTokenValue = r.json.deviceToken;
});

test('GET /api/pairing/poll zweites Mal → 410 already delivered', async () => {
  const r = await anon('/api/pairing/poll?token=' + test.token);
  assertEq(r.status, 410, 'status');
});

test('GET /api/sync?since=0 (Device) → Web-Companion wird an die Extension geliefert', async () => {
  const r = await anon('/api/sync?since=0', { auth: deviceTokenValue });
  assertEq(r.status, 200, 'status');
  assertEq(r.json.changed, true, 'changed');
  assertEq(r.json.data.name, 'WebBuddy2', 'Companion-Name im Sync');
  assertEq(r.json.data.speciesId, 'schleim', 'speciesId');
  assertEq(r.json.data.color, '#4fc3f7', 'color');
});

test('POST /api/sync Whitelist-Payload → ok', async () => {
  const payload = { name: 'Momo', speciesId: 'fuchs', color: '#e8833a', level: 2, xp: 60, stats: { hunger: 80, happiness: 60 }, userStats: { hydration: 90, focus: 70 } };
  const r = await anon('/api/sync', { method: 'POST', body: payload, auth: deviceTokenValue });
  assertEq(r.status, 200, 'status ' + JSON.stringify(r.json));
  assert(r.json.ok === true && typeof r.json.updatedAt === 'number', 'ok + updatedAt');
  syncUpdatedAt = r.json.updatedAt;
});

test('POST /api/sync mit moodLog/burnText → 422 abgelehnt', async () => {
  const r = await anon('/api/sync', { method: 'POST', body: { name: 'Momo', moodLog: [{ mood: 'sad' }], burnText: 'geheim' }, auth: deviceTokenValue });
  assertEq(r.status, 422, 'status');
  assert(r.json.rejected.indexOf('moodLog') !== -1 && r.json.rejected.indexOf('burnText') !== -1, 'rejected listet verbotene Keys');
});

test('GET /api/sync?since=0 → Daten zurück (changed:true)', async () => {
  const r = await anon('/api/sync?since=0', { auth: deviceTokenValue });
  assertEq(r.status, 200, 'status');
  assert(r.json.changed === true, 'changed');
  assertEq(r.json.data.name, 'Momo', 'name');
  assertEq(r.json.data.xp, 60, 'xp');
  assertEq(r.json.data.stats.hunger, 80, 'stats v2 zurueck');
  assertEq(r.json.data.userStats.hydration, 90, 'userStats zurueck');
});

test('GET /api/sync?since=<updatedAt> → changed:false', async () => {
  const r = await anon('/api/sync?since=' + syncUpdatedAt, { auth: deviceTokenValue });
  assertEq(r.status, 200, 'status');
  assert(r.json.changed === false, 'changed false');
});

test('POST /api/sync ohne Bearer → 401', async () => {
  const r = await anon('/api/sync', { method: 'POST', body: { name: 'x' } });
  assertEq(r.status, 401, 'status');
});

test('POST /api/sync mit falschem Bearer → 401', async () => {
  const r = await anon('/api/sync', { method: 'POST', body: { name: 'x' }, auth: 'a.b.c' });
  assertEq(r.status, 401, 'status');
});

test('GET /api/devices → genau 1 Gerät', async () => {
  const r = await web('/api/devices');
  assertEq(r.status, 200, 'status');
  assertEq(r.json.devices.length, 1, '1 Gerät');
  test.jti = r.json.devices[0].jti;
});

test('POST /api/devices/revoke → ok', async () => {
  const r = await web('/api/devices/revoke', { method: 'POST', body: { jti: test.jti } });
  assertEq(r.status, 200, 'status');
  assert(r.json.ok === true, 'ok');
});

test('GET /api/sync nach Widerruf → 401 revoked', async () => {
  const r = await anon('/api/sync?since=0', { auth: deviceTokenValue });
  assertEq(r.status, 401, 'status');
});

/* ---------- Admin-Panel + Einladungsmodell ---------- */

test('admin: itest_admin (ENV ADMIN_USERNAMES) registrieren + login → /api/me isAdmin=true', async () => {
  let r = await adminReg('/api/auth/register', { method: 'POST', body: { username: 'itest_admin', password: 'admin-passwort-123' } });
  assertEq(r.status, 200, 'register admin ' + JSON.stringify(r.json));
  r = await admin('/api/auth/login', { method: 'POST', body: { username: 'itest_admin', password: 'admin-passwort-123' } });
  assertEq(r.status, 200, 'login admin');
  r = await admin('/api/me');
  assert(r.json.user && r.json.user.isAdmin === true, 'isAdmin true via ENV');
});

test('admin: /api/admin/overview ohne Session → 401, als normaler User → 403, als Admin → 200 (registrationOpen default true)', async () => {
  let r = await anon('/api/admin/overview');
  assertEq(r.status, 401, 'anon 401');
  r = await web('/api/admin/overview'); // web = itest_user (kein Admin)
  assertEq(r.status, 403, 'normaler User 403');
  r = await admin('/api/admin/overview');
  assertEq(r.status, 200, 'admin 200');
  assert(r.json.ok === true && r.json.registrationOpen === true, 'registrationOpen default true');
  assert(r.json.users >= 2, 'mindestens 2 User gezählt');
});

test('admin: settings registrationOpen=false → /api/auth/meta closed, register ohne Invite → 403', async () => {
  let r = await admin('/api/admin/settings', { method: 'POST', body: { registrationOpen: false } });
  assertEq(r.status, 200, 'settings save');
  assert(r.json.registrationOpen === false, 'registrationOpen false');
  r = await anon('/api/auth/meta');
  assert(r.json.ok && r.json.registrationOpen === false, 'meta meldet closed');
  r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_noinvite', password: 'passwort-123' } });
  assertEq(r.status, 403, 'register ohne Invite → 403');
  assertEq(r.json.error, 'registration disabled — invitation required', 'Fehlertext');
});

test('admin: Einladung erstellen → Code registriert genau max_uses-mal (case-insensitive)', async () => {
  let r = await admin('/api/admin/invitations', { method: 'POST', body: { ttlHours: 1, maxUses: 1 } });
  assertEq(r.status, 200, 'invite create ' + JSON.stringify(r.json));
  const code = r.json.code;
  assert(/^OB-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), 'Code-Format OB-XXXX-XXXX-XXXX, war: ' + code);
  r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_invited', password: 'passwort-123', invite: code.toLowerCase() } });
  assertEq(r.status, 200, 'register mit Invite (lowercase) ok');
  r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_invited2', password: 'passwort-123', invite: code } });
  assertEq(r.status, 403, 'derselbe Code nach 1x aufgebraucht → 403');
});

test('admin: Einladung widerrufen → Code abgelehnt; Liste zeigt revoked', async () => {
  let r = await admin('/api/admin/invitations', { method: 'POST', body: { maxUses: 5 } }); // ohne TTL = unbegrenzt
  assertEq(r.status, 200);
  const code = r.json.code;
  const id = r.json.id;
  r = await admin('/api/admin/invitations/' + id + '/revoke', { method: 'POST' });
  assertEq(r.status, 200, 'revoke ok');
  r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_revoked', password: 'passwort-123', invite: code } });
  assertEq(r.status, 403, 'widerrufener Code → 403');
  r = await admin('/api/admin/invitations');
  assert(r.json.invitations.some((i) => i.id === id && i.revoked === true), 'Liste zeigt revoked=true');
  assert(r.json.invitations.every((i) => i.code === undefined), 'Liste enthält niemals den Klartext-Code');
});

test('admin: settings zurück auf open → register ohne Invite wieder ok', async () => {
  let r = await admin('/api/admin/settings', { method: 'POST', body: { registrationOpen: true } });
  assertEq(r.status, 200);
  r = await anon('/api/auth/register', { method: 'POST', body: { username: 'itest_open', password: 'passwort-123' } });
  assertEq(r.status, 200, 'wieder offen ohne Invite');
});

/* ---------- Social: Freunde, Nachrichten, Besuche, Bestenliste ---------- */

let socialUserId;   // itest_user (web)
let socialAdminId;  // itest_admin (admin)
let socialRequestId;

test('social: Freundschaftsanfrage — unbekannt → 404, selbst → 400', async () => {
  let r = await web('/api/social/requests', { method: 'POST', body: { username: 'gibt-es-nicht' } });
  assertEq(r.status, 404, 'unbekannt 404');
  r = await web('/api/social/requests', { method: 'POST', body: { username: 'itest_user' } });
  assertEq(r.status, 400, 'selbst 400');
  r = await web('/api/social/requests/abc/accept', { method: 'POST' });
  assertEq(r.status, 400, 'invalid id → 400 (nicht 500/NaN)');
  r = await web('/api/social/friends/abc', { method: 'DELETE' });
  assertEq(r.status, 400, 'invalid userId → 400 (nicht 500/NaN)');
});

test('social: Anfrage web→admin → pending; doppelt → 409; admin sieht incoming request', async () => {
  const me = await web('/api/me');
  socialUserId = me.json.user.id;
  const adm = await admin('/api/me');
  socialAdminId = adm.json.user.id;
  let r = await web('/api/social/requests', { method: 'POST', body: { username: 'itest_admin' } });
  assertEq(r.status, 200, 'anfrage ok ' + JSON.stringify(r.json));
  assert(r.json.pending === true, 'pending');
  r = await web('/api/social/requests', { method: 'POST', body: { username: 'itest_admin' } });
  assertEq(r.status, 409, 'doppelt 409');
  r = await admin('/api/social/requests');
  assertEq(r.status, 200, 'requests list');
  const req = r.json.requests.find((q) => q.from.userId === socialUserId);
  assert(req, 'incoming request von itest_user sichtbar');
  socialRequestId = req.id;
});

test('social: vor Freundschaft — Nachricht → 403, Besuch → 403', async () => {
  let r = await web('/api/social/messages', { method: 'POST', body: { toUserId: socialAdminId, body: 'hi' } });
  assertEq(r.status, 403, 'nicht-freund nachricht 403');
  r = await web('/api/social/visit/' + socialAdminId, { method: 'POST' });
  assertEq(r.status, 403, 'nicht-freund besuch 403');
});

test('social: admin nimmt an → beide friends list; gegenseitige Anfrage auto-accept', async () => {
  let r = await admin('/api/social/requests/' + socialRequestId + '/accept', { method: 'POST' });
  assertEq(r.status, 200, 'accept ok');
  r = await web('/api/social/friends');
  assert(r.json.friends.some((f) => f.userId === socialAdminId), 'web sieht admin als freund');
  r = await admin('/api/social/friends');
  assert(r.json.friends.some((f) => f.userId === socialUserId), 'admin sieht user als freund');
  // Gegenanfrage: admin anfragt web (pending existiert bereits accepted) -> 409 already friends
  r = await admin('/api/social/requests', { method: 'POST', body: { username: 'itest_user' } });
  assertEq(r.status, 409, 'bereits freunde → 409');
});

test('social: Nachricht friend→friend; inbox unread; GET messages markiert gelesen', async () => {
  let r = await web('/api/social/messages', { method: 'POST', body: { toUserId: socialAdminId, body: 'Hallo Admin! 👋' } });
  assertEq(r.status, 200, 'senden ok');
  assert(r.json.id > 0, 'id');
  r = await web('/api/social/messages', { method: 'POST', body: { toUserId: socialAdminId, body: '   ' } });
  assertEq(r.status, 400, 'leere nachricht 400');
  r = await admin('/api/social/inbox');
  const conv = r.json.conversations.find((c) => c.partner && c.partner.userId === socialUserId);
  assert(conv, 'admin hat konversation mit user');
  assertEq(conv.unread, 1, 'unread=1');
  assertEq(conv.lastBody, 'Hallo Admin! 👋', 'lastBody');
  r = await admin('/api/social/messages?with=' + socialUserId);
  assertEq(r.status, 200, 'lesen ok');
  assertEq(r.json.messages.length, 1, '1 nachricht');
  assertEq(r.json.markedRead, 1, '1 als gelesen markiert');
  r = await admin('/api/social/inbox');
  assertEq(r.json.conversations.find((c) => c.partner && c.partner.userId === socialUserId).unread, 0, 'danach unread=0');
  // messages ohne friend → 403
  r = await admin('/api/social/messages?with=' + socialUserId + 'x');
  assertEq(r.status, 400, 'ungültige with → 400');
});

test('social: leaderboard global + friends scope + limit', async () => {
  let r = await web('/api/social/leaderboard?scope=global');
  assertEq(r.status, 200, 'global 200');
  assert(r.json.leaderboard.some((e) => e.userId === socialUserId), 'global enthält itest_user');
  assert(r.json.leaderboard.every((e, i, a) => i === 0 || a[i - 1].rank === e.rank - 1), 'ranks lückenlos 1..n');
  r = await admin('/api/social/leaderboard?scope=friends');
  assert(r.json.leaderboard.some((e) => e.userId === socialUserId), 'friends-scope enthält freund');
  r = await web('/api/social/leaderboard?limit=1');
  assertEq(r.json.leaderboard.length, 1, 'limit=1');
  // nur whitelisted Felder veröffentlicht — keine sensiblen Keys
  const e0 = (await web('/api/social/leaderboard')).json.leaderboard[0];
  assert(e0.burnText === undefined && e0.moodLog === undefined && e0.ics === undefined, 'keine sensiblen Keys in der Bestenliste');
});

test('social: Besuch nach Freundschaft → ok + Profil; admin sieht Besucher', async () => {
  let r = await web('/api/social/visit/' + socialAdminId, { method: 'POST' });
  assertEq(r.status, 200, 'besuch ok');
  assert(r.json.visited && r.json.visited.userId === socialAdminId, 'visited profil');
  assert('companion' in r.json, 'companion im profil (ggf. null)');
  r = await admin('/api/social/visits');
  const v = r.json.visitors.find((x) => x.user && x.user.userId === socialUserId);
  assert(v, 'admin sieht besucher');
  assertEq(v.count, 1, 'count=1');
  r = await web('/api/social/visit/' + socialUserId, { method: 'POST' });
  assertEq(r.status, 400, 'sich selbst besuchen → 400');
});

test('social: Freundschaft entfernen → danach Nachricht/Besuch → 403', async () => {
  let r = await web('/api/social/friends/' + socialAdminId, { method: 'DELETE' });
  assertEq(r.status, 200, 'delete ok');
  r = await web('/api/social/friends');
  assert(!r.json.friends.some((f) => f.userId === socialAdminId), 'nicht mehr in liste');
  r = await web('/api/social/messages', { method: 'POST', body: { toUserId: socialAdminId, body: 'noch da?' } });
  assertEq(r.status, 403, 'nach delete 403');
  r = await web('/api/social/visit/' + socialAdminId, { method: 'POST' });
  assertEq(r.status, 403, 'besuch nach delete 403');
});

test('admin: users list + toggle-admin + delete (nicht sich selbst)', async () => {
  let r = await admin('/api/admin/users');
  assertEq(r.status, 200);
  const users = r.json.users;
  assert(users.some((u) => u.username === 'itest_user'), 'itest_user in der Liste');
  const target = users.find((u) => u.username === 'itest_open');
  assert(target, 'itest_open gefunden');
  r = await admin('/api/admin/users/' + target.id + '/toggle-admin', { method: 'POST', body: { isAdmin: true } });
  assertEq(r.status, 200, 'toggle-admin ok');
  r = await admin('/api/admin/users/' + target.id, { method: 'DELETE' });
  assertEq(r.status, 200, 'delete ok');
  r = await admin('/api/admin/users');
  assert(!r.json.users.some((u) => u.id === target.id), 'User ist weg');
  const me = await admin('/api/me');
  r = await admin('/api/admin/users/' + me.json.user.id + '/toggle-admin', { method: 'POST', body: { isAdmin: false } });
  assertEq(r.status, 400, 'eigenen Admin-Flag ändern → 400');
  r = await admin('/api/admin/users/' + me.json.user.id, { method: 'DELETE' });
  assertEq(r.status, 400, 'sich selbst löschen → 400');
});

(async () => {
  const started = await start({ port: 0, databaseUrl: process.env.DATABASE_URL });
  const server = started.server;
  const db = started.db;
  await db.query('TRUNCATE pairing_tokens, device_tokens, sync_state, users, invitations, settings, friendships, messages, visits RESTART IDENTITY CASCADE');
  base = 'http://127.0.0.1:' + server.address().port;
  web = client();
  anon = client();
  admin = client();
  adminReg = client();

  let passed = 0;
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log('  ✓ ' + t.name);
    } catch (e) {
      failures.push({ name: t.name, error: e.message });
      console.log('  ✗ ' + t.name + ' — ' + e.message);
    }
  }
  console.log('');
  console.log(passed + '/' + tests.length + ' Integrationstests bestanden');

  await new Promise((resolve) => server.close(resolve));
  await db.end();
  process.exit(failures.length > 0 ? 1 : 0);
})().catch((e) => {
  console.error('Integrationstest abgebrochen:', e);
  process.exit(1);
});
