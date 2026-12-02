/* farm.js — Farm v2 (Idle): viele Kulturen, Wasser-Boost (3×/60s +25% sofort), Boden-Upgrades
 * pro Feld (Farm-XP), Prestige (Bonus + größere Fläche), Offline-Wachstum, Best-Liste.
 * Tools: plant/water/soil/harvest per Tap; Drag&Drop wie gehabt. State: storage 'farm'. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyStorage, OfficeBuddyFarm, OfficeBuddyRender */

  const Farm = OfficeBuddyFarm;
  let state = Farm.defaultState();
  let tool = 'plant';
  let selectedSeed = 'carrot';
  let companion = null;
  let frame = 0;
  let lastSeenAt = Date.now();

  const grid = document.getElementById('farm-grid');
  const seedBar = document.getElementById('seed-bar');
  const msg = document.getElementById('msg');

  let saveTimer = 0;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      lastSeenAt = Date.now();
      await OfficeBuddyStorage.set(OfficeBuddyStorage.KEYS.farm, state);
    }, 200);
  }

  /* ---------- Render ---------- */

  function renderSeedBar() {
    seedBar.innerHTML = '';
    for (const crop of Object.values(Farm.CROPS)) {
      const locked = !Farm.isUnlocked(crop.id, state.bestLevel);
      const count = state.seeds[crop.id] || 0;
      const el = document.createElement('div');
      el.className = 'seed' + (tool === 'plant' && selectedSeed === crop.id ? ' selected' : '') + (locked ? ' locked' : '');
      el.draggable = !locked && count > 0 && tool === 'plant';
      const mins = Math.round(crop.growMs / 60000 * 10) / 10;
      el.innerHTML = '<span class="seed-icon">' + crop.icon + '</span>' +
        '<span class="seed-count">' + (locked ? '🔒 Lv ' + crop.unlockLevel : '×' + count) + '</span>' +
        '<span class="seed-count" style="opacity:0.7">' + mins + ' min</span>';
      el.title = crop.name + ' · ' + mins + ' min · ' + crop.xp + ' XP' + (locked ? ' · freigeschaltet ab Farm-Level ' + crop.unlockLevel : '');
      if (!locked) {
        el.addEventListener('click', () => {
          tool = 'plant';
          selectedSeed = crop.id;
          renderTools(); renderSeedBar();
        });
        el.addEventListener('dragstart', (e) => {
          e.dataTransfer.setData('text/plain', crop.id);
          tool = 'plant'; selectedSeed = crop.id;
          renderTools();
        });
      }
      seedBar.appendChild(el);
    }
  }

  function renderTools() {
    document.querySelectorAll('.tool').forEach((b) => {
      b.classList.toggle('selected', b.getAttribute('data-tool') === tool);
    });
    const canP = Farm.canPrestige(state);
    const btn = document.getElementById('btn-prestige');
    btn.style.display = canP ? '' : 'none';
    if (canP) btn.textContent = '♻️ Prestige (L' + (state.bestLevel) + ') → +' + Math.round(Farm.PRESTIGE_GROWTH_BONUS * 100) + '% permanent, +1 Reihe';
  }

  function renderLevel() {
    const next = Farm.FARM_XP_THRESHOLDS[state.level] !== undefined ? Farm.FARM_XP_THRESHOLDS[state.level] : null;
    const cur = Farm.FARM_XP_THRESHOLDS[state.level - 1] || 0;
    const pct = next === null ? 100 : Math.round(((state.xp - cur) / (next - cur)) * 100);
    document.getElementById('farm-level').textContent = 'Farm-Level ' + state.level + ' (Best L' + state.bestLevel + ') · ' + state.xp + ' XP' + (next !== null ? ' · nächster: ' + next : ' (MAX)');
    document.getElementById('farm-xpbar-fill').style.width = Math.max(0, Math.min(100, pct)) + '%';
    document.getElementById('farm-prestige').textContent =
      'Prestige ' + '⭐'.repeat(state.prestige) + (state.prestige > 0 ? ' — Wachstum +' + Math.round(Farm.PRESTIGE_GROWTH_BONUS * state.prestige * 100) + '%, Ertrag +' + Math.round(Farm.PRESTIGE_YIELD_BONUS * state.prestige * 100) + '%' : ' — ab L' + Farm.PRESTIGE_MIN_LEVEL + ' verfügbar');
    document.getElementById('field-info').textContent = Farm.plotCount(state.prestige) + ' Felder (' + Farm.COLS + '×' + Farm.rowsFor(state.prestige) + ')';
    renderTools();
  }

  async function renderBest() {
    const games = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games)) || {};
    const g = games.farm || {};
    const cur = Farm.encodeFarmScore(state);
    const best = Math.max(g.best || 0, cur);
    const b = Farm.decodeFarmScore(best);
    document.getElementById('best-list').innerHTML =
      'Aktuell: Prestige ' + state.prestige + ' · Level ' + state.level + ' · ' + state.xp + ' XP<br>' +
      '🏆 All-time Best: Prestige ' + b.prestige + ' · Level ' + b.level + ' · ' + b.xp + ' XP (' + best + ' P)';
  }

  function plotHtml(plot, now) {
    const crop = Farm.CROPS[plot.crop];
    const g = Farm.growth(plot, now, state.prestige);
    const water = Farm.waterActive(plot, now);
    const grown = g >= 1;
    return '<span class="crop-icon" style="font-size:' + Math.round(14 + 18 * g) + 'px">' + crop.icon + '</span>' +
      (water ? '<span class="water-drop" title="Boost aktiv">💧' + Math.ceil((plot.boostUntil - now) / 1000) + 's</span>' : '') +
      '<span class="soil-pips">' + '🟫'.repeat(plot.soil || 1) + '</span>' +
      '<div class="plot-bar"><div style="width:' + Math.round(g * 100) + '%"></div></div>' +
      (grown ? '<span class="ready">ERNTEN!</span>' : '');
  }

  function renderGrid() {
    const now = Date.now();
    grid.innerHTML = '';
    for (let i = 0; i < state.plots.length; i++) {
      const plot = state.plots[i];
      const cell = document.createElement('div');
      cell.className = 'plot' + (plot ? ' planted' : '');
      cell.dataset.index = i;
      cell.innerHTML = plot ? plotHtml(plot, now) : '<span class="plot-empty">·</span>';
      cell.addEventListener('click', () => onPlotClick(i));
      cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drop-target'); });
      cell.addEventListener('dragleave', () => cell.classList.remove('drop-target'));
      cell.addEventListener('drop', (e) => {
        e.preventDefault();
        cell.classList.remove('drop-target');
        const cropId = e.dataTransfer.getData('text/plain');
        if (cropId) doPlant(i, cropId);
      });
      grid.appendChild(cell);
    }
  }

  /* ---------- Aktionen ---------- */

  function onPlotClick(i) {
    const plot = state.plots[i];
    const now = Date.now();
    if (tool === 'water') {
      const r = Farm.water(state, i, now);
      msg.textContent = r.ok ? '💧 Boost aktiv: +25% sofort, 3× für 60 s' : 'Gießen nicht möglich: ' + r.error;
      if (r.ok) { saveSoon(); renderGrid(); }
      return;
    }
    if (tool === 'soil') {
      const r = Farm.upgradeSoil(state, i);
      msg.textContent = r.ok ? '⛏️ Boden Stufe ' + r.soil + ' (−' + r.cost + ' XP)' : 'Boden-Upgrade: ' + r.error;
      if (r.ok) { saveSoon(); renderGrid(); renderLevel(); renderBest(); }
      return;
    }
    if (tool === 'harvest' || (plot && Farm.isGrown(plot, now, state.prestige))) {
      if (plot && Farm.isGrown(plot, now, state.prestige)) doHarvest(i);
      else if (plot) msg.textContent = 'Noch nicht reif (' + Math.round(Farm.growth(plot, now, state.prestige) * 100) + '%)';
      else msg.textContent = 'Hier wächst nichts';
      return;
    }
    // plant
    if (!plot && selectedSeed) doPlant(i, selectedSeed);
    else if (plot) msg.textContent = 'Feld belegt — ernten oder anderes Werkzeug';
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
    msg.textContent = r.crop + ' geerntet: +' + r.xp + ' XP (×' + r.yieldMult.toFixed(2) + '), +' + r.seedGain + ' Saatgut' + (r.level > 1 ? ' · Level ' + r.level : '');
    saveSoon();
    renderSeedBar();
    renderGrid();
    renderLevel();
    renderBest();
    try {
      await OfficeBuddyApi.gameResult('farm', r.xp, Farm.encodeFarmScore(state), { level: state.level, score: Farm.encodeFarmScore(state) });
    } catch (e) { /* XP optional */ }
  }

  async function doPrestige() {
    const r = Farm.prestige(state);
    if (!r.ok) { msg.textContent = 'Prestige: ' + r.error; return; }
    msg.textContent = '♻️ Prestige ' + r.prestige + '! +' + Math.round(r.growthBonus * 100) + '% Wachstum permanent, Feld jetzt ' + r.plots + ' Felder';
    saveSoon();
    renderSeedBar();
    renderGrid();
    renderLevel();
    renderBest();
    try {
      await OfficeBuddyApi.gameResult('farm', 50, Farm.encodeFarmScore(state), { level: 1, score: Farm.encodeFarmScore(state) });
    } catch (e) {}
  }

  document.querySelectorAll('.tool').forEach((b) => {
    b.addEventListener('click', () => { tool = b.getAttribute('data-tool'); renderTools(); renderSeedBar(); });
  });
  document.getElementById('btn-prestige').addEventListener('click', () => {
    if (confirm('Prestige? XP/Level/Felder werden zurückgesetzt, Saatgut bleibt. Dafür: +25% Wachstum & +10% Ertrag permanent UND +1 Feld-Reihe (' + Farm.plotCount(state.prestige + 1) + ' Felder).')) doPrestige();
  });
  document.getElementById('back').addEventListener('click', () => { location.href = 'games.html'; });

  /* ---------- Companion-Decal ---------- */

  function tickDecal() {
    if (companion) {
      OfficeBuddyRender.drawCompanion(document.getElementById('buddy-decal'), {
        speciesId: companion.speciesId, color: companion.color, mood: companion.mood || 'happy', frame: frame++, anim: 'happy',
      });
    }
    setTimeout(tickDecal, 400);
  }

  /* ---------- Boot ---------- */

  (async () => {
    try {
      const raw = await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.farm);
      state = Farm.sanitizeFarm(raw);
      if (raw && raw.lastSeenAt) lastSeenAt = raw.lastSeenAt;
    } catch (e) {
      state = Farm.defaultState();
    }
    // Offline-Zusammenfassung
    const sum = Farm.offlineSummary(state, Date.now(), lastSeenAt);
    if (sum.ready > 0 || sum.growing > 0) {
      const b = document.getElementById('offline-banner');
      b.style.display = '';
      b.textContent = '🌙 Während du weg warst: ' + sum.ready + ' reif zum Ernten, ' + sum.growing + ' wachsen weiter (Offline-Wachstum läuft über Zeitstempel).';
    }
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) companion = res.companion;
    } catch (e) {}
    renderSeedBar();
    renderGrid();
    renderLevel();
    renderBest();
    tickDecal();
    setInterval(() => { renderGrid(); renderLevel(); }, 2000);
  })();
})();
