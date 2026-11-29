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
    return { status: res.status, json, location: res.headers.get('location') };
  };
}

let web;
let anon;
let deviceTokenValue;
let syncUpdatedAt;

test('GET /health → 200 ok, AUTH_MODE=local', async () => {
  const r = await anon('/health');
  assertEq(r.status, 200, 'status');
  assert(r.json.ok === true, 'ok');
  assertEq(r.json.authMode, 'local', 'authMode');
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

test('POST /api/sync Whitelist-Payload → ok', async () => {
  const payload = { name: 'Momo', speciesId: 'wolke', color: '#bcd6f7', level: 2, xp: 60, stats: { hydration: 80, focus: 90, energy: 70, happiness: 60 } };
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

(async () => {
  const started = await start({ port: 0, databaseUrl: process.env.DATABASE_URL });
  const server = started.server;
  const db = started.db;
  await db.query('TRUNCATE pairing_tokens, device_tokens, sync_state, users RESTART IDENTITY CASCADE');
  base = 'http://127.0.0.1:' + server.address().port;
  web = client();
  anon = client();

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
