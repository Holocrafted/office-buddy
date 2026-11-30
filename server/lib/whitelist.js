/*
 * whitelist.js — serverseitige Sync-Whitelist.
 * Erlaubt NUR: name, speciesId, color, level, xp, stats, userStats.
 * Nie gesendet: ICS-Kalender, Burn-Texte, Reminder-Settings, Mood-Log.
 */
'use strict';

const SYNC_WHITELIST = ['name', 'speciesId', 'color', 'level', 'xp', 'stats', 'userStats'];

function filterSyncPayload(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object') return out;
  for (const key of SYNC_WHITELIST) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) out[key] = obj[key];
  }
  return out;
}

// Strikte Validierung: lehnt ab, wenn verbotene Keys vorhanden sind.
function validateSyncPayload(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, filtered: {}, rejected: ['<not-an-object>'] };
  }
  const keys = Object.keys(obj);
  const rejected = keys.filter((k) => SYNC_WHITELIST.indexOf(k) === -1);
  return { ok: rejected.length === 0, filtered: filterSyncPayload(obj), rejected };
}

module.exports = { SYNC_WHITELIST, filterSyncPayload, validateSyncPayload };
