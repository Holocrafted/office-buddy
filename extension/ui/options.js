/* options.js — serverUrl + Sync-Status + Pairing/Sync-Buttons. */
(function () {
  'use strict';

  /* global OfficeBuddyStorage, OfficeBuddyApi */

  const input = document.getElementById('server-url');
  const icsInput = document.getElementById('calendar-ics-url');
  const msg = document.getElementById('msg');
  const status = document.getElementById('sync-status');

  OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.settings).then((settings) => {
    if (settings && settings.serverUrl) input.value = settings.serverUrl;
    if (settings && settings.calendarIcsUrl) icsInput.value = settings.calendarIcsUrl;
  });

  async function refreshStatus() {
    try {
      const s = await OfficeBuddyApi.syncStatus();
      if (!s || !s.ok) { status.textContent = 'Status nicht verfügbar'; return; }
      const last = s.lastSyncAt ? new Date(s.lastSyncAt).toLocaleString() : 'nie';
      status.textContent = 'Server: ' + (s.serverUrl || '—') +
        ' · ' + (s.paired ? '🔁 verbunden (Device-Token vorhanden)' : 'nicht verbunden') +
        ' · letzter Sync: ' + last + (s.lastSyncError ? ' · Fehler: ' + s.lastSyncError : '');
    } catch (e) {
      status.textContent = 'Status nicht verfügbar: ' + e.message;
    }
  }

  document.getElementById('btn-pair').addEventListener('click', async () => {
    msg.textContent = 'Pairing gestartet — Tab öffnet sich, dort einloggen…';
    await OfficeBuddyApi.pairNow();
    refreshStatus();
  });
  document.getElementById('btn-sync').addEventListener('click', async () => {
    msg.textContent = 'Sync läuft…';
    await OfficeBuddyApi.syncNow();
    msg.textContent = 'Sync fertig.';
    refreshStatus();
  });

  refreshStatus();

  document.getElementById('save').addEventListener('click', async () => {
    const serverUrl = input.value.trim().replace(/\/+$/, '');
    if (serverUrl && !/^https:\/\/.+/.test(serverUrl)) {
      msg.textContent = 'Bitte eine https://-URL angeben.';
      return;
    }
    const settings = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.settings)) || {};
    settings.serverUrl = serverUrl || undefined;
    const icsUrl = icsInput.value.trim().replace(/\/+$/, '');
    if (icsUrl && !/^https:\/\/.+/.test(icsUrl)) {
      msg.textContent = 'ICS-URL bitte als https://-URL angeben.';
      return;
    }
    settings.calendarIcsUrl = icsUrl || undefined;
    await OfficeBuddyStorage.set(OfficeBuddyStorage.KEYS.settings, settings);
    msg.textContent = '✓ gespeichert' + (serverUrl ? ': ' + serverUrl : '') + (icsUrl ? ' · ICS: ' + icsUrl : '');
  });
})();
