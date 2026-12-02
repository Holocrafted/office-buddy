/*
 * notifications.js — zentrale, granulare Benachrichtigungs-Konfiguration (rein, UMD).
 * Pro Typ ein Eintrag mit enabled + Parametern; Defaults siehe DEFAULTS.
 * merge() füllt Defaults auf und migriert das alte settings.reminders-Format.
 * wird von background.js (Alarme + Notify) und options.js (UI) benutzt.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyNotifications = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const DEFAULTS = {
    drink: { enabled: true, periodInMinutes: 60, title: 'Wasser trinken!', message: 'Dein Companion hat Durst.' },
    break: { enabled: true, periodInMinutes: 90, title: 'Bildschirmpause!', message: 'Kurz aufstehen, durchatmen, Augen entspannen.' },
    calendar: { enabled: true, minutesBefore: 30 },
    companionLow: { enabled: true, threshold: 30 },
    board: { enabled: true }, // neue Pinnwand-Einträge (Zähler via Sync-meta, keine Inhalte)
  };

  const TYPES = Object.keys(DEFAULTS);

  // settings: komplettes settings-Objekt (oder null). Ergebnis: pro Typ gemerged mit Defaults.
  // Legacy: settings.reminders { drink: { periodInMinutes }, break: {...} } wird übernommen
  // (period 0 => enabled false).
  function merge(settings) {
    const out = {};
    const src = (settings && settings.notifications) || {};
    const legacy = (settings && settings.reminders) || {};
    for (const type of TYPES) {
      const d = Object.assign({}, DEFAULTS[type]);
      const s = src[type] || {};
      const merged = Object.assign(d, s);
      if (!src[type] && legacy[type] && typeof legacy[type].periodInMinutes === 'number') {
        merged.periodInMinutes = legacy[type].periodInMinutes;
        merged.enabled = legacy[type].periodInMinutes > 0;
      }
      if (type === 'calendar' || type === 'companionLow') {
        if (typeof merged.enabled !== 'boolean') merged.enabled = true;
      }
      out[type] = merged;
    }
    return out;
  }

  function isEnabled(cfg, type) {
    const c = cfg && cfg[type];
    return !!(c && c.enabled !== false);
  }

  // welche reminder-Alarme angelegt werden sollen: [{ name, periodInMinutes }]
  function alarmPlan(cfg) {
    const plan = [];
    for (const type of ['drink', 'break']) {
      const c = cfg && cfg[type];
      if (c && c.enabled !== false && typeof c.periodInMinutes === 'number' && c.periodInMinutes > 0) {
        plan.push({ name: 'reminder:' + type, periodInMinutes: Math.floor(c.periodInMinutes) });
      }
    }
    return plan;
  }

  // Kalender-Horizont in ms aus minutesBefore
  function horizonMs(cfg) {
    const m = cfg && cfg.calendar && Number.isFinite(Number(cfg.calendar.minutesBefore))
      ? Math.max(0, Math.floor(Number(cfg.calendar.minutesBefore)))
      : 30;
    return m * 60 * 1000;
  }

  // Pinnwand-Zähler: Notification nur bei Anstieg (prev -> next); Reset (next < prev,
  // z. B. im Web gelesen) nie benachrichtigen. Rückgabe: Anzahl neuer Einträge oder 0.
  function boardNotificationDelta(prev, next) {
    const p = Number.isFinite(Number(prev)) ? Number(prev) : 0;
    const n = Number.isFinite(Number(next)) ? Math.max(0, Math.floor(Number(next))) : 0;
    return n > p ? n - p : 0;
  }

  return { DEFAULTS, TYPES, merge, isEnabled, alarmPlan, horizonMs, boardNotificationDelta };
});
