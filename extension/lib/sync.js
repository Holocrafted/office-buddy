/*
 * sync.js — Whitelist-Sync-Client (Extension <-> Server) + Pairing-Poll (UMD, Node-testbar).
 * Nie gesendet: ICS, Burn-Texte, Reminder-Settings, Mood-Log — SYNC_WHITELIST erzwingt das.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddySync = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const SYNC_WHITELIST = ['name', 'speciesId', 'color', 'level', 'xp', 'stats'];

  // Nur whitelistete Keys verlassen das Gerät.
  function buildSyncPayload(companion) {
    const out = {};
    if (!companion || typeof companion !== 'object') return out;
    for (const key of SYNC_WHITELIST) {
      if (Object.prototype.hasOwnProperty.call(companion, key)) out[key] = companion[key];
    }
    return out;
  }

  // Server-Daten in den lokalen Companion mergen (Server authoritative bei Pull).
  // Ohne lokalen Companion wird der Web-Companion adoptiert.
  function applyServerData(companion, data, now) {
    if (!data || typeof data !== 'object') return companion || null;
    const t = typeof now === 'number' ? now : Date.now();
    if (!companion) {
      companion = {
        name: data.name || 'Buddy',
        speciesId: data.speciesId,
        color: data.color,
        xp: 0,
        level: 1,
        stats: { hydration: 100, focus: 100, energy: 100, happiness: 100 },
        mood: 'happy',
        createdAt: t,
        updatedAt: t,
      };
    }
    for (const key of SYNC_WHITELIST) {
      if (data[key] !== undefined) companion[key] = data[key];
    }
    companion.updatedAt = t;
    return companion;
  }

  function defaultFetch() {
    return typeof fetch === 'function' ? fetch.bind(typeof self !== 'undefined' ? self : globalThis) : null;
  }

  // Client: push (POST /api/sync, Bearer Device-Token) + pull (GET /api/sync?since=)
  // opts: { serverUrl, getDeviceToken, fetchImpl }
  function createSyncClient(opts) {
    const o = opts || {};
    const fetchImpl = o.fetchImpl || defaultFetch();
    const base = () => String(o.serverUrl || '').replace(/\/+$/, '');
    const configured = () => !!(base() && fetchImpl);

    async function push(companion) {
      const token = await o.getDeviceToken();
      if (!configured() || !token) return { ok: false, reason: 'not configured' };
      const r = await fetchImpl(base() + '/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify(buildSyncPayload(companion)),
      });
      const j = await r.json().catch(() => ({}));
      return { ok: !!(r.ok && j.ok), status: r.status, updatedAt: j.updatedAt, error: j.error || j.reason };
    }

    async function pull(since) {
      const token = await o.getDeviceToken();
      if (!configured() || !token) return { ok: false, reason: 'not configured' };
      const r = await fetchImpl(base() + '/api/sync?since=' + (since || 0), {
        headers: { Authorization: 'Bearer ' + token },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, status: r.status, error: j.error };
      if (!j.changed) return { ok: true, changed: false, updatedAt: j.updatedAt };
      return { ok: true, changed: true, updatedAt: j.updatedAt, data: j.data };
    }

    return { push, pull, configured };
  }

  return { SYNC_WHITELIST, buildSyncPayload, applyServerData, createSyncClient };
});
