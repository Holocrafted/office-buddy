/* farm.js — Farm v3 (Idle): Kulturen, Währung 🪙 (Ernten → Inventar → verkaufen), Shop
 * (Saatgut/Boden/Gießkanne), persistenter Boden pro Feld, Gießen-Boost skaliert mit Kanne,
 * Prestige ab aktuellem L5 ( komplettes Reset, nur Feldgröße + Bonus bleiben), Offline-Wachstum.
 * Tools: plant/water/soil/harvest + Ernte alles per Tap; Drag&Drop wie gehabt. State: storage 'farm'. */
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
      el.title = crop.name + ' · ' + mins + ' min · ' + crop.xp + ' XP · verkauft: ' + crop.sell + ' 🪙' + (locked ? ' · freigeschaltet ab Farm-Level ' + crop.unlockLevel : '');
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

  function renderShop() {
    const inv = document.getElementById('shop-inventory');
    const entries = Object.values(Farm.CROPS).filter((c) => (state.inventory[c.id] || 0) > 0);
    if (entries.length === 0) {
      inv.textContent = 'Inventar leer — ernte zuerst!';
      inv.className = 'muted';
    } else {
      inv.className = '';
      inv.innerHTML = '';
      for (const c of entries) {
        const n = state.inventory[c.id];
        const row = document.createElement('div');
        row.className = 'shop-row';
        row.innerHTML = '<span>' + c.icon + ' ' + c.name + ' ×' + n + '</span>' +
          '<button class="secondary" data-sell="' + c.id + '">+' + (n * c.sell) + ' 🪙</button>';
        row.querySelector('button').addEventListener('click', () => doSell(c.id));
        inv.appendChild(row);
      }
    }

    const seedsEl = document.getElementById('shop-seeds');
    seedsEl.innerHTML = '<b style="font-size:11px">Saatgut kaufen</b>';
    for (const c of Farm.unlockedCrops(state.bestLevel)) {
      const row = document.createElement('div');
      row.className = 'shop-row';
      row.innerHTML = '<span>' + c.icon + ' ' + c.name + ' ×' + (state.seeds[c.id] || 0) + '</span>' +
        '<button class="secondary" data-buy="' + c.id + '"' + (state.coins < c.seedCost ? ' disabled' : '') + '>' + c.seedCost + ' 🪙</button>';
      row.querySelector('button').addEventListener('click', () => doBuySeed(c.id));
      seedsEl.appendChild(row);
    }

    const upEl = document.getElementById('shop-upgrades');
    upEl.innerHTML = '<b style="font-size:11px">Upgrades</b>';
    const can = state.upgrades.can || 0;
    const wp = Farm.waterParams(state);
    const canRow = document.createElement('div');
    canRow.className = 'shop-row';
    const canCost = can >= Farm.CAN_MAX ? null : Farm.canUpgradeCost(can);
    canRow.innerHTML = '<span>🚿 Gießkanne L' + can + ' (' + wp.mult + '×/' + Math.round(wp.ms / 1000) + 's)</span>' +
      (canCost === null ? '<span class="muted">MAX</span>' :
        '<button class="secondary" id="btn-upgrade-can"' + (state.coins < canCost ? ' disabled' : '') + '>' + canCost + ' 🪙</button>');
    if (canCost !== null) canRow.querySelector('button').addEventListener('click', doUpgradeCan);
    upEl.appendChild(canRow);
  }

  function renderTools() {
    document.querySelectorAll('.tool').forEach((b) => {
      b.classList.toggle('selected', b.getAttribute('data-tool') === tool);
    });
    const canP = Farm.canPrestige(state);
    const btn = document.getElementById('btn-prestige');
    btn.style.display = canP ? '' : 'none';
    if (canP) btn.textContent = '♻️ Prestige (L' + state.level + ') → +' + Math.round(Farm.PRESTIGE_GROWTH_BONUS * 100) + '% permanent, +1 Reihe';
  }

  function renderLevel() {
    const next = Farm.FARM_XP_THRESHOLDS[state.level] !== undefined ? Farm.FARM_XP_THRESHOLDS[state.level] : null;
    const cur = Farm.FARM_XP_THRESHOLDS[state.level - 1] || 0;
    const pct = next === null ? 100 : Math.round(((state.xp - cur) / (next - cur)) * 100);
    document.getElementById('farm-level').textContent = 'Farm-Level ' + state.level + ' (Best L' + state.bestLevel + ') · ' + state.xp + ' XP' + (next !== null ? ' · nächster: ' + next : ' (MAX)');
    document.getElementById('farm-xpbar-fill').style.width = Math.max(0, Math.min(100, pct)) + '%';
    document.getElementById('farm-coins').textContent = '🪙 ' + state.coins + ' Coins';
    document.getElementById('farm-prestige').textContent =
      'Prestige ' + '⭑'.repeat(state.prestige) + (state.prestige > 0 ? ' — Wachstum +' + Math.round(Farm.PRESTIGE_GROWTH_BONUS * state.prestige * 100) + '%, Ertrag +' + Math.round(Farm.PRESTIGE_YIELD_BONUS * state.prestige * 100) + '%' : ' — ab L' + Farm.PRESTIGE_MIN_LEVEL + ' verfügbar');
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

  function floatGain(cell, text) {
    const el = document.createElement('span');
    el.className = 'float-gain';
    el.textContent = text;
    cell.appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }

  function plotHtml(plot, now, i) {
    const crop = Farm.CROPS[plot.crop];
    const soil = Farm.soilAt(state, i);
    const g = Farm.growth(plot, now, state.prestige, soil);
    const water = Farm.waterActive(plot, now);
    const grown = g >= 1;
    return '<span class="crop-icon" style="font-size:' + Math.round(14 + 18 * g) + 'px">' + crop.icon + '</span>' +
      (water ? '<span class="water-drop" title="Boost aktiv">💧' + Math.ceil((plot.boostUntil - now) / 1000) + 's</span>' : '') +
      '<span class="soil-pips">' + '🟫'.repeat(soil) + '</span>' +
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
      cell.innerHTML = plot ? plotHtml(plot, now, i) : '<span class="plot-empty">·</span>';
      cell.addEventListener('click', () => onPlotClick(i, cell));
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

  function onPlotClick(i, cell) {
    const plot = state.plots[i];
    const now = Date.now();
    if (tool === 'water') {
      const r = Farm.water(state, i, now);
      msg.textContent = r.ok ? '💧 Boost aktiv: +' + Math.round(Farm.waterParams(state).instant * 100) + '% sofort, ' + r.mult + '× für ' + Math.round(r.ms / 1000) + ' s' : 'Gießen nicht möglich: ' + r.error;
      if (r.ok) { saveSoon(); renderGrid(); }
      return;
    }
    if (tool === 'soil') {
      const r = Farm.upgradeSoil(state, i);
      msg.textContent = r.ok ? '⛏️ Boden Stufe ' + r.soil + ' (−' + r.cost + ' 🪙) — bleibt beim Neupflanzen' : 'Boden-Upgrade: ' + r.error + (r.cost ? ' (braucht ' + r.cost + ' 🪙)' : '');
      if (r.ok) { saveSoon(); renderGrid(); renderLevel(); renderShop(); }
      return;
    }
    if (tool === 'harvest' || (plot && Farm.isGrown(plot, now, state.prestige, Farm.soilAt(state, i)))) {
      if (plot && Farm.isGrown(plot, now, state.prestige, Farm.soilAt(state, i))) doHarvest(i, cell);
      else if (plot) msg.textContent = 'Noch nicht reif (' + Math.round(Farm.growth(plot, now, state.prestige, Farm.soilAt(state, i)) * 100) + '%)';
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
    msg.textContent = Farm.CROPS[cropId].icon + ' gepflanzt (Boden L' + Farm.soilAt(state, i) + ')';
    saveSoon();
    renderSeedBar();
    renderGrid();
  }

  async function doHarvest(i, cell) {
    const r = Farm.harvest(state, i, Date.now(), Math.random);
    if (!r.ok) return;
    const c = Farm.CROPS[r.crop];
    msg.textContent = c.icon + ' geerntet: +' + r.products + ' ' + c.name + ' (inventar), +' + r.xp + ' XP (×' + r.yieldMult.toFixed(2) + ')' + (r.level > 1 ? ' · Level ' + r.level : '');
    if (cell) floatGain(cell, '+' + r.products + c.icon);
    saveSoon();
    renderSeedBar();
    renderGrid();
    renderLevel();
    renderShop();
    renderBest();
    try {
      await OfficeBuddyApi.gameResult('farm', r.xp, Farm.encodeFarmScore(state), { level: state.level, score: Farm.encodeFarmScore(state) });
    } catch (e) { /* XP optional */ }
  }

  function doHarvestAll() {
    const now = Date.now();
    let n = 0, xp = 0, products = 0;
    for (let i = 0; i < state.plots.length; i++) {
      const p = state.plots[i];
      if (p && Farm.isGrown(p, now, state.prestige, Farm.soilAt(state, i))) {
        const r = Farm.harvest(state, i, now, Math.random);
        if (r.ok) { n++; xp += r.xp; products += r.products; }
      }
    }
    if (n === 0) { msg.textContent = 'Nichts reif zum Ernten'; return; }
    msg.textContent = '🌾 Ernte alles: ' + n + ' Felder, +' + products + ' Produkte, +' + xp + ' XP';
    saveSoon();
    renderSeedBar();
    renderGrid();
    renderLevel();
    renderShop();
    renderBest();
  }

  function doSell(cropId) {
    const r = Farm.sell(state, cropId);
    msg.textContent = r.ok ? '💰 Verkauft: +' + r.coins + ' 🪙 (jetzt ' + r.total + ')' : 'Verkaufen: ' + r.error;
    if (r.ok) { saveSoon(); renderShop(); renderLevel(); }
  }

  function doSellAll() {
    const r = Farm.sellAll(state);
    msg.textContent = r.amount > 0 ? '💰 Alles verkauft: +' + r.coins + ' 🪙 (jetzt ' + r.total + ')' : 'Inventar leer';
    if (r.amount > 0) { saveSoon(); renderShop(); renderLevel(); }
  }

  function doBuySeed(cropId) {
    const r = Farm.buySeed(state, cropId);
    const c = Farm.CROPS[cropId];
    msg.textContent = r.ok ? c.icon + ' Saatgut gekauft (−' + r.cost + ' 🪙, jetzt ×' + r.seeds + ')' : 'Kaufen: ' + r.error + (r.cost ? ' (braucht ' + r.cost + ' 🪙)' : '');
    if (r.ok) { saveSoon(); renderShop(); renderSeedBar(); renderLevel(); }
  }

  function doUpgradeCan() {
    const r = Farm.upgradeCan(state);
    if (!r.ok) { msg.textContent = 'Gießkanne: ' + r.error + (r.cost ? ' (braucht ' + r.cost + ' 🪙)' : ''); return; }
    const wp = Farm.waterParams(state);
    msg.textContent = '🚿 Gießkanne L' + r.can + ' (−' + r.cost + ' 🪙): ' + wp.mult + '× für ' + Math.round(wp.ms / 1000) + ' s';
    saveSoon();
    renderShop();
    renderLevel();
  }

  async function doPrestige() {
    const r = Farm.prestige(state);
    if (!r.ok) { msg.textContent = 'Prestige: ' + r.error; return; }
    msg.textContent = '♻️ Prestige ' + r.prestige + '! Alles zurückgesetzt — dafür +' + Math.round(r.growthBonus * 100) + '% Wachstum permanent und Feld jetzt ' + r.plots + ' Felder';
    saveSoon();
    renderSeedBar();
    renderGrid();
    renderLevel();
    renderShop();
    renderBest();
    try {
      await OfficeBuddyApi.gameResult('farm', 50, Farm.encodeFarmScore(state), { level: 1, score: Farm.encodeFarmScore(state) });
    } catch (e) {}
  }

  document.querySelectorAll('.tool').forEach((b) => {
    b.addEventListener('click', () => { tool = b.getAttribute('data-tool'); renderTools(); renderSeedBar(); });
  });
  document.getElementById('btn-harvest-all').addEventListener('click', doHarvestAll);
  document.getElementById('btn-sell-all').addEventListener('click', doSellAll);
  document.getElementById('btn-prestige').addEventListener('click', () => {
    if (confirm('Prestige? XP/Level/Coins/Saatgut/Inventar/Boden/Upgrades/Felder werden zur\u00fcckgesetzt. Daf\u00fcr: +25% Wachstum & +10% Ertrag permanent UND +1 Feld-Reihe (' + Farm.plotCount(state.prestige + 1) + ' Felder).')) doPrestige();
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
    renderShop();
    renderBest();
    tickDecal();
    setInterval(() => { renderGrid(); renderLevel(); }, 2000);
  })();
})();
