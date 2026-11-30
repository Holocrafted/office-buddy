/* farm.js — Farming-Simulator: 4x3-Grid, Drag&Drop + Tap (mobil), Gießen-Boost,
 * zeitstempelbasiertes Wachstum (offline), Farm-Level-Unlocks, Companion als Decal.
 * Zustand: storage key 'farm' (sanitizeFarm). Ernten meldet XP an den gameResult-Hub. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyStorage, OfficeBuddyFarm, OfficeBuddyRender, chrome */

  const Farm = OfficeBuddyFarm;
  let state = Farm.defaultState();
  let selectedSeed = null;   // cropId
  let waterMode = false;
  let companion = null;
  let frame = 0;

  const grid = document.getElementById('farm-grid');
  const seedBar = document.getElementById('seed-bar');
  const msg = document.getElementById('msg');

  /* ---------- Persistenz ---------- */

  let saveTimer = 0;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      await OfficeBuddyStorage.set(OfficeBuddyStorage.KEYS.farm, state);
    }, 200);
  }

  /* ---------- Render ---------- */

  function renderSeedBar() {
    seedBar.innerHTML = '';
    const unlocked = Farm.unlockedCrops(state.level);
    for (const crop of Object.values(Farm.CROPS)) {
      const locked = !unlocked.some((c) => c.id === crop.id);
      const count = state.seeds[crop.id] || 0;
      const el = document.createElement('div');
      el.className = 'seed' + (selectedSeed === crop.id ? ' selected' : '') + (locked ? ' locked' : '');
      el.draggable = !locked && count > 0;
      el.innerHTML = '<span class="seed-icon">' + crop.icon + '</span><span class="seed-count">' + (locked ? '🔒 Lv ' + crop.unlockLevel : '×' + count) + '</span>';
      el.title = crop.name + (locked ? ' — freigeschaltet ab Farm-Level ' + crop.unlockLevel : '');
      if (!locked) {
        el.addEventListener('click', () => {
          selectedSeed = selectedSeed === crop.id ? null : crop.id;
          waterMode = false;
          document.getElementById('tool-water').classList.remove('selected');
          renderSeedBar();
        });
        el.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', crop.id);
          e.dataTransfer.effectAllowed = 'copy';
          selectedSeed = crop.id;
        });
      }
      seedBar.appendChild(el);
    }
  }

  function renderGrid() {
    const now = Date.now();
    grid.innerHTML = '';
    for (let i = 0; i < Farm.PLOTS; i++) {
      const plot = state.plots[i];
      const cell = document.createElement('div');
      cell.className = 'plot' + (plot ? ' planted' : '');
      cell.dataset.index = i;
      if (plot) {
        const crop = Farm.CROPS[plot.crop];
        const g = Farm.growth(plot, now);
        cell.innerHTML =
          '<span class="crop-icon" style="font-size:' + Math.round(14 + 18 * g) + 'px">' + crop.icon + '</span>' +
          (plot.watered ? '<span class="water-drop">💧</span>' : '') +
          '<div class="plot-bar"><div style="width:' + Math.round(g * 100) + '%"></div></div>' +
          (g >= 1 ? '<span class="ready">ERNTEN!</span>' : '');
        cell.title = crop.name + ' — ' + Math.round(g * 100) + '%' + (plot.watered ? ' (gegossen)' : '');
      } else {
        cell.innerHTML = '<span class="plot-empty">·</span>';
      }
      // Tap & Drop
      cell.addEventListener('click', () => onPlotClick(i));
      cell.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; cell.classList.add('drop-target'); });
      cell.addEventListener('dragleave', () => cell.classList.remove('drop-target'));
      cell.addEventListener('drop', (e) => {
        e.preventDefault();
        cell.classList.remove('drop-target');
        const cropId = e.dataTransfer.getData('text/plain');
        if (cropId) doPlant(i, cropId);
      });
      grid.appendChild(cell);
    }
    renderLevel();
  }

  function renderLevel() {
    const next = Farm.FARM_XP_THRESHOLDS[state.level] !== undefined ? Farm.FARM_XP_THRESHOLDS[state.level] : null;
    const cur = Farm.FARM_XP_THRESHOLDS[state.level - 1] || 0;
    const pct = next === null ? 100 : Math.round(((state.xp - cur) / (next - cur)) * 100);
    document.getElementById('farm-level').textContent = 'Farm-Level ' + state.level + ' · ' + state.xp + ' XP' + (next !== null ? ' (nächster: ' + next + ' XP)' : ' (MAX)');
    document.getElementById('farm-xpbar-fill').style.width = Math.max(0, Math.min(100, pct)) + '%';
  }

  /* ---------- Aktionen ---------- */

  function onPlotClick(i) {
    const plot = state.plots[i];
    if (waterMode) {
      const r = Farm.water(state, i);
      msg.textContent = r.ok ? '💧 gegossen — wächst jetzt 2× so schnell' : 'Nichts zu gießen hier';
      if (r.ok) { saveSoon(); renderGrid(); }
      return;
    }
    if (plot && Farm.isGrown(plot, Date.now())) return doHarvest(i);
    if (!plot && selectedSeed) return doPlant(i, selectedSeed);
    if (plot) msg.textContent = 'Noch nicht reif (' + Math.round(Farm.growth(plot, Date.now()) * 100) + '%)';
  }

  function doPlant(i, cropId) {
    const r = Farm.plant(state, i, cropId, Date.now());
    if (!r.ok) { msg.textContent = 'Pflanzen nicht möglich: ' + r.error; return; }
    msg.textContent = Farm.CROPS[cropId].icon + ' gepflanzt';
    saveSoon();
    renderSeedBar();
    renderGrid();
  }

  async function doHarvest(i) {
    const r = Farm.harvest(state, i, Date.now(), Math.random);
    if (!r.ok) return;
    msg.textContent = r.crop + ' geerntet: +' + r.xp + ' Farm-XP, +' + r.seedGain + ' Saatgut' + (r.level > 1 ? ' — Farm-Level ' + r.level + '!' : '');
    saveSoon();
    renderSeedBar();
    renderGrid();
    try {
      await OfficeBuddyApi.gameResult('farm', r.xp, state.level);
    } catch (e) { /* XP optional */ }
  }

  document.getElementById('tool-water').addEventListener('click', () => {
    waterMode = !waterMode;
    if (waterMode) selectedSeed = null;
    document.getElementById('tool-water').classList.toggle('selected', waterMode);
    renderSeedBar();
  });

  document.getElementById('back').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/games.html') });
  });

  /* ---------- Companion-Decal (animiert) ---------- */

  function tickDecal() {
    if (companion) {
      OfficeBuddyRender.drawCompanion(document.getElementById('buddy-decal'), {
        speciesId: companion.speciesId,
        color: companion.color,
        mood: companion.mood || 'happy',
        frame: frame++,
        anim: 'happy',
      });
    }
    setTimeout(tickDecal, 400);
  }

  /* ---------- Boot ---------- */

  (async () => {
    try {
      const raw = await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.farm);
      state = Farm.sanitizeFarm(raw);
    } catch (e) {
      state = Farm.defaultState();
    }
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) companion = res.companion;
    } catch (e) { /* Decal optional */ }
    renderSeedBar();
    renderGrid();
    tickDecal();
    // Wachstum alle 2 s neu zeichnen (offline-Fortschritt sichtbar, sobald Seite offen)
    setInterval(renderGrid, 2000);
  })();
})();
