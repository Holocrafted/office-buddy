/* api.js — runtime.sendMessage Client für den Message-Hub des Backgrounds. */
(function (root) {
  'use strict';

  function send(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, (res) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(res);
      });
    });
  }

  root.OfficeBuddyApi = {
    send,
    getState: () => send({ type: 'getState' }),
    create: (name, speciesId, color) => send({ type: 'create', name, speciesId, color }),
    care: (action) => send({ type: 'care', action }),
    minigameResult: (roundScores) => send({ type: 'minigameResult', roundScores }),
    gameResult: (game, xp, score, meta) => send({ type: 'gameResult', game, xp, score, meta }),
    recordMood: (mood) => send({ type: 'recordMood', mood }),
    syncStatus: () => send({ type: 'syncStatus' }),
    syncNow: () => send({ type: 'syncNow' }),
    pairNow: () => send({ type: 'pairNow' }),
  };
})(typeof self !== 'undefined' ? self : globalThis);
