/*
 * storage.js — chrome.storage.local Wrapper.
 * Keys: companion | settings | moodLog
 * Fällt ohne chrome-API (z. B. Node) auf einen In-Memory-Store zurück.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyStorage = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const KEYS = { companion: 'companion', settings: 'settings', moodLog: 'moodLog', userStats: 'userStats', calendar: 'calendar', games: 'games', farm: 'farm' };

  const memory = {};
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  function get(key) {
    return new Promise((resolve) => {
      if (hasChrome) {
        chrome.storage.local.get([key], (res) => resolve(res[key] !== undefined ? res[key] : null));
      } else {
        resolve(memory[key] !== undefined ? memory[key] : null);
      }
    });
  }

  function set(key, value) {
    return new Promise((resolve) => {
      if (hasChrome) {
        chrome.storage.local.set({ [key]: value }, () => resolve(true));
      } else {
        memory[key] = value;
        resolve(true);
      }
    });
  }

  return { KEYS, get, set };
});
