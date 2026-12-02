/*
 * background.js — MV3 Background (Chrome/Edge: service_worker, Firefox: background.scripts).
 * Aufgaben: Care-Tick-Alarm (alle 5 Min, Companion + User-Stats), Reminder, Kalender-Check
 * (alle 15 Min: ICS-URL laden + Benachrichtigungen), Message-Hub, Persistenz, Pairing.
 *
 * Message-Hub (runtime.onMessage):
 *   { type: 'getState' } → { ok, companion (inkl. anim), userStats }
 *   { type: 'create', name, speciesId, color }
 *   { type: 'care', action } → feed|pet (Companion, mit canCare full/cooldown) | drink|break (User-Stats)
 *   { type: 'minigameResult', roundScores } (+10% XP wenn der Companion gerade happy ist)
 *   { type: 'recordMood', mood } | { type: 'syncStatus' } | { type: 'syncNow' } | { type: 'pairNow' }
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
    'lib/notifications.js',
    'lib/minigame.js',
    'lib/burn.js',
    'lib/sync.js',
    'lib/calendar.js'
  );
}

const State = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyState;
const Species = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddySpecies;
const Storage = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyStorage;
const Reminders = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyReminders;
const Notifications = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyNotifications;
const Minigame = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyMinigame;
const Burn = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyBurn;
const Sync = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddySync;
const Calendar = (typeof self !== 'undefined' ? self : globalThis).OfficeBuddyCalendar;

const CARE_TICK_ALARM = 'care-tick';
const CARE_TICK_MINUTES = 5;
const CALENDAR_ALARM = 'calendar-check';
const CALENDAR_MINUTES = 15;
const PAIRING_PATH = '/extension/verbinden?t=';

/* ---------- Storage-Helfer ---------- */

async function getSettings() {
  return (await Storage.get(Storage.KEYS.settings)) || {};
}

async function getCompanion() {
  const c = await Storage.get(Storage.KEYS.companion);
  // Legacy-State (fehlende/NaN-Stats) beim Lesen reparieren — sonst landet NaN im UI
  return c ? State.sanitizeCompanion(c) : c;
}

async function saveCompanion(companion) {
  await Storage.set(Storage.KEYS.companion, companion);
  return companion;
}

async function getUserStats() {
  let us = await Storage.get(Storage.KEYS.userStats);
  if (!us) {
    us = State.createUserStats();
    await Storage.set(Storage.KEYS.userStats, us);
  }
  return us;
}

async function saveUserStats(userStats) {
  await Storage.set(Storage.KEYS.userStats, userStats);
  return userStats;
}

async function getCalendar() {
  const cal = await Storage.get(Storage.KEYS.calendar);
  if (cal && typeof cal === 'object') return cal;
  return { manual: [], imported: [], remote: [], notified: {} };
}

/* ---------- Sync (Server) + Pairing ---------- */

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
    const userStats = await getUserStats();
    // userStats wird als eigener Whitelist-Key mitgesendet (nie ICS/Burn/Reminder).
    const payload = Sync.buildSyncPayload(Object.assign({}, companion, { userStats }));
    const res = await makeSyncClient(settings).push(payload);
    if (res.ok) settings.lastSyncAt = res.updatedAt || Date.now();
    else settings.lastSyncError = res.error || ('HTTP ' + res.status);
    await Storage.set(Storage.KEYS.settings, settings);
  } catch (e) {
    console.error('syncPush failed:', e);
  }
}

// Pinnwand-Zähler aus dem Sync-meta: bei Anstieg einmalig benachrichtigen (notifications.board).
async function notifyBoardIfNeeded(meta) {
  if (!meta || !Number.isFinite(Number(meta.boardUnread))) return;
  const settings = await getSettings();
  const cfg = Notifications.merge(settings);
  const next = Math.max(0, Math.floor(Number(meta.boardUnread)));
  const prev = Number.isFinite(Number(settings.lastBoardUnread)) ? Number(settings.lastBoardUnread) : 0;
  settings.lastBoardUnread = next;
  await Storage.set(Storage.KEYS.settings, settings);
  const delta = Notifications.boardNotificationDelta(prev, next);
  if (delta > 0 && Notifications.isEnabled(cfg, 'board') && typeof chrome !== 'undefined' && chrome.notifications) {
    chrome.notifications.create('board:' + Date.now(), {
      type: 'basic',
      iconUrl: 'ui/icon.png',
      title: '📌 Neue Pinnwand-Einträge',
      message: delta + (delta === 1 ? ' neuer Eintrag' : ' neue Einträge') + ' auf deiner Companion-Pinnwand — im Web-Dashboard (/social) ansehen.',
      priority: 1,
    });
  }
}

async function syncPull() {
  try {
    const settings = await getSettings();
    if (!settings.serverUrl || !settings.deviceToken) return;
    const r = await makeSyncClient(settings).pull(settings.lastSyncAt || 0);
    if (r.ok) await notifyBoardIfNeeded(r.meta);
    if (r.ok && r.changed) {
      let companion = await getCompanion();
      companion = Sync.applyServerData(companion, r.data, Date.now());
      if (companion && companion.userStats) {
        await saveUserStats(companion.userStats);
        delete companion.userStats; // userStats lebt im eigenen Storage-Key
      }
      if (companion && companion.stats) companion.mood = State.moodFromStats(companion.stats);
      if (companion) await saveCompanion(companion);
      settings.lastSyncAt = r.updatedAt || Date.now();
      delete settings.lastSyncError;
      await Storage.set(Storage.KEYS.settings, settings);
    } else if (r.ok) {
      settings.lastSyncAt = r.updatedAt || settings.lastSyncAt;
      await Storage.set(Storage.KEYS.settings, settings);
    } else {
      settings.lastSyncError = r.error || ('HTTP ' + r.status);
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

// Pairing: one-time Token erzeugen, Tab zur Web-App öffnen, dann poll bis Device-JWT geliefert.
async function startPairing() {
  const settings = await getSettings();
  if (!settings.serverUrl) return { ok: false, error: 'serverUrl fehlt (Optionen setzen)' };
  if (settings.deviceToken) return { ok: true, already: true };
  if (typeof fetch !== 'function') return { ok: false, error: 'fetch nicht verfügbar' };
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
        await syncPull(); // Companion vom Web übernehmen
        return { ok: true };
      }
      if (r.status === 410) return { ok: false, error: 'Token bereits geliefert/abgelaufen' };
    } catch (e) {
      // Netzwerkfehler -> weiter pollen
    }
  }
  return { ok: false, error: 'Pairing-Timeout' };
}

/* ---------- Kalender: ICS-URL laden + baldige Termine benachrichtigen ---------- */

async function refreshCalendar() {
  try {
    const settings = await getSettings();
    const cal = await getCalendar();
    if (settings.calendarIcsUrl && typeof fetch === 'function') {
      try {
        const r = await fetch(settings.calendarIcsUrl);
        if (r.ok) {
          const text = await r.text();
          cal.remote = Calendar.parseICS(text, 'remote');
        }
      } catch (e) {
        console.error('calendar ICS fetch failed:', e);
      }
    }
    await Storage.set(Storage.KEYS.calendar, cal);
    notifyUpcoming(cal);
  } catch (e) {
    console.error('refreshCalendar failed:', e);
  }
}

async function notifyUpcoming(cal) {
  if (typeof chrome === 'undefined' || !chrome.notifications) return;
  const settings = await getSettings();
  const cfg = Notifications.merge(settings);
  if (!Notifications.isEnabled(cfg, 'calendar')) return; // Kalender-Benachrichtigungen deaktiviert
  const now = Date.now();
  const events = Calendar.upcoming(Calendar.mergeEvents(cal.manual, cal.imported, cal.remote), now, Notifications.horizonMs(cfg));
  cal.notified = cal.notified || {};
  for (const key of Object.keys(cal.notified)) {
    if (now - cal.notified[key] > Calendar.DAY_MS) delete cal.notified[key]; // alte Einträge prunen
  }
  for (const ev of events) {
    if (cal.notified[ev.uid]) continue;
    cal.notified[ev.uid] = now;
    chrome.notifications.create('cal:' + ev.uid, {
      type: 'basic',
      iconUrl: 'ui/icon.png',
      title: (ev.start - now <= 0 ? 'Läuft jetzt: ' : 'Gleich (' + Calendar.fmtTime(ev.start) + '): ') + ev.summary,
      message: ev.allDay ? 'Ganztägig' : Calendar.fmtTime(ev.start) + (ev.end ? '–' + Calendar.fmtTime(ev.end) : ''),
      priority: 1,
    });
  }
  await Storage.set(Storage.KEYS.calendar, cal);
}

/* ---------- Message-Hub ---------- */

// Timer/Reminder-Alarme aus den Settings aufsetzen — granular via settings.notifications
// (enabled + periodInMinutes pro Typ), Legacy settings.reminders wird migriert.
function applyReminders() {
  if (Reminders && chrome.alarms && chrome.notifications) {
    Storage.get(Storage.KEYS.settings).then((settings) => {
      const cfg = Notifications.merge(settings);
      Reminders.setupReminders(chrome.alarms, chrome.notifications, chrome.action, { drink: cfg.drink, break: cfg.break });
    });
  }
}

async function handleMessage(msg) {
  if (!msg || typeof msg.type !== 'string') return { ok: false, error: 'bad message' };

  switch (msg.type) {
    case 'settingsUpdated': {
      applyReminders(); // Timer-Intervalle sofort neu setzen
      refreshCalendar();
      return { ok: true };
    }
    case 'getState': {
      const companion = await getCompanion();
      const userStats = await getUserStats();
      const now = Date.now();
      if (companion) companion.anim = State.animFor(companion, now);
      return { ok: true, companion, userStats };
    }
    case 'create': {
      const species = Species.getSpecies(msg.speciesId);
      if (!species) return { ok: false, error: 'unknown species' };
      if (!Species.isValidColor(msg.speciesId, msg.color)) return { ok: false, error: 'unknown color' };
      const companion = State.createCompanion(msg.name, msg.speciesId, msg.color);
      await saveCompanion(companion);
      await getUserStats(); // User-Stats anlegen, falls noch nicht vorhanden
      syncPush();
      return { ok: true, companion };
    }
    case 'care': {
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      const now = Date.now();
      if (State.CARE_ACTIONS[msg.action]) {
        // Companion-Care (feed/pet): blockiert bei vollem Stat oder Cooldown
        const chk = State.canCare(companion, msg.action, now);
        if (!chk.ok) return { ok: false, reason: chk.reason, retryAt: chk.retryAt || null };
        State.care(companion, msg.action, now);
        await saveCompanion(companion);
        syncPush();
        return { ok: true, companion, anim: companion.lastCare.anim };
      }
      if (State.USER_ACTIONS[msg.action]) {
        // User-Aktionen (drink/break): wirken auf die User-Stats, geben dem Companion XP
        const userStats = await getUserStats();
        State.careUser(userStats, companion, msg.action, now);
        await saveUserStats(userStats);
        await saveCompanion(companion);
        syncPush();
        return { ok: true, companion, userStats };
      }
      return { ok: false, error: 'unknown action: ' + msg.action };
    }
    case 'minigameResult': {
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      const result = Minigame.finalize(msg.roundScores);
      if (companion.mood === 'happy') result.xp = Math.round(result.xp * 1.1); // Companion spielt mit & freut sich
      State.addXp(companion, result.xp);
      companion.mood = State.moodFromStats(companion.stats);
      await saveCompanion(companion);
      syncPush();
      return { ok: true, result, companion };
    }
    case 'gameResult': {
      // generisches XP-Ergebnis der Minigames (reaction/jump/battle/farm) + Best-Score lokal
      const companion = await getCompanion();
      if (!companion) return { ok: false, error: 'no companion' };
      const GAMES = ['reaction', 'jump', 'battle', 'farm'];
      const game = String(msg.game || '');
      if (GAMES.indexOf(game) === -1) return { ok: false, error: 'unknown game: ' + game };
      let xp = Math.round(Number(msg.xp) || 0);
      if (!isFinite(xp) || xp < 0) xp = 0;
      if (companion.mood === 'happy') xp = Math.round(xp * 1.1); // +10% wenn happy
      xp = Math.min(xp, 1000); // Deckel greift nach dem Bonus
      State.addXp(companion, xp);
      companion.mood = State.moodFromStats(companion.stats);
      await saveCompanion(companion);
      const games = (await Storage.get(Storage.KEYS.games)) || {};
      const g = games[game] || { best: 0, plays: 0 };
      g.plays = (g.plays || 0) + 1;
      g.lastAt = Date.now();
      g.lastXp = xp;
      const score = Math.max(0, Math.floor(Number(msg.score) || 0));
      if (score > (g.best || 0)) g.best = score;
      // pro-Level-Best (z. B. Jump&Run-Level) in games[game].levels[level] = max
      if (msg.meta && Number.isInteger(Number(msg.meta.level))) {
        g.levels = g.levels || {};
        const lv = String(Number(msg.meta.level));
        const ls = Math.max(0, Math.floor(Number(msg.meta.score != null ? msg.meta.score : score) || 0));
        if (ls > (g.levels[lv] || 0)) g.levels[lv] = ls;
      }
      games[game] = g;
      await Storage.set(Storage.KEYS.games, games);
      syncPush();
      return { ok: true, game, xp, best: g.best, companion };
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
      startPairing(); // läuft im Hintergrund (Poll-Loop)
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

  // Klick auf JEDE Benachrichtigung öffnet das Popup — einmalig global registriert
  if (chrome.notifications && chrome.notifications.onClicked) {
    chrome.notifications.onClicked.addListener(() => {
      if (chrome.action && typeof chrome.action.openPopup === 'function') chrome.action.openPopup();
    });
  }

  chrome.runtime.onInstalled.addListener((details) => {
    // Pairing-Onboarding: nur mit konfiguriertem serverUrl (sonst gäbe es ein
    // kaputtes Tab mit Platzhalter-URL).
    if (details.reason === 'install') {
      startPairing();
    }
    chrome.alarms.create(CARE_TICK_ALARM, { periodInMinutes: CARE_TICK_MINUTES });
    chrome.alarms.create(CALENDAR_ALARM, { periodInMinutes: CALENDAR_MINUTES });
    applyReminders();
    refreshCalendar();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === CALENDAR_ALARM) {
      refreshCalendar();
      return;
    }
    if (alarm.name !== CARE_TICK_ALARM) return;
    (async () => {
      const now = Date.now();
      const companion = await getCompanion();
      if (companion) {
        const species = Species.getSpecies(companion.speciesId);
        State.tick(companion, species, now);
        // granular konfigurierbar: Companion-Stat niedrig -> einmalig benachrichtigen
        const cfg = Notifications.merge(await getSettings());
        if (Notifications.isEnabled(cfg, 'companionLow') && chrome.notifications) {
          const th = Number.isFinite(Number(cfg.companionLow.threshold)) ? Number(cfg.companionLow.threshold) : 30;
          companion.lowNotified = companion.lowNotified || {};
          for (const s of State.STATS_COMPANION) {
            const v = companion.stats[s];
            if (v < th && !companion.lowNotified[s]) {
              companion.lowNotified[s] = true;
              chrome.notifications.create('low:' + s + ':' + now, {
                type: 'basic',
                iconUrl: 'ui/icon.png',
                title: (s === 'hunger' ? '🥕 ' : '❤️ ') + (companion.name || 'Dein Companion') + (s === 'hunger' ? ' hat Hunger!' : ' fühlt sich allein!'),
                message: 'Stat bei ' + Math.round(v) + '/100 — füttern/streicheln im Popup.',
                priority: 1,
              });
            } else if (v >= th) {
              delete companion.lowNotified[s]; // Reset, sobald der Stat wieder ok ist
            }
          }
        }
        await saveCompanion(companion);
      }
      const userStats = await getUserStats();
      State.tickUser(userStats, now);
      await saveUserStats(userStats);
      await syncPush();
      await syncPull();
    })();
  });
}
