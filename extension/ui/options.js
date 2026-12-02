/* options.js — serverUrl + Sync-Status + Pairing/Sync-Buttons. */
(function () {
  'use strict';

  /* global OfficeBuddyStorage, OfficeBuddyApi */

  const input = document.getElementById('server-url');
  const icsInput = document.getElementById('calendar-ics-url');
  const msg = document.getElementById('msg');
  const status = document.getElementById('sync-status');
  const drinkInput = document.getElementById('remind-drink');
  const breakInput = document.getElementById('remind-break');

  OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.settings).then((settings) => {
    if (settings && settings.serverUrl) input.value = settings.serverUrl;
    if (settings && settings.calendarIcsUrl) icsInput.value = settings.calendarIcsUrl;
    const r = (settings && settings.reminders) || {};
    drinkInput.value = (r.drink && r.drink.periodInMinutes) || 60;
    breakInput.value = (r.break && r.break.periodInMinutes) || 90;
  });

  document.getElementById('open-calendar').addEventListener('click', () => {
    location.href = 'calendar.html'; // gleicher Tab — kein neues Fenster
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
    // Timer (Trinken/Fokus): Intervalle konfigurierbar, 0 = aus; Titel/Messages bleiben Default
    const drinkMin = Math.max(0, Math.min(1440, Math.floor(Number(drinkInput.value) || 0)));
    const breakMin = Math.max(0, Math.min(1440, Math.floor(Number(breakInput.value) || 0)));
    const rem = (settings.reminders = settings.reminders || {});
    rem.drink = Object.assign({ title: 'Wasser trinken!', message: 'Dein Companion hat Durst.' }, rem.drink, { periodInMinutes: drinkMin });
    rem.break = Object.assign({ title: 'Bildschirmpause!', message: 'Kurz aufstehen, durchatmen, Augen entspannen.' }, rem.break, { periodInMinutes: breakMin });
    await OfficeBuddyStorage.set(OfficeBuddyStorage.KEYS.settings, settings);
    try { await OfficeBuddyApi.send({ type: 'settingsUpdated' }); } catch (e) { /* SW evtl. asleep — wird beim nächsten Start gelesen */ }
    msg.textContent = '✓ gespeichert' + (serverUrl ? ': ' + serverUrl : '') + (icsUrl ? ' · ICS: ' + icsUrl : '') +
      ' · Timer: Trinken ' + drinkMin + ' min, Pause ' + breakMin + ' min';
  });
})();
