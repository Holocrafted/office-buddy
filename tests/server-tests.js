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
const invitations = require('../server/lib/invitations.js');
const settings = require('../server/lib/settings.js');
const social = require('../server/lib/social.js');
const chat = require('../server/lib/chat.js');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function assertEq(actual, expected, msg) {
  if (actual !== expected) throw new Error(msg + ' (expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual) + ')');
}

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

/* ---------- invitations (Einladungsmodell) ---------- */

test('invitations: Code-Format OB-XXXX-XXXX-XXXX, normalize case-/leerzeichen-/bindestrich-tolerant, Hash stabil', () => {
  const c = invitations.generateCode();
  assert(invitations.CODE_RE.test(invitations.normalizeCode(c)), 'generierter Code normalisiert valide: ' + c);
  assertEq(invitations.normalizeCode(' ob-' + c.slice(3).toLowerCase().replace(/-/g, ' ') + ' '), invitations.normalizeCode(c), 'normalize tolerant');
  assertEq(invitations.hashCode(c), invitations.hashCode(c.toLowerCase()), 'Hash case-insensitive');
  assert(invitations.hashCode(c) !== invitations.hashCode(invitations.generateCode()), 'verschiedene Codes -> verschiedene Hashes');
  assert(!invitations.CODE_RE.test(invitations.normalizeCode('OB-123')), 'zu kurzer Code invalid');
  assert(!invitations.CODE_RE.test(invitations.normalizeCode('XX-ABCD-EFGH-IJKL')), 'falsches Präfix invalid');
});

test('invitations: createInvitation — TTL/maxUses, isUsable (revoked/abgelaufen/aufgebraucht)', () => {
  const now = 5_000_000;
  const inv = invitations.createInvitation(now, { ttlMs: 3600 * 1000, maxUses: 2 });
  assertEq(inv.maxUses, 2, 'maxUses');
  assertEq(inv.expiresAt, now + 3600 * 1000, 'expiresAt = now + ttl');
  const unlimited = invitations.createInvitation(now, { ttlMs: null, maxUses: 0 });
  assertEq(unlimited.expiresAt, null, 'ttl null -> unbegrenzt');
  assertEq(unlimited.maxUses, 1, 'maxUses mindestens 1');
  const rec = { expires_at: inv.expiresAt, max_uses: inv.maxUses, used_count: 0, revoked: 0 };
  assert(invitations.isUsable(rec, now), 'frisch usable');
  assert(invitations.isUsable(rec, now + 3600 * 1000 - 1), 'gerade noch vor Ablauf usable');
  assert(!invitations.isUsable(rec, now + 3600 * 1000 + 1), 'nach Ablauf nicht usable');
  assert(!invitations.isUsable(Object.assign({}, rec, { revoked: 1 }), now), 'revoked nicht usable');
  assert(!invitations.isUsable(Object.assign({}, rec, { used_count: 2 }), now), 'aufgebraucht nicht usable');
  assert(invitations.isUsable(Object.assign({}, rec, { used_count: 1 }), now), 'noch 1 von 2 -> usable');
  assert(!invitations.isUsable(null, now), 'kein Record -> nicht usable');
  assert(!invitations.isUsable({ expires_at: null, max_uses: 1, used_count: 0, revoked: 0 }, now) === false, 'unbegrenzt usable');
});

/* ---------- settings (registration_open) ---------- */

test('settings: registration_open Default true, "false" sperrt, ENV-Seed REGISTRATION_OPEN', () => {
  assert(settings.isRegistrationOpen(null) === true, 'null -> Default offen');
  assert(settings.isRegistrationOpen(undefined) === true, 'undefined -> Default offen');
  assert(settings.isRegistrationOpen('true') === true, '"true" offen');
  assert(settings.isRegistrationOpen('false') === false, '"false" -> invite only');
  assertEq(settings.normalizeRegistrationOpen(true), 'true', 'normalize true');
  assertEq(settings.normalizeRegistrationOpen(false), 'false', 'normalize false');
  const old = process.env.REGISTRATION_OPEN;
  try {
    delete process.env.REGISTRATION_OPEN;
    assertEq(settings.envSeed(), null, 'ohne ENV kein Seed');
    process.env.REGISTRATION_OPEN = 'false';
    assertEq(settings.envSeed(), 'false', 'ENV false -> Seed false');
    process.env.REGISTRATION_OPEN = '1';
    assertEq(settings.envSeed(), 'true', 'ENV nicht-false -> true');
  } finally {
    if (old === undefined) delete process.env.REGISTRATION_OPEN; else process.env.REGISTRATION_OPEN = old;
  }
});

/* ---------- social (Freunde/Nachrichten/Bestenliste/Besuche — reine Helfer) ---------- */

test('social: pair kanonisch (a<b), otherUser, isPendingIncoming', () => {
  assertEq(JSON.stringify(social.pair(5, 2)), JSON.stringify([2, 5]), 'pair sortiert');
  assertEq(JSON.stringify(social.pair(2, 5)), JSON.stringify([2, 5]), 'pair idempotent');
  assertEq(social.otherUser({ user_a: 2, user_b: 5 }, 2), 5, 'otherUser a');
  assertEq(social.otherUser({ user_a: 2, user_b: 5 }, 5), 2, 'otherUser b');
  assert(social.isPendingIncoming({ status: 'pending', requested_by: 5 }, 2) === true, 'incoming für 2');
  assert(social.isPendingIncoming({ status: 'pending', requested_by: 2 }, 2) === false, 'eigene Anfrage nicht incoming');
  assert(social.isPendingIncoming({ status: 'accepted', requested_by: 5 }, 2) === false, 'accepted nicht incoming');
});

test('social: validateMessage — trim, 1..2000 Zeichen', () => {
  assert(social.validateMessage('  hallo  ').ok === true, 'ok');
  assertEq(social.validateMessage('  hallo  ').value, 'hallo', 'getrimmt');
  assert(social.validateMessage('').ok === false, 'leer abgelehnt');
  assert(social.validateMessage('   ').ok === false, 'whitespace abgelehnt');
  assert(social.validateMessage(null).ok === false, 'null abgelehnt');
  assert(social.validateMessage('x'.repeat(2000)).ok === true, '2000 ok');
  assert(social.validateMessage('x'.repeat(2001)).ok === false, '2001 abgelehnt');
  assertEq(social.MESSAGE_MAX, 2000, 'MESSAGE_MAX');
});

test('social: leaderboard — sortiert XP desc, Level desc, Name; rank + limit (default 20, max 100)', () => {
  const entries = [
    { userId: 1, name: 'B', xp: 100, level: 2 },
    { userId: 2, name: 'A', xp: 300, level: 1 },
    { userId: 3, name: 'C', xp: 300, level: 5 },
    { userId: 4, name: 'D', xp: 50, level: 9 },
  ];
  const lb = social.leaderboard(entries, 10);
  assertEq(lb.map((e) => e.userId).join(','), '3,2,1,4', 'XP desc, Level-Tiebreak (3 vor 2)');
  assertEq(lb[0].rank, 1, 'rank ab 1');
  assertEq(social.leaderboard(entries).length, 4, 'default limit reicht');
  const many = Array.from({ length: 150 }, (_, i) => ({ userId: i, xp: i }));
  assertEq(social.leaderboard(many).length, 20, 'default limit 20');
  assertEq(social.leaderboard(many, 500).length, 100, 'limit gedeckelt auf 100');
  assertEq(social.leaderboard(many, 5)[0].userId, 149, 'höchste XP zuerst');
});

test('social: visitStats — Aggregation pro Besucher, nur eigene Visits', () => {
  const rows = [
    { visitor: 2, owner: 1, created_at: 100 },
    { visitor: 2, owner: 1, created_at: 300 },
    { visitor: 3, owner: 1, created_at: 200 },
    { visitor: 2, owner: 9, created_at: 999 }, // anderer Owner -> ignorieren
  ];
  const stats = social.visitStats(rows, 1);
  assertEq(stats.length, 2, 'zwei Besucher');
  assertEq(stats[0].userId, 2, 'meiste/neueste zuerst');
  assertEq(stats[0].count, 2, 'count aggregiert');
  assertEq(stats[0].lastAt, 300, 'lastAt max');
});

/* ---------- chat (E2E-Relay-Validierung + Rate-Limit, reine Helfer) ---------- */

test('chat: validateEnvelope — nur {v:1, iv, ct} als base64 in Größenlimits', () => {
  assert(chat.validateEnvelope({ v: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJD' }).ok === true, 'valide ok');
  assertEq(chat.validateEnvelope({ v: 2, iv: 'AAAAAAAAAAAAAAAA', ct: 'QUJD' }).ok, false, 'v!=1 abgelehnt');
  assertEq(chat.validateEnvelope({ v: 1, iv: '!!!', ct: 'QUJD' }).ok, false, 'iv nicht base64');
  assertEq(chat.validateEnvelope({ v: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'x'.repeat(20000) }).ok, false, 'ct zu groß (>8192B)');
  assertEq(chat.validateEnvelope(null).ok, false, 'null abgelehnt');
  assertEq(chat.ENVELOPE_MAX_CT, 8192, 'CT-Limit');
});

test('chat: validatePublicJwk — nur EC P-256 mit x/y', () => {
  const good = { kty: 'EC', crv: 'P-256', x: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', y: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' };
  assert(chat.validatePublicJwk(good).ok === true, 'EC P-256 ok');
  assertEq(chat.validatePublicJwk({ kty: 'RSA', crv: 'P-256', x: 'AAAA', y: 'AAAA' }).ok, false, 'RSA abgelehnt');
  assertEq(chat.validatePublicJwk({ kty: 'EC', crv: 'P-384', x: 'AAAA', y: 'AAAA' }).ok, false, 'P-384 abgelehnt');
  assertEq(chat.validatePublicJwk({ kty: 'EC', crv: 'P-256', x: '!!', y: 'AAAA' }).ok, false, 'x nicht base64');
});

test('chat: makeRateLimiter — limit pro Fenster, retryAt', () => {
  const rl = chat.makeRateLimiter({ limit: 3, windowMs: 1000 });
  assert(rl(1, 0).ok === true, '1 ok');
  assert(rl(1, 100).ok === true, '2 ok');
  assert(rl(1, 200).ok === true, '3 ok');
  const r = rl(1, 300);
  assertEq(r.ok, false, '4 abgelehnt');
  assertEq(r.retryAt, 1000, 'retryAt = erstes hit + window');
  assert(rl(1, 1001).ok === true, 'nach Fenster wieder ok');
  assert(rl(2, 1001).ok === true, 'anderer User unabhängig');
});


test('social: isStickerPost — nur Emoji (≤12 Zeichen), Text gemischt nicht', () => {
  assert(social.isStickerPost('🔥') === true, 'einzelnes Emoji');
  assert(social.isStickerPost('❤️🎉🐾') === true, 'mehrere Emoji');
  assert(social.isStickerPost('🥕 ') === true, 'mit Leerzeichen');
  assert(social.isStickerPost('hi 🔥') === false, 'Text + Emoji = kein Sticker');
  assert(social.isStickerPost('hallo') === false, 'nur Text');
  assert(social.isStickerPost('') === false, 'leer');
  assert(social.isStickerPost('🔥'.repeat(13)) === false, 'zu lang (>12)');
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
