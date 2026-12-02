/* popup.js — Companion-Ansicht (Side Panel / Popup): Icon-Stats, Drag&Drop-Füttern, Klick=Streicheln. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyRender, OfficeBuddyState, OfficeBuddyStorage, OfficeBuddyCalendar, chrome */

  const COMPANION_ICONS = { hunger: '🥕', happiness: '❤️' };
  const COMPANION_LABELS = { hunger: 'Hunger', happiness: 'Glück' };
  const USER_ICONS = { hydration: '💧', focus: '🌙' };
  const USER_LABELS = { hydration: 'Trinken', focus: 'Fokus' };

  const BLOCK_MSG = {
    full: 'Schon voll — kein Hunger/Streicheln nötig!',
    cooldown: 'Kurz warten…',
  };

  // Icon, das sich mit dem Level füllt: graue Basis + farbige Füllschicht (clip-path von unten).
  function fillIcon(icon, value, label) {
    const v = Math.max(0, Math.min(100, Math.round(Number.isFinite(Number(value)) ? Number(value) : 0)));
    const wrap = document.createElement('span');
    wrap.className = 'ficon';
    wrap.title = label + ': ' + v + '/100';
    wrap.innerHTML =
      '<span class="ficon-base">' + icon + '</span>' +
      '<span class="ficon-fill" style="clip-path:inset(' + (100 - v) + '% 0 0 0)">' + icon + '</span>' +
      '<span class="ficon-val">' + v + '</span>';
    return wrap;
  }

  function renderStatIcons(boxId, stats, icons, labels) {
    const box = document.getElementById(boxId);
    box.innerHTML = '';
    for (const key of Object.keys(icons)) {
      const cell = document.createElement('span');
      cell.className = 'stat-cell';
      cell.appendChild(fillIcon(icons[key], stats && stats[key] !== undefined ? stats[key] : 0, labels[key]));
      const lab = document.createElement('span');
      lab.className = 'stat-label';
      lab.textContent = labels[key];
      cell.appendChild(lab);
      box.appendChild(cell);
    }
  }

  function showError(e) {
    const el = document.getElementById('care-msg');
    if (el) el.textContent = 'Fehler: ' + (e && e.message ? e.message : e) + ' — läuft der Background-Service-Worker?';
  }

  function careMsg(text) {
    const el = document.getElementById('care-msg');
    if (el) el.textContent = text || '';
  }

  async function doCare(action) {
    try {
      const res = await OfficeBuddyApi.care(action);
      if (res && res.ok) {
        careMsg('');
        refresh();
      } else if (res && res.reason) {
        careMsg(res.reason === 'cooldown' && res.retryAt
          ? BLOCK_MSG.cooldown + ' noch ' + Math.max(0, Math.ceil((res.retryAt - Date.now()) / 1000)) + ' s'
          : BLOCK_MSG[res.reason] || res.reason);
      } else {
        careMsg('Fehler: ' + ((res && res.error) || 'unbekannt'));
      }
    } catch (e) {
      showError(e);
    }
  }

  async function renderCalendarPreview() {
    const box = document.getElementById('calendar-list');
    try {
      const cal = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.calendar)) || {};
      const events = OfficeBuddyCalendar.upcoming(
        OfficeBuddyCalendar.mergeEvents(cal.manual, cal.imported, cal.remote),
        Date.now(),
        24 * 60 * 60 * 1000
      ).slice(0, 3);
      box.innerHTML = '';
      const section = document.getElementById('calendar-section');
      if (events.length === 0) {
        // aufräumen: leeren Kalender-Block ganz ausblenden
        if (section) section.style.display = 'none';
        return;
      }
      if (section) section.style.display = '';
      for (const ev of events) {
        const row = document.createElement('div');
        row.className = 'cal-row';
        row.textContent = (ev.allDay ? 'ganztägig' : OfficeBuddyCalendar.fmtTime(ev.start)) + ' — ' + ev.summary;
        box.appendChild(row);
      }
    } catch (e) {
      box.textContent = '—';
    }
  }

  let currentCompanion = null;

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
    currentCompanion = c;
    document.getElementById('buddy-name').textContent = c.name;
    document.getElementById('level').textContent =
      'Level ' + c.level + ' · ' + OfficeBuddyState.levelTitle(c.level) + ' · ' + c.xp + ' XP';
    document.getElementById('mood').textContent = 'Stimmung: ' + c.mood;
    renderStatIcons('stats-companion', c.stats, COMPANION_ICONS, COMPANION_LABELS);
    renderStatIcons('stats-user', res.userStats, USER_ICONS, USER_LABELS);
    OfficeBuddyApi.syncStatus().then((s) => {
      const el = document.getElementById('sync-status');
      if (el && s && s.ok) {
        el.textContent = s.paired
          ? '🔁 Sync aktiv' + (s.lastSyncAt ? ' · ' + new Date(s.lastSyncAt).toLocaleTimeString() : '')
          : 'lokal only (Optionen: serverUrl setzen)';
      }
    }).catch(() => {});
    renderCalendarPreview();
    let frame = 0;
    const el = document.getElementById('buddy');
    const tickAnim = () => {
      // anim wird lokal aus dem State neu abgeleitet (Care-Anim 4 s, nachts sleep …)
      const anim = OfficeBuddyState.animFor(currentCompanion, Date.now());
      OfficeBuddyRender.drawCompanion(el, {
        speciesId: c.speciesId,
        color: c.color,
        mood: c.mood,
        frame: frame++,
        anim,
      });
      setTimeout(tickAnim, 250);
    };
    tickAnim();
  }

  document.querySelectorAll('button[data-care]').forEach((btn) => {
    btn.addEventListener('click', () => doCare(btn.getAttribute('data-care')));
  });

  // Klick auf den Companion = streicheln
  document.getElementById('buddy').addEventListener('click', () => doCare('pet'));

  // Drag & Drop: 🥕 auf den Companion ziehen = füttern
  const carrot = document.getElementById('carrot');
  const canvas = document.getElementById('buddy');
  carrot.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', 'feed');
    e.dataTransfer.effectAllowed = 'copy';
  });
  canvas.addEventListener('dragover', (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    canvas.classList.add('drop-target');
  });
  canvas.addEventListener('dragleave', () => canvas.classList.remove('drop-target'));
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    canvas.classList.remove('drop-target');
    if (e.dataTransfer.getData('text/plain') === 'feed') doCare('feed');
  });

  document.getElementById('open-calendar').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/calendar.html') });
  });
  document.getElementById('open-minigame').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/games.html') });
  });
  document.getElementById('open-burn').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/burn.html') });
  });
  document.getElementById('open-options').addEventListener('click', () => {
    if (chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
    else chrome.tabs.create({ url: chrome.runtime.getURL('ui/options.html') });
  });

  refresh();
})();
