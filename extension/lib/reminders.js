/*
 * reminders.js — chrome.alarms + notifications.
 * Defaults: drink alle 60 Min, break alle 90 Min. Klick auf Notification öffnet Popup/Tab.
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    drink: { periodInMinutes: 60, title: 'Wasser trinken!', message: 'Dein Companion hat Durst.' },
    break: { periodInMinutes: 90, title: 'Bildschirmpause!', message: 'Kurz aufstehen, durchatmen, Augen entspannen.' },
  };

  function setupReminders(alarmsApi, notificationsApi, actionApi, settings) {
    // pro Key mergen, damit Teil-Settings (nur drink gesetzt) die Defaults fürs andere behalten
    const cfg = {};
    for (const name of Object.keys(DEFAULTS)) {
      cfg[name] = Object.assign({}, DEFAULTS[name], (settings && settings[name]) || {});
    }
    for (const name of Object.keys(cfg)) {
      const c = cfg[name];
      const alarmName = 'reminder:' + name;
      // deaktiviert (0) oder geändert: alten Alarm erst löschen, damit nichts Stale übrig bleibt
      if (typeof alarmsApi.clear === 'function') alarmsApi.clear(alarmName);
      if (typeof c.periodInMinutes === 'number' && c.periodInMinutes > 0) {
        alarmsApi.create(alarmName, { periodInMinutes: c.periodInMinutes });
      }
    }
    alarmsApi.onAlarm.addListener((alarm) => {
      const name = String(alarm.name || '').replace(/^reminder:/, '');
      const c = cfg[name];
      if (!c) return;
      notificationsApi.create('reminder-' + name + '-' + Date.now(), {
        type: 'basic',
        iconUrl: 'ui/icon.png',
        title: c.title || name,
        message: c.message || '',
      });
      notificationsApi.onClicked.addListener(function onClick(notificationId) {
        if (actionApi && typeof actionApi.openPopup === 'function') actionApi.openPopup();
      });
    });
  }

  if (typeof chrome !== 'undefined' && chrome.alarms) {
    root.OfficeBuddyReminders = { DEFAULTS, setupReminders };
  } else if (typeof module === 'object' && module.exports) {
    module.exports = { DEFAULTS, setupReminders };
  }
})(typeof self !== 'undefined' ? self : globalThis);
