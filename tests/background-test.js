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

const LIBS = ['lib/state.js', 'lib/species.js', 'lib/storage.js', 'lib/reminders.js', 'lib/minigame.js', 'lib/burn.js', 'lib/sync.js'];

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
    chrome: {
      runtime: {
        onMessage: { addListener: (f) => listeners.message.push(f) },
        onInstalled: { addListener: (f) => listeners.installed.push(f) },
        getURL: (p) => 'chrome-extension://x/' + p,
        lastError: null,
      },
      alarms: { create: () => {}, onAlarm: { addListener: (f) => listeners.alarm.push(f) } },
      notifications: { create: () => {}, onClicked: { addListener: () => {} } },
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

test('background: getState ohne Companion -> null, kein Fehler', async () => {
  const sb = makeSandbox();
  const res = await sb.send({ type: 'getState' });
  assertEq(res.ok, true, 'ok');
  assertEq(res.companion, null, 'companion null');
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

test('background: care drink/break/pet aendern Stats + XP', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#3ecf8e' });
  await sb.send({ type: 'care', action: 'drink' });
  let st = await sb.send({ type: 'getState' });
  assertEq(st.companion.xp, 10, 'drink +10 XP');
  assertEq(st.companion.stats.hydration, 100, 'hydration clamp 100');
  const bad = await sb.send({ type: 'care', action: 'kuscheln' });
  assertEq(bad.ok, false, 'unbekannte Care-Aktion -> Fehler (kein Crash)');
});

test('background: minigameResult vergibt XP, recordMood loggt', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#4fc3f7' });
  const mg = await sb.send({ type: 'minigameResult', roundScores: [800, 900, 700, 850, 950] });
  assertEq(mg.ok, true, 'minigame ok');
  assertEq(mg.result.xp, 42, 'XP 42');
  const st = await sb.send({ type: 'getState' });
  assertEq(st.companion.xp, 42, 'XP uebernommen');
  const rm = await sb.send({ type: 'recordMood', mood: 'stressed' });
  assertEq(rm.ok, true, 'recordMood ok');
  assertEq(rm.moodLogLength, 1, 'moodLog Laenge 1');
});

test('background: care-tick-Alarm senkt Stats (Decay)', async () => {
  const sb = makeSandbox();
  await sb.send({ type: 'create', name: 'G', speciesId: 'schleim', color: '#b388ff' });
  sb.fireAlarm('care-tick');
  await sb.sleep(300);
  const st = await sb.send({ type: 'getState' });
  assertEq(st.companion.stats.hydration, 92, 'hydration 100-8');
  assertEq(st.companion.stats.happiness, 97, 'happiness 100-3');
});

test('background: onInstalled ohne serverUrl oeffnet KEIN Tab (kein https://<server>/...)', async () => {
  const sb = makeSandbox();
  sb.fireInstalled('install');
  await sb.sleep(300);
  assertEq(sb.__tabs.length, 0, 'kein Tab ohne serverUrl');
  for (const u of sb.__tabs) assert(u.indexOf('<server>') === -1, 'kein Platzhalter-URL');
});

test('background: onInstalled mit settings.serverUrl oeffnet Pairing-Tab mit Token', async () => {
  const sb = makeSandbox();
  sb.__storage.settings = { serverUrl: 'https://officebuddy.example.com/' };
  sb.fireInstalled('install');
  await sb.sleep(300);
  assertEq(sb.__tabs.length, 1, 'genau ein Tab');
  assert(/^https:\/\/officebuddy\.example\.com\/extension\/verbinden\?t=.+/.test(sb.__tabs[0]), 'Pairing-URL korrekt: ' + sb.__tabs[0]);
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
