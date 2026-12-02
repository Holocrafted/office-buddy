/*
 * scripts/smoke-test.js — End-to-End-Smoke-Test gegen einen laufenden Server.
 * Nutzt AUTH_MODE=local (interne Benutzerverwaltung), kein Authentik nötig.
 *
 * Aufruf:  node scripts/smoke-test.js            (BASE=http://localhost:3000)
 *          BASE=https://office-buddy.example.com node scripts/smoke-test.js
 */
'use strict';

const BASE = (process.env.BASE || 'http://localhost:3000').replace(/\/$/, '');
let cookie = '';
let passed = 0;
let failed = 0;

function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}

async function req(path, { method = 'GET', body, auth } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;
  if (auth) headers['Authorization'] = 'Bearer ' + auth;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let json = null;
  try { json = await res.json(); } catch (e) { /* leer */ }
  return { status: res.status, json };
}

(async () => {
  const user = 'smoke_' + Math.random().toString(36).slice(2, 8);
  const pw = 'test-passwort-123';

  let r = await req('/health');
  check('GET /health → 200 ok', r.status === 200 && r.json.ok === true, 'status ' + r.status);

  r = await req('/api/auth/register', { method: 'POST', body: { username: user, password: pw } });
  check('POST /api/auth/register → ok (Argon2id)', r.status === 200 && r.json.ok === true, JSON.stringify(r.json));

  r = await req('/api/auth/login', { method: 'POST', body: { username: user, password: 'falsch' } });
  check('POST /api/auth/login falsches Passwort → 401', r.status === 401, 'status ' + r.status);

  r = await req('/api/auth/login', { method: 'POST', body: { username: user, password: pw } });
  check('POST /api/auth/login → ok + Session-Cookie', r.status === 200 && r.json.ok === true && cookie !== '', 'status ' + r.status);

  r = await req('/api/pairing/register', { method: 'POST' });
  check('POST /api/pairing/register → one-time Token', r.status === 200 && r.json.token, JSON.stringify(r.json));
  const token = r.json.token;

  r = await req('/api/pairing/claim', { method: 'POST', body: { token } });
  check('POST /api/pairing/claim (mit Session) → ok', r.status === 200 && r.json.ok === true, 'status ' + r.status);

  r = await req('/api/pairing/claim', { method: 'POST', body: { token } });
  check('zweiter Claim → 410 (einmalig)', r.status === 410, 'status ' + r.status);

  r = await req('/api/pairing/poll?token=' + token);
  check('GET /api/pairing/poll → Device-JWT', r.status === 200 && r.json.deviceToken, 'status ' + r.status);
  const deviceToken = r.json.deviceToken;

  r = await req('/api/pairing/poll?token=' + token);
  check('zweite Poll → 410 (einmalige Lieferung)', r.status === 410, 'status ' + r.status);

  const payload = { name: 'Momo', speciesId: 'fuchs', color: '#e8833a', level: 2, xp: 60, stats: { hunger: 80, happiness: 60 }, userStats: { hydration: 90, focus: 70 } };
  r = await req('/api/sync', { method: 'POST', body: payload, auth: deviceToken });
  check('POST /api/sync (Whitelist-Payload) → ok', r.status === 200 && r.json.ok === true, 'status ' + r.status);
  const updatedAt = r.json.updatedAt;

  r = await req('/api/sync', { method: 'POST', body: Object.assign({}, payload, { moodLog: [{ mood: 'sad' }], burnText: ' geheim ' }), auth: deviceToken });
  check('POST /api/sync mit moodLog/burnText → 422 abgelehnt', r.status === 422, 'status ' + r.status);

  r = await req('/api/sync?since=0', { auth: deviceToken });
  check('GET /api/sync?since=0 → Daten zurück', r.status === 200 && r.json.changed === true && r.json.data.name === 'Momo', JSON.stringify(r.json).slice(0, 120));

  r = await req('/api/sync?since=' + updatedAt, { auth: deviceToken });
  check('GET /api/sync?since=updatedAt → changed:false', r.status === 200 && r.json.changed === false, 'status ' + r.status);

  r = await req('/api/sync', { method: 'POST', body: payload });
  check('POST /api/sync ohne Bearer → 401', r.status === 401, 'status ' + r.status);

  r = await req('/api/devices');
  check('GET /api/devices (Session) → 1 Gerät', r.status === 200 && r.json.devices.length === 1, JSON.stringify(r.json).slice(0, 120));
  const jti = r.json.devices[0].jti;

  r = await req('/api/devices/revoke', { method: 'POST', body: { jti } });
  check('POST /api/devices/revoke → ok', r.status === 200 && r.json.ok === true, 'status ' + r.status);

  r = await req('/api/sync?since=0', { auth: deviceToken });
  check('GET /api/sync nach Widerruf → 401 revoked', r.status === 401, 'status ' + r.status);

  console.log('');
  console.log(passed + ' bestanden, ' + failed + ' fehlgeschlagen');
  process.exit(failed === 0 ? 0 : 1);
})().catch((e) => { console.error('Smoke-Test abgebrochen:', e.message); process.exit(1); });
