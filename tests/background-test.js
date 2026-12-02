/*
 * tests/background-test.js — testet den MV3-Background (background.js) in einer
 * simulierten Service-Worker-Umgebung (vm + chrome-/importScripts-Stubs):
 * Message-Hub (getState/create/care/minigameResult/recordMood), Care-Tick-Alarm,
 * onInstalled-Pairing (oeffnet nur mit konfiguriertem settings.serverUrl ein Tab —
 * Regression-Test gegen das alte kaputte Platzhalter-URL 'https://<server>/...').
 *
 * Aufruf: npm run test:background
 */
'use strict';

const vm = require('vm');
const fs = require('fs');
const path = require('path');

const EXT = path.join(__dirname, '..', 'extension');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function assert(cond, msg) { if (!cond) throw new Error('Assertion failed: ' + msg); }
function assertEq(a, b, msg) {
  if (a !== b) throw new Error('Assertion failed: ' + msg + ' (expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a) + ')');
}

const LIBS = ['lib/state.js', 'lib/species.js', 'lib/storage.js', 'lib/reminders.js', 'lib/notifications.js', 'lib/minigame.js', 'lib/burn.js', 'lib/sync.js', 'lib/calendar.js'];

function makeSandbox(opts) {
  const firefox = !!(opts && opts.firefox); // Firefox-Event-Page: KEIN importScripts, Libs via manifest.background.scripts
  const listeners = { message: [], installed: [], alarm: [] };
  const storageData = {};
  const sandbox = {
    console,
    setTimeout,
    crypto: require('crypto').webcrypto,
    __tabs: [],
    __listeners: listeners,
    __storage: storageData,
    __alarms: [],
    __notifications: [],
    chrome: {
      runtime: {
        onMessage: { addListener: (f) => listeners.message.push(f) },
        onInstalled: { addListener: (f) => listeners.installed.push(f) },
        getURL: (p) => 'chrome-extension://x/' + p,
        lastError: null,
      },
      alarms: { create: (name, opts) => (sandbox.__alarms.push({ name, opts })), onAlarm: { addListener: (f) => listeners.alarm.push(f) } },
      notifications: { create: (id, opts) => sandbox.__notifications.push({ id, opts }), onClicked: { addListener: (f) => { (sandbox.__notifClickListeners = sandbox.__notifClickListeners || []).push(f); } } },
      action: { openPopup: () => {} },
      tabs: { create: (o) => sandbox.__tabs.push(o.url) },
      storage: {
        local: {
          get: (keys, cb) => { const r = {}; for (const k of keys) if (k in storageData) r[k] = storageData[k]; cb(r); },
          set: (obj, cb) => { Object.assign(storageData, obj); if (cb) cb(); },
        },
      },
    },
  };
  if (!firefox) {
    sandbox.importScripts = (...files) => {
      for (const f of files) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), sandbox.__ctx, { filename: f });
    };
  }
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.__ctx = vm.createContext(sandbox);
  if (firefox) {
    for (const f of LIBS) vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), sandbox.__ctx, { filename: f });
  }
  vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8'), sandbox.__ctx, { filename: 'background.js' });
  sandbox.send = (msg) => new Promise((resolve) => {
    let done = false;
    for (const f of listeners.message) f(msg, {}, (res) => { done = true; resolve(res); });
    setTimeout(() => { if (!done) resolve({ __NO_RESPONSE: true }); }, 300);
  });
  sandbox.fireInstalled = (reason) => { for (const f of listeners.installed) f({ reason }); };
  sandbox.fireAlarm = (name) => { for (const f of listeners.alarm) f({ name }); };
  sandbox.sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  return sandbox;
}

test('background: Listener registriert (message/installed/alarm)', () => {
  const sb = makeSandbox();
  assertEq(sb.__listeners.message.length, 1, 'onMessage');
  assertEq(sb.__listeners.installed.length, 1, 'onInstalled');
  assertEq(sb.__listeners.alarm.length, 1, 'onAlarm');
});

test('background: getState ohne Companion -> null, kein Fehler; mit Companion -> inkl. anim + userStats', async () => {
  const sb = makeSandbox();
  const res = await sb.send({ type: 'getState' });
  assertEq(res.ok, true, 'ok');
  assertEq(res.companion, null, 'companion null');
  assert(res.userStats && res.userStats.hydration === 100, 'userStats Default angelegt');
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#5fd35f' });
  const res2 = await sb.send({ type: 'getState' });
  assertEq(typeof res2.companion.anim, 'string', 'companion.anim vorhanden: ' + res2.companion.anim);
  assert(['idle', 'happy', 'sleep', 'sit'].indexOf(res2.companion.anim) !== -1, 'anim ist ein Basis-Zustand');
  assertEq(res2.userStats.focus, 100, 'userStats in getState');
});

test('background: create schleim -> validiert Spezies + Farbe, speichert', async () => {
  const sb = makeSandbox();
  const bad1 = await sb.send({ type: 'create', name: 'X', speciesId: 'egal', color: '#5fd35f' });
  assertEq(bad1.ok, false, 'unbekannte Spezies abgelehnt');
  const bad2 = await sb.send({ type: 'create', name: 'X', speciesId: 'schleim', color: '#ff0000' });
  assertEq(bad2.ok, false, 'unbekannte Farbe abgelehnt');
  const ok = await sb.send({ type: 'create', name: 'Glibber', speciesId: 'schleim', color: '#5fd35f' });
  assertEq(ok.ok, true, 'create ok');
  assertEq(ok.companion.speciesId, 'schleim', 'speciesId');
  assertEq(ok.companion.mood, 'happy', 'mood happy');
  const st = await sb.send({ type: 'getState' });
  assertEq(st.companion.name, 'Glibber', 'persistiert');
});

test('background: care-Routing — feed/pet (Companion, canCare full/cooldown), drink/break (User-Stats)', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#3ecf8e' });
  // hunger startet bei 100 -> feed blockiert (full)
  const full = await sb.send({ type: 'care', action: 'feed' });
  assertEq(full.ok, false, 'feed bei vollem Hunger blockiert');
  assertEq(full.reason, 'full', 'Grund full');
  // Hunger senken (direkt im Storage) -> feed ok, Companion-Stat + XP + anim
  sb.__storage.companion.stats.hunger = 50;
  const feed = await sb.send({ type: 'care', action: 'feed' });
  assertEq(feed.ok, true, 'feed ok');
  assertEq(feed.anim, 'eat', 'Antwort enthält Care-Anim');
  let st = await sb.send({ type: 'getState' });
  assertEq(st.companion.stats.hunger, 80, 'feed +30');
  assertEq(st.companion.xp, 10, 'feed +10 XP');
  // pet zweimal schnell -> zweites Mal Cooldown
  sb.__storage.companion.stats.happiness = 50;
  const pet1 = await sb.send({ type: 'care', action: 'pet' });
  assertEq(pet1.ok, true, 'pet ok');
  const pet2 = await sb.send({ type: 'care', action: 'pet' });
  assertEq(pet2.ok, false, 'pet sofort wieder -> Cooldown');
  assertEq(pet2.reason, 'cooldown', 'Grund cooldown');
  assert(pet2.retryAt > Date.now(), 'retryAt in der Zukunft');
  // drink/break wirken auf User-Stats, geben Companion XP
  sb.__storage.userStats = { hydration: 40, focus: 40, updatedAt: 1 };
  const drink = await sb.send({ type: 'care', action: 'drink' });
  assertEq(drink.ok, true, 'drink ok');
  assertEq(drink.userStats.hydration, 70, 'drink +30 auf User-Stat');
  st = await sb.send({ type: 'getState' });
  assertEq(st.userStats.hydration, 70, 'userStats persistiert');
  assertEq(st.companion.xp, 20, 'drink +5 XP auf Companion (10 feed + 5 pet + 5 drink)');
  assertEq(st.companion.stats.hunger, 80, 'Companion-Stats unberührt von drink');
  const bad = await sb.send({ type: 'care', action: 'kuscheln' });
  assertEq(bad.ok, false, 'unbekannte Care-Aktion -> Fehler (kein Crash)');
});

test('background: minigameResult vergibt XP (+10% wenn Companion happy), recordMood loggt', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#4fc3f7' });
  // mood happy (Default) -> Bonus: round(42 * 1.1) = 46
  const mg = await sb.send({ type: 'minigameResult', roundScores: [800, 900, 700, 850, 950] });
  assertEq(mg.ok, true, 'minigame ok');
  assertEq(mg.result.xp, 46, 'XP 42 + 10% happy-Bonus = 46');
  let st = await sb.send({ type: 'getState' });
  assertEq(st.companion.xp, 46, 'XP uebernommen');
  // mood nicht happy -> kein Bonus
  sb.__storage.companion.mood = 'hungry';
  const mg2 = await sb.send({ type: 'minigameResult', roundScores: [800, 900, 700, 850, 950] });
  assertEq(mg2.result.xp, 42, 'ohne happy kein Bonus');
  const rm = await sb.send({ type: 'recordMood', mood: 'stressed' });
  assertEq(rm.ok, true, 'recordMood ok');
  assertEq(rm.moodLogLength, 1, 'moodLog Laenge 1');
});

test('background: gameResult (Minigames jump/battle/farm) vergibt XP + happy-Bonus + Best-Score in storage games', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'fuchs', color: '#e8833a' });
  // mood happy -> +10%: 100 -> 110
  const r1 = await sb.send({ type: 'gameResult', game: 'jump', xp: 100, score: 950 });
  assertEq(r1.ok, true, 'gameResult ok');
  assertEq(r1.xp, 110, 'happy-Bonus 110');
  assertEq(r1.best, 950, 'best score gespeichert');
  let st = await sb.send({ type: 'getState' });
  assertEq(st.companion.xp, 110, 'XP auf Companion');
  // best wird nur bei höherem Score aktualisiert
  const r2 = await sb.send({ type: 'gameResult', game: 'jump', xp: 10, score: 100 });
  assertEq(r2.best, 950, 'best bleibt 950');
  // mood nicht happy -> kein Bonus
  sb.__storage.companion.mood = 'hungry';
  const r3 = await sb.send({ type: 'gameResult', game: 'battle', xp: 50, score: 305 });
  assertEq(r3.xp, 50, 'kein Bonus ohne happy');
  // unbekanntes Spiel -> Fehler; xp wird gedeckelt
  const bad = await sb.send({ type: 'gameResult', game: 'schach', xp: 5 });
  assertEq(bad.ok, false, 'unbekanntes Spiel abgelehnt');
  const big = await sb.send({ type: 'gameResult', game: 'farm', xp: 99999, score: 2 });
  assertEq(big.xp, 1000, 'XP-Deckel 1000');
  const games = sb.__storage.games;
  assertEq(games.jump.plays, 2, 'plays gezählt');
  assertEq(games.battle.best, 305, 'battle best');
  assertEq(games.farm.best, 2, 'farm best = level als score');
});


test('background: Reminder-Timer konfigurierbar — onInstalled + settingsUpdated setzen Alarme neu', async () => {
  const sb = makeSandbox();
  sb.__storage.settings = { reminders: { drink: { periodInMinutes: 15 } } }; // break nicht gesetzt -> Default 90
  sb.fireInstalled('install');
  await sb.sleep(100);
  assert(sb.__alarms.some((a) => a.name === 'reminder:drink' && a.opts.periodInMinutes === 15), 'drink 15 aus settings');
  assert(sb.__alarms.some((a) => a.name === 'reminder:break' && a.opts.periodInMinutes === 90), 'break default 90 (nicht gesetzt)');
  // settingsUpdated: neue Werte sofort übernehmen
  sb.__storage.settings.reminders = { drink: { periodInMinutes: 30 }, break: { periodInMinutes: 45 } };
  const r = await sb.send({ type: 'settingsUpdated' });
  assertEq(r.ok, true, 'settingsUpdated ok');
  await sb.sleep(100);
  assert(sb.__alarms.some((a) => a.name === 'reminder:drink' && a.opts.periodInMinutes === 30), 'drink 30 nach settingsUpdated');
  assert(sb.__alarms.some((a) => a.name === 'reminder:break' && a.opts.periodInMinutes === 45), 'break 45 nach settingsUpdated');
});


test('background: gameResult mit meta.level speichert pro-Level-Best (max)', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#4fc3f7' });
  let r = await sb.send({ type: 'gameResult', game: 'jump', xp: 10, score: 3100, meta: { level: 1, score: 3100 } });
  assertEq(r.ok, true, 'ok');
  let g = sb.__storage.games.jump;
  assertEq(g.best, 3100, 'best gesamt');
  assertEq(g.levels['1'], 3100, 'level 1 best');
  // kleinerer Score fürs gleiche Level ändert nichts, größerer schon
  await sb.send({ type: 'gameResult', game: 'jump', xp: 5, score: 500, meta: { level: 1, score: 500 } });
  assertEq(sb.__storage.games.jump.levels['1'], 3100, 'kleinerer Level-Score ignoriert');
  await sb.send({ type: 'gameResult', game: 'jump', xp: 5, score: 9999, meta: { level: 1, score: 4200 } });
  assertEq(sb.__storage.games.jump.levels['1'], 4200, 'größerer Level-Score gewonnen');
  assertEq(sb.__storage.games.jump.best, 9999, 'best gesamt unabhängig');
});

test('background: granulare Benachrichtigungen — companionLow nur wenn enabled + Schwelle; calendar abschaltbar', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#4fc3f7' });
  // Companion-Stat niedrig + default enabled -> eine Notification beim care-tick
  sb.__storage.companion.stats.hunger = 10;
  sb.fireAlarm('care-tick');
  await sb.sleep(300);
  assert(sb.__notifications.some((n) => String(n.id).indexOf('low:hunger') === 0), 'low-hunger Notification');
  assert(sb.__notifications.find((n) => String(n.id).indexOf('low:hunger') === 0).opts.title.indexOf('Hunger') !== -1, 'Titel Hunger');
  assertEq(sb.__notifications.filter((n) => String(n.id).indexOf('low:') === 0).length, 1, 'nur einmal pro Stat (lowNotified)');
  // gleicher Tick nochmal -> keine erneute Notification
  sb.fireAlarm('care-tick');
  await sb.sleep(300);
  assertEq(sb.__notifications.filter((n) => String(n.id).indexOf('low:') === 0).length, 1, 'kein Duplikat');
  // deaktiviert -> gar keine
  const sb2 = makeSandbox();
  await sb2.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#4fc3f7' });
  sb2.__storage.companion.stats.hunger = 5;
  sb2.__storage.settings = { notifications: { companionLow: { enabled: false } } };
  sb2.fireAlarm('care-tick');
  await sb2.sleep(300);
  assertEq(sb2.__notifications.filter((n) => String(n.id).indexOf('low:') === 0).length, 0, 'deaktiviert -> keine low Notification');
  // Kalender-Benachrichtigung abschaltbar: manueller Termin in 10 min
  const sb3 = makeSandbox();
  await sb3.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#4fc3f7' });
  const soon = Date.now() + 10 * 60000;
  sb3.__storage.calendar = { manual: [{ uid: 'm1', summary: 'Test-Meeting', start: soon, end: soon + 3600000 }], imported: [], remote: [], notified: {} };
  sb3.__storage.settings = { notifications: { calendar: { enabled: false } } };
  sb3.fireAlarm('calendar-check');
  await sb3.sleep(300);
  assertEq(sb3.__notifications.length, 0, 'calendar disabled -> keine Notification');
  // enabled + minutesBefore=5 -> Termin in 10 min liegt außerhalb -> auch keine; minutesBefore=15 -> eine
  sb3.__storage.settings = { notifications: { calendar: { enabled: true, minutesBefore: 5 } } };
  sb3.fireAlarm('calendar-check');
  await sb3.sleep(300);
  assertEq(sb3.__notifications.length, 0, '5 min vorher: Termin in 10 min nicht drin');
  sb3.__storage.settings = { notifications: { calendar: { enabled: true, minutesBefore: 15 } } };
  sb3.__storage.calendar.notified = {};
  sb3.fireAlarm('calendar-check');
  await sb3.sleep(300);
  assertEq(sb3.__notifications.length, 1, '15 min vorher: eine Notification');
});

test('background: ein globaler notifications.onClicked-Listener öffnet das Popup (integriert)', async () => {
  const sb = makeSandbox();
  assertEq((sb.__notifClickListeners || []).length, 1, 'genau ein onClicked-Listener registriert');
});

test('background: care-tick-Alarm senkt Companion-Stats UND User-Stats (Decay)', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#b388ff' });
  sb.fireAlarm('care-tick');
  await sb.sleep(300);
  const st = await sb.send({ type: 'getState' });
  assertEq(st.companion.stats.hunger, 95, 'hunger 100-5');
  assertEq(st.companion.stats.happiness, 97, 'happiness 100-3');
  assertEq(st.userStats.hydration, 94, 'userStats.hydration 100-6');
  assertEq(st.userStats.focus, 96, 'userStats.focus 100-4');
});

test('background: onInstalled legt care-tick (5min) + calendar-check (15min) Alarme an', async () => {
  const sb = makeSandbox();
  sb.fireInstalled('install');
  await sb.sleep(50);
  assert(sb.__alarms.some((a) => a.name === 'care-tick' && a.opts.periodInMinutes === 5), 'care-tick 5min');
  assert(sb.__alarms.some((a) => a.name === 'calendar-check' && a.opts.periodInMinutes === 15), 'calendar-check 15min');
});

test('background: calendar-check lädt ICS-URL (remote) und benachrichtigt baldige Termine einmalig', async () => {
  const sb = makeSandbox();
  const now = Date.now();
  const soonStart = new Date(now + 10 * 60000);
  const pad = (n) => ('0' + n).slice(-2);
  const icsDate = (d) => d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:cal-1@test',
    'SUMMARY:Team-Meeting',
    'DTSTART:' + icsDate(soonStart),
    'DTEND:' + icsDate(new Date(soonStart.getTime() + 1800000)),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  sb.fetch = async (url) => {
    if (String(url).indexOf('calendar.example') !== -1) {
      return { ok: true, status: 200, text: async () => ics, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, changed: false }) };
  };
  sb.__storage.settings = { serverUrl: 'https://ob.example.com', calendarIcsUrl: 'https://calendar.example/cal.ics' };
  sb.fireAlarm('calendar-check');
  await sb.sleep(200);
  const cal = sb.__storage.calendar;
  assert(cal && cal.remote.length === 1, 'remote-Event aus ICS geladen');
  assertEq(cal.remote[0].summary, 'Team-Meeting', 'ICS-Event geparst');
  assert(cal.notified['cal-1@test'], 'Benachrichtigung als notified markiert');
  assertEq(sb.__notifications.length, 1, 'eine Notification');
  assert(sb.__notifications[0].opts.title.indexOf('Team-Meeting') !== -1, 'Titel enthält Termin');
  // zweiter Lauf: keine Doppel-Notification
  sb.fireAlarm('calendar-check');
  await sb.sleep(200);
  assertEq(sb.__notifications.length, 1, 'keine erneute Notification für dasselbe Event');
});

test('background: calendar-check ohne ICS-URL -> keine Fehler, manuelle Termine benachrichtigen', async () => {
  const sb = makeSandbox();
  const now = Date.now();
  sb.__storage.calendar = {
    manual: [{ uid: 'm1', summary: 'Mittagessen', start: now + 5 * 60000, end: null, source: 'manual' }],
    imported: [], remote: [], notified: {},
  };
  let called = 0;
  sb.fetch = async () => { called++; return { ok: true, status: 200, json: async () => ({ ok: true, changed: false }) }; };
  sb.fireAlarm('calendar-check');
  await sb.sleep(200);
  assertEq(sb.__notifications.length, 1, 'manueller Termin benachrichtigt');
  assert(sb.__notifications[0].opts.title.indexOf('Mittagessen') !== -1, 'Titel');
  assert(sb.__storage.calendar.notified.m1, 'notified markiert');
});

test('background: onInstalled ohne serverUrl oeffnet KEIN Tab (kein https://<server>/...)', async () => {
  const sb = makeSandbox();
  sb.fireInstalled('install');
  await sb.sleep(300);
  assertEq(sb.__tabs.length, 0, 'kein Tab ohne serverUrl');
  for (const u of sb.__tabs) assert(u.indexOf('<server>') === -1, 'kein Platzhalter-URL');
});

test('background: onInstalled mit serverUrl registriert Token serverseitig UND oeffnet Tab damit', async () => {
  const sb = makeSandbox();
  const calls = [];
  sb.fetch = async (url, opts) => {
    calls.push({ url: String(url), method: (opts && opts.method) || 'GET' });
    if (String(url).indexOf('/api/pairing/register') !== -1) {
      return { ok: true, status: 200, json: async () => ({ ok: true, token: 'reg-token-123', expiresAt: 1 }) };
    }
    return { ok: true, status: 202, json: async () => ({ ok: false, pending: true }) };
  };
  sb.__storage.settings = { serverUrl: 'https://officebuddy.example.com/', pairingPollMs: 1, pairingMaxAttempts: 2 };
  sb.fireInstalled('install');
  await sb.sleep(100);
  assert(calls.some((c) => c.url.indexOf('/api/pairing/register') !== -1 && c.method === 'POST'), 'POST /api/pairing/register VOR dem Tab (sonst Claim 410)');
  assertEq(sb.__tabs.length, 1, 'genau ein Tab');
  assert(/^https:\/\/officebuddy\.example\.com\/extension\/verbinden\?t=reg-token-123$/.test(sb.__tabs[0]), 'Tab-URL mit server-registriertem Token: ' + sb.__tabs[0]);
});

test('background: Pairing — Poll liefert Device-JWT, wird gespeichert, Companion wird gepullt', async () => {
  const sb = makeSandbox();
  sb.fetch = async (url) => {
    if (String(url).indexOf('/api/pairing/register') !== -1) {
      return { ok: true, status: 200, json: async () => ({ ok: true, token: 'reg-token-xyz' }) };
    }
    if (String(url).indexOf('/api/pairing/poll') !== -1) {
      return { ok: true, status: 200, json: async () => ({ ok: true, deviceToken: 'jwt.abc.def' }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, changed: true, updatedAt: 222, data: { name: 'WebBuddy', speciesId: 'katze', color: '#9aa3b8', level: 3, xp: 150, stats: { hunger: 80, happiness: 60 }, userStats: { hydration: 50, focus: 40 } } }) };
  };
  sb.__storage.settings = { serverUrl: 'https://ob.example.com', pairingPollMs: 1, pairingMaxAttempts: 5 };
  sb.fireInstalled('install');
  await sb.sleep(150);
  assertEq(sb.__tabs.length, 1, 'Pairing-Tab geoeffnet');
  assert(/\/extension\/verbinden\?t=reg-token-xyz/.test(sb.__tabs[0]), 'Tab-URL mit registriertem Token');
  assertEq(sb.__storage.settings.deviceToken, 'jwt.abc.def', 'deviceToken gespeichert');
  const st = await sb.send({ type: 'getState' });
  assert(st.companion && st.companion.name === 'WebBuddy', 'Web-Companion nach Pairing adoptiert: ' + JSON.stringify(st.companion && st.companion.name));
  assertEq(st.companion.speciesId, 'katze', 'speciesId übernommen');
  assertEq(st.companion.stats.hunger, 80, 'Stats v2 uebernommen');
  assertEq(st.companion.userStats, undefined, 'userStats nicht am Companion kleben');
  assertEq(st.userStats.hydration, 50, 'userStats im eigenen Storage-Key');
  assertEq(st.userStats.focus, 40, 'userStats.focus');
});

test('background: Sync — care triggert Push (Bearer + Whitelist-Body), wenn gepairt', async () => {
  const sb = makeSandbox();
  const calls = [];
  sb.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts });
    return { ok: true, status: 200, json: async () => ({ ok: true, updatedAt: 111, changed: false }) };
  };
  sb.__storage.settings = { serverUrl: 'https://ob.example.com', deviceToken: 'tok' };
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#5fd35f' });
  await sb.sleep(30);
  await sb.send({ type: 'care', action: 'drink' });
  await sb.sleep(30);
  const post = calls.find((c) => c.url.indexOf('/api/sync') !== -1 && c.opts && c.opts.method === 'POST');
  assert(post, 'POST /api/sync wurde gesendet');
  assertEq(post.opts.headers.Authorization, 'Bearer tok', 'Bearer-Token');
  const body = JSON.parse(post.opts.body);
  assertEq(body.speciesId, 'schleim', 'speciesId im Body');
  assertEq(body.stats.hunger, 100, 'Stats v2 im Body');
  assert(body.userStats && body.userStats.hydration === 100, 'userStats im Body (Whitelist-Key)');
  assert(body.mood === undefined && body.createdAt === undefined && body.calendar === undefined, 'nur whitelisted Keys im Body');
});

test('background: Sync — care-tick pullt und adoptiert Web-Companion (GET since=)', async () => {
  const sb = makeSandbox();
  const calls = [];
  sb.fetch = async (url, opts) => {
    calls.push(String(url));
    if (!opts || !opts.method) {
      return { ok: true, status: 200, json: async () => ({ ok: true, changed: true, updatedAt: 222, data: { name: 'WebBuddy', speciesId: 'fuchs', color: '#e8833a', level: 2, xp: 60, stats: { hunger: 80, happiness: 60 }, userStats: { hydration: 70, focus: 60 } } }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, updatedAt: 222 }) };
  };
  sb.__storage.settings = { serverUrl: 'https://ob.example.com', deviceToken: 'tok' };
  sb.fireAlarm('care-tick');
  await sb.sleep(80);
  const st = await sb.send({ type: 'getState' });
  assert(st.companion && st.companion.name === 'WebBuddy', 'adoptiert: ' + JSON.stringify(st.companion && st.companion.name));
  assertEq(st.companion.speciesId, 'fuchs', 'speciesId');
  assertEq(st.companion.stats.hunger, 80, 'Stats v2 vom Server');
  assertEq(st.userStats.hydration, 70, 'userStats vom Server in eigenen Key');
  assert(calls.some((u) => u.indexOf('/api/sync?since=') !== -1), 'GET mit since-Param');
});

test('background: Sync — ohne serverUrl/deviceToken wird NICHT gesendet', async () => {
  const sb = makeSandbox();
  let called = 0;
  sb.fetch = async () => { called++; return { ok: true, status: 200, json: async () => ({}) }; };
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#5fd35f' });
  await sb.send({ type: 'care', action: 'drink' });
  sb.fireAlarm('care-tick');
  await sb.sleep(80);
  assertEq(called, 0, 'kein fetch ohne Konfiguration');
});

test('background: Firefox-Stil (Libs via manifest.background.scripts, KEIN importScripts) -> Hub funktioniert', async () => {
  // Regression: in Firefox-Event-Pages ist importScripts undefined — ohne die
  // Manifest-Scripts war OfficeBuddySpecies undefined ("can't access property getSpecies")
  const sb = makeSandbox({ firefox: true });
  assertEq(typeof sb.importScripts, 'undefined', 'kein importScripts in Firefox');
  const res = await sb.send({ type: 'create', name: 'FF', speciesId: 'schleim', color: '#5fd35f' });
  assertEq(res.ok, true, 'create ok ohne importScripts');
  const st = await sb.send({ type: 'getState' });
  assertEq(st.companion.name, 'FF', 'persistiert');
  const care = await sb.send({ type: 'care', action: 'drink' });
  assertEq(care.ok, true, 'care ok');
});

(async () => {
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
  console.log(passed + '/' + tests.length + ' Background-Tests bestanden');
  if (failures.length > 0) process.exit(1);
})();
