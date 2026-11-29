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

const CARE_TICK_ALARM = 'care-tick';
const CARE_TICK_MINUTES = 5;
const PAIRING_PATH = '/extension/verbinden?t=';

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
      return { ok: true, companion };
    }
    case 'care': {
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      State.care(companion, msg.action);
      await saveCompanion(companion);
      return { ok: true, companion };
    }
    case 'minigameResult': {
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      const result = Minigame.finalize(msg.roundScores);
      State.addXp(companion, result.xp);
      companion.mood = State.moodFromStats(companion.stats);
      await saveCompanion(companion);
      return { ok: true, result, companion };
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
    // Pairing-Onboarding: one-time token an die Web-App — nur wenn in den Settings
    // ein serverUrl konfiguriert ist (sonst gaebe es ein kaputtes Tab mit Platzhalter).
    if (details.reason === 'install') {
      Storage.get(Storage.KEYS.settings).then((settings) => {
        const base = settings && settings.serverUrl;
        if (!base) return;
        const token = (typeof crypto !== 'undefined' && crypto.randomUUID)
          ? crypto.randomUUID()
          : String(Date.now()) + Math.random();
        chrome.tabs.create({ url: String(base).replace(/\/+$/, '') + PAIRING_PATH + encodeURIComponent(token) });
      });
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
      if (!companion) return;
      const species = Species.getSpecies(companion.speciesId);
      State.tick(companion, species);
      await saveCompanion(companion);
    })();
  });
}
