/* popup.js — Companion-Ansicht (Side Panel / Popup): Stat-Bars + Care-Buttons. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyRender, chrome */

  const STAT_LABELS = { hydration: 'Hydration', focus: 'Fokus', energy: 'Energie', happiness: 'Glück' };

  function renderStats(stats) {
    const box = document.getElementById('stats');
    box.innerHTML = '';
    for (const key of Object.keys(STAT_LABELS)) {
      const val = Math.round(stats[key]);
      const row = document.createElement('div');
      row.className = 'stat';
      row.innerHTML = '<label><span>' + STAT_LABELS[key] + '</span><span>' + val + '</span></label>' +
        '<div class="bar"><div style="width:' + val + '%"></div></div>';
      box.appendChild(row);
    }
  }

  function showError(e) {
    const el = document.getElementById('mood');
    if (el) el.textContent = 'Fehler: ' + (e && e.message ? e.message : e) + ' — laeuft der Background-Service-Worker?';
  }

  async function refresh() {
    let res;
    try {
      res = await OfficeBuddyApi.getState();
    } catch (e) {
      showError(e);
      return;
    }
    const c = res && res.companion;
    if (!c) {
      chrome.tabs.create({ url: chrome.runtime.getURL('ui/onboarding.html') });
      return;
    }
    document.getElementById('buddy-name').textContent = c.name;
    document.getElementById('level').textContent = 'Level ' + c.level + ' · ' + c.xp + ' XP';
    document.getElementById('mood').textContent = 'Stimmung: ' + c.mood;
    renderStats(c.stats);
    OfficeBuddyApi.syncStatus().then((s) => {
      const el = document.getElementById('sync-status');
      if (el && s && s.ok) {
        el.textContent = s.paired
          ? '🔁 Sync aktiv' + (s.lastSyncAt ? ' · ' + new Date(s.lastSyncAt).toLocaleTimeString() : '')
          : 'lokal only (Optionen: serverUrl setzen)';
      }
    }).catch(() => {});
    let frame = 0;
    const el = document.getElementById('buddy');
    const tickAnim = () => {
      OfficeBuddyRender.drawCompanion(el, { speciesId: c.speciesId, color: c.color, mood: c.mood, frame: frame++ });
      setTimeout(tickAnim, 250);
    };
    tickAnim();
  }

  document.querySelectorAll('button[data-care]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await OfficeBuddyApi.care(btn.getAttribute('data-care'));
        refresh();
      } catch (e) {
        showError(e);
      }
    });
  });
  document.getElementById('open-minigame').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/minigame.html') });
  });
  document.getElementById('open-burn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/burn.html') });
  });

  refresh();
})();
