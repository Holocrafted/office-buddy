/*
 * sync.js — SYNC_WHITELIST + deaktivierter Sync-Client (Phase 1: enabled = false).
 * Nie gesendet werden dürfen: ICS-Kalender, Burn-Texte, Reminder-Settings, Mood-Log.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddySync = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const SYNC_WHITELIST = ['name', 'speciesId', 'color', 'level', 'xp', 'stats'];

  // Filtert ein Payload-Objekt auf exakt die whitelisteten Keys.
  function filterSyncPayload(obj) {
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const key of SYNC_WHITELIST) {
      if (Object.prototype.hasOwnProperty.call(obj, key)) out[key] = obj[key];
    }
    return out;
  }

  const syncClient = {
    enabled: false,
    // Phase 2: echter Client. Bis dahin bewusst deaktiviert.
    sync: function () {
      return Promise.reject(new Error('sync disabled in Phase 1'));
    },
  };

  return { SYNC_WHITELIST, filterSyncPayload, syncClient };
});
