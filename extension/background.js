/*
 * background.js — MV3 Background (Chrome/Edge: service_worker, Firefox: background.scripts).
 * Aufgaben: Care-Tick-Alarm (alle 5 Min), Reminder, Message-Hub, Persistenz, Pairing-Onboarding.
 *
 * Message-Hub (runtime.onMessage):
 *   { type: 'getState' } | { type: 'create', name, speciesId, color }
 *   { type: 'care', action } | { type: 'minigameResult', roundScores }
 *   { type: 'recordMood', mood }
 */
'use strict';

/* global importScripts, chrome */

// Libs als Classic Scripts laden (UMD setzt Globals auf self).
if (typeof importScripts === 'function') {
  importScripts(
    'lib/state.js',
    'lib/species.js',
    'lib/storage.js',
    'lib/reminders.js',
    'lib/minigame.js',
    'lib/burn.js',
    'lib/sync.js'
  );
}

const State = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyState;
const Species = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddySpecies;
const Storage = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyStorage;
const Reminders = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyReminders;
const Minigame = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyMinigame;
const Burn = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyBurn;
const Sync = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddySync;

const CARE_TICK_ALARM = 'care-tick';
const CARE_TICK_MINUTES = 5;
const PAIRING_PATH = '/extension/verbinden?t=';

/* ---------- Sync (Server) + Pairing ---------- */

async function getSettings() {
  return (await Storage.get(Storage.KEYS.settings)) || {};
}

function makeSyncClient(settings) {
  return Sync.createSyncClient({
    serverUrl: settings.serverUrl,
    getDeviceToken: async () => (await Storage.get(Storage.KEYS.settings) || {}).deviceToken,
  });
}

async function syncPush() {
  try {
    const settings = await getSettings();
    if (!settings.serverUrl || !settings.deviceToken) return;
    const companion = await getCompanion();
    if (!companion) return;
    const res = await makeSyncClient(settings).push(companion);
    if (res.ok) settings.lastSyncAt = res.updatedAt || Date.now();
    else settings.lastSyncError = res.error || ('HTTP ' + res.status);
    await Storage.set(Storage.KEYS.settings, settings);
  } catch (e) {
    console.error('syncPush failed:', e);
  }
}

async function syncPull() {
  try {
    const settings = await getSettings();
    if (!settings.serverUrl || !settings.deviceToken) return;
    const res = await makeSyncClient(settings).pull(settings.lastSyncAt || 0);
    if (res.ok && res.changed) {
      let companion = await getCompanion();
      companion = Sync.applyServerData(companion, res.data, Date.now());
      if (companion && companion.stats) companion.mood = State.moodFromStats(companion.stats);
      if (companion) await saveCompanion(companion);
      settings.lastSyncAt = res.updatedAt || Date.now();
      delete settings.lastSyncError;
      await Storage.set(Storage.KEYS.settings, settings);
    } else if (res.ok) {
      settings.lastSyncAt = res.updatedAt || settings.lastSyncAt;
      await Storage.set(Storage.KEYS.settings, settings);
    } else {
      settings.lastSyncError = res.error || ('HTTP ' + res.status);
      await Storage.set(Storage.KEYS.settings, settings);
    }
  } catch (e) {
    console.error('syncPull failed:', e);
  }
}

async function syncStatus() {
  const settings = await getSettings();
  return {
    ok: true,
    serverUrl: settings.serverUrl || null,
    paired: !!settings.deviceToken,
    lastSyncAt: settings.lastSyncAt || null,
    lastSyncError: settings.lastSyncError || null,
  };
}

// Pairing: one-time Token erzeugen, Tab zur Web-App oeffnen, dann poll bis Device-JWT geliefert.
async function startPairing() {
  const settings = await getSettings();
  if (!settings.serverUrl) return { ok: false, error: 'serverUrl fehlt (Optionen setzen)' };
  if (settings.deviceToken) return { ok: true, already: true };
  if (typeof fetch !== 'function') return { ok: false, error: 'fetch nicht verfuegbar' };
  const base = String(settings.serverUrl).replace(/\/+$/, '');
  // Token MUSS serverseitig registriert werden, sonst ist der Claim 410.
  const reg = await fetch(base + '/api/pairing/register', { method: 'POST' });
  const regJ = await reg.json();
  if (!reg.ok || !regJ.token) return { ok: false, error: 'pairing/register fehlgeschlagen: ' + (regJ.error || reg.status) };
  const token = regJ.token;
  chrome.tabs.create({ url: base + PAIRING_PATH + encodeURIComponent(token) });
  const delayMs = settings.pairingPollMs || 5000;
  const maxAttempts = settings.pairingMaxAttempts || 60;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, delayMs));
    try {
      const r = await fetch(base + '/api/pairing/poll?token=' + encodeURIComponent(token));
      if (r.status === 200) {
        const j = await r.json();
        settings.deviceToken = j.deviceToken;
        await Storage.set(Storage.KEYS.settings, settings);
        await syncPull(); // Companion vom Web uebernehmen
        return { ok: true };
      }
      if (r.status === 410) return { ok: false, error: 'Token bereits geliefert/abgelaufen' };
    } catch (e) {
      // Netzwerkfehler -> weiter pollen
    }
  }
  return { ok: false, error: 'Pairing-Timeout' };
}

async function getCompanion() {
  return Storage.get(Storage.KEYS.companion);
}

async function saveCompanion(companion) {
  await Storage.set(Storage.KEYS.companion, companion);
  return companion;
}

async function handleMessage(msg) {
  if (!msg || typeof msg.type !== 'string') return { ok: false, error: 'bad message' };

  switch (msg.type) {
    case 'getState': {
      return { ok: true, companion: await getCompanion() };
    }
    case 'create': {
      const species = Species.getSpecies(msg.speciesId);
      if (!species) return { ok: false, error: 'unknown species' };
      if (!Species.isValidColor(msg.speciesId, msg.color)) return { ok: false, error: 'unknown color' };
      const companion = State.createCompanion(msg.name, msg.speciesId, msg.color);
      await saveCompanion(companion);
      syncPush();
      return { ok: true, companion };
    }
    case 'care': {
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      State.care(companion, msg.action);
      await saveCompanion(companion);
      syncPush();
      return { ok: true, companion };
    }
    case 'minigameResult': {
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      const result = Minigame.finalize(msg.roundScores);
      State.addXp(companion, result.xp);
      companion.mood = State.moodFromStats(companion.stats);
      await saveCompanion(companion);
      syncPush();
      return { ok: true, result, companion };
    }
    case 'syncStatus': {
      return await syncStatus();
    }
    case 'syncNow': {
      await syncPull();
      await syncPush();
      return await syncStatus();
    }
    case 'pairNow': {
      startPairing(); // laeuft im Hintergrund (Poll-Loop)
      return { ok: true, started: true };
    }
    case 'recordMood': {
      const log = (await Storage.get(Storage.KEYS.moodLog)) || [];
      const next = Burn.recordMood(msg.mood, log);
      await Storage.set(Storage.KEYS.moodLog, next);
      return { ok: true, moodLogLength: next.length };
    }
    default:
      return { ok: false, error: 'unknown type: ' + msg.type };
  }
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    handleMessage(msg).then(sendResponse, (err) => {
      // z. B. unbekannte Care-Aktion: saubere Fehler-Antwort statt hängendem Port
      sendResponse({ ok: false, error: String((err && err.message) || err) });
    });
    return true; // async response
  });

  chrome.runtime.onInstalled.addListener((details) => {
    // Pairing-Onboarding: nur mit konfiguriertem serverUrl (sonst gaebe es ein
    // kaputtes Tab mit Platzhalter-URL).
    if (details.reason === 'install') {
      startPairing();
    }
    chrome.alarms.create(CARE_TICK_ALARM, { periodInMinutes: CARE_TICK_MINUTES });
    if (Reminders && chrome.alarms && chrome.notifications) {
      Storage.get(Storage.KEYS.settings).then((settings) => {
        Reminders.setupReminders(chrome.alarms, chrome.notifications, chrome.action, settings && settings.reminders);
      });
    }
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== CARE_TICK_ALARM) return;
    (async () => {
      const companion = await getCompanion();
      if (companion) {
        const species = Species.getSpecies(companion.speciesId);
        State.tick(companion, species);
        await saveCompanion(companion);
      }
      await syncPush();
      await syncPull();
    })();
  });
}
