/* games.js — Minigame-Hub: 4 Karten mit Best-Scores aus storage key 'games'. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyStorage, OfficeBuddyRender, chrome */

  const PAGES = { reaction: 'minigame.html', jump: 'jump.html', battle: 'battle.html', farm: 'farm.html' };
  const BEST_LABEL = { reaction: 'Best-Score', jump: 'Best-Distanz', battle: 'Best-Welle', farm: 'Farm-Level' };

  document.querySelectorAll('.game-card').forEach((card) => {
    const game = card.getAttribute('data-game');
    card.querySelector('button').addEventListener('click', () => {
      chrome.tabs.create({ url: chrome.runtime.getURL('ui/' + (PAGES[game] || 'minigame.html')) });
    });
  });

  document.getElementById('back').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/popup.html') });
  });

  (async () => {
    try {
      const res = await OfficeBuddyApi.getState();
      const c = res && res.companion;
      if (c) {
        const el = document.getElementById('hub-buddy');
        const cv = document.createElement('canvas');
        cv.width = 32; cv.height = 32;
        cv.style.cssText = 'image-rendering:pixelated;width:24px;height:24px;vertical-align:middle';
        OfficeBuddyRender.drawCompanion(cv, { speciesId: c.speciesId, color: c.color, mood: c.mood, frame: 0 });
        el.textContent = '(' + c.name + ', Lv ' + c.level + ') ';
        el.appendChild(cv);
      }
      const games = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games)) || {};
      document.querySelectorAll('.game-card').forEach((card) => {
        const game = card.getAttribute('data-game');
        const g = games[game];
        const bestEl = card.querySelector('[data-best]');
        if (g && (g.best || g.plays)) {
          bestEl.textContent = game === 'farm'
            ? 'Farm-Level ' + (g.best || 1)
            : (BEST_LABEL[game] || 'Best') + ': ' + g.best + ' (' + g.plays + '× gespielt)';
        } else {
          bestEl.textContent = 'noch nicht gespielt';
        }
      });
    } catch (e) { /* Hub auch ohne Background zeichnen */ }
  })();
})();
