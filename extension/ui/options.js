/* options.js — serverUrl in storage.settings speichern (Pairing/Sync-Ziel). */
(function () {
  'use strict';

  /* global OfficeBuddyStorage */

  const input = document.getElementById('server-url');
  const msg = document.getElementById('msg');

  OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.settings).then((settings) => {
    if (settings && settings.serverUrl) input.value = settings.serverUrl;
  });

  document.getElementById('save').addEventListener('click', async () => {
    const serverUrl = input.value.trim().replace(/\/+$/, '');
    if (serverUrl && !/^https:\/\/.+/.test(serverUrl)) {
      msg.textContent = 'Bitte eine https://-URL angeben.';
      return;
    }
    const settings = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.settings)) || {};
    settings.serverUrl = serverUrl || undefined;
    await OfficeBuddyStorage.set(OfficeBuddyStorage.KEYS.settings, settings);
    msg.textContent = serverUrl ? '✓ gespeichert: ' + serverUrl : '✓ entfernt (nur lokaler Modus)';
  });
})();
