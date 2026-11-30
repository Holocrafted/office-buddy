/*
 * tests/server-tests.js — Phase-2-Server-Tests (npm run test:server).
 * Reine Lib-Module: whitelist, pairing, deviceToken.
 */
'use strict';

const whitelist = require('../server/lib/whitelist.js');
const pairing = require('../server/lib/pairing.js');
const deviceToken = require('../server/lib/deviceToken.js');
const password = require('../server/lib/password.js');
const species = require('../server/lib/species.js');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function assert(cond, msg) { if (!cond) throw new Error(msg); }

/* ---------- whitelist ---------- */

test('whitelist: nur whitelistete Keys passieren (7 inkl. userStats)', () => {
  const v = whitelist.validateSyncPayload({
    name: 'Momo', speciesId: 'fuchs', color: '#e8833a', level: 3, xp: 150,
    stats: { hunger: 80, happiness: 60 },
    userStats: { hydration: 90, focus: 70 },
  });
  assert(v.ok, 'valider Payload ok');
  assert(whitelist.SYNC_WHITELIST.length === 7, 'Whitelist hat 7 Keys');
  assert(JSON.stringify(Object.keys(v.filtered).sort()) === JSON.stringify(whitelist.SYNC_WHITELIST.slice().sort()), 'genau die 7 Keys');
  assert(v.filtered.userStats.hydration === 90, 'userStats passiert');
});

test('whitelist: moodLog / burn / ics / calendar / reminders werden abgelehnt', () => {
  const v = whitelist.validateSyncPayload({ name: 'x', xp: 1, moodLog: [{}], burnText: ' geheim ', ics: 'x', calendar: { manual: [] }, reminders: {} });
  assert(!v.ok, 'muss ablehnen');
  assert(JSON.stringify(v.rejected.sort()) === JSON.stringify(['burnText', 'calendar', 'ics', 'moodLog', 'reminders']), 'rejected listet verbotene Keys');
  assert(v.filtered.moodLog === undefined && v.filtered.burnText === undefined && v.filtered.calendar === undefined, 'verbotene Keys nicht im gefilterten Objekt');
});

/* ---------- pairing ---------- */

test('pairing: Token ist 5 Min gültig und einmalig claimbar', () => {
  const t0 = 1_000_000;
  const p = pairing.createPairingToken(t0);
  assert(pairing.TTL_MS === 5 * 60 * 1000, 'TTL = 5 Min');
  assert(pairing.isClaimable(p, t0 + 1000), 'sofort claimbar');
  assert(pairing.claim(p, t0 + 1000) !== null, 'erster Claim ok');
  assert(pairing.claim(p, t0 + 2000) === null, 'zweiter Claim abgelehnt (einmalig)');
  assert(!pairing.isClaimable(p, t0 + pairing.TTL_MS + 1), 'nach 5 Min abgelaufen');
});

test('pairing: Device-Token wird genau einmal ausgeliefert', () => {
  const t0 = 2_000_000;
  const p = pairing.createPairingToken(t0);
  pairing.claim(p, t0 + 10);
  assert(!pairing.isDeliverable(p, t0 + 20) === false, 'nach Claim deliverable');
  assert(pairing.isDeliverable(p, t0 + 20), 'deliverable nach claim');
  assert(pairing.markDelivered(p, t0 + 30) !== null, 'erste Lieferung ok');
  assert(pairing.markDelivered(p, t0 + 40) === null, 'zweite Lieferung abgelehnt');
});

/* ---------- deviceToken ---------- */

test('deviceToken: sign/verify Roundtrip mit Scope sync', () => {
  const secret = 'test-secret';
  const now = Date.now();
  const issued = deviceToken.issueToken(42, secret, now);
  const v = deviceToken.verifyToken(issued.token, secret, now + 1000);
  assert(v.ok, 'verify ok');
  assert(v.userId === '42', 'sub = userId');
  assert(v.jti === issued.jti, 'jti stimmt');
});

test('deviceToken: falsches Secret / abgelaufen / revoked werden abgelehnt', () => {
  const secret = 's1';
  const now = Date.now();
  const issued = deviceToken.issueToken(7, secret, now);
  assert(!deviceToken.verifyToken(issued.token, 'anderes-secret', now).ok, 'falsches Secret abgelehnt');
  assert(!deviceToken.verifyToken(issued.token, secret, now + 31 * 24 * 3600 * 1000).ok, 'abgelaufen abgelehnt');
  assert(!deviceToken.verifyToken(issued.token, secret, now, [issued.jti]).ok, 'revoked abgelehnt');
  assert(!deviceToken.verifyToken('a.b.c', secret, now).ok, 'malformed abgelehnt');
});

/* ---------- password (interne Benutzerverwaltung, Argon2id) ---------- */

test('password: Argon2id-Hash verifizieren, falsches Passwort abgelehnt', async () => {
  const hash = await password.hashPassword('geheimes-passwort-123');
  assert(hash.indexOf('$argon2id$') === 0, 'Hash ist Argon2id-Format, war: ' + hash.slice(0, 20));
  assert(await password.verifyPassword(hash, 'geheimes-passwort-123'), 'richtiges Passwort ok');
  assert(!(await password.verifyPassword(hash, 'falsch')) , 'falsches Passwort abgelehnt');
});

test('password: zu kurzes Passwort wird abgelehnt', async () => {
  let threw = false;
  try { await password.hashPassword('kurz'); } catch (e) { threw = true; }
  assert(threw, 'hashPassword(<8 Zeichen) muss werfen');
});

/* ---------- species (serverseitige Validierung fürs Web-Setup) ---------- */

test('species: listSpecies — schleim erste Spezies, 4 Spezies mit je 4 Farben', () => {
  const list = species.listSpecies();
  assert(list.length === 4, '4 Spezies');
  assert(list[0].id === 'schleim', 'schleim zuerst');
  for (const s of list) assert(s.colors.length === 4, s.id + ': 4 Farben');
});

test('species: validateCompanionProfile — valide ok, sonst abgelehnt', () => {
  const ok = species.validateCompanionProfile({ name: 'Glibber', speciesId: 'schleim', color: '#5fd35f' });
  assert(ok.ok === true, 'valide ok');
  assert(ok.value.name === 'Glibber' && ok.value.speciesId === 'schleim' && ok.value.color === '#5fd35f', 'Werte übernommen');
  assert(species.validateCompanionProfile({ name: '', speciesId: 'schleim', color: '#5fd35f' }).ok === false, 'leerer Name abgelehnt');
  assert(species.validateCompanionProfile({ name: 'x'.repeat(25), speciesId: 'schleim', color: '#5fd35f' }).ok === false, 'Name > 24 abgelehnt');
  assert(species.validateCompanionProfile({ name: 'X', speciesId: 'egal', color: '#5fd35f' }).ok === false, 'unbekannte Spezies abgelehnt');
  assert(species.validateCompanionProfile({ name: 'X', speciesId: 'schleim', color: '#ff0000' }).ok === false, 'unbekannte Farbe abgelehnt');
  assert(species.validateCompanionProfile(null).ok === false, 'null abgelehnt');
});

/* ---------- Runner ---------- */

(async () => {
  let passed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log('  ✓ ' + t.name);
    } catch (e) {
      console.log('  ✗ ' + t.name + ' — ' + e.message);
      process.exitCode = 1;
    }
  }
  console.log('');
  console.log(passed + '/' + tests.length + ' Server-Tests bestanden');
  if (passed !== tests.length) process.exit(1);
})();
