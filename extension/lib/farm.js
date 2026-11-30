/*
 * farm.js — Regeln fürs Minigame "Farming Simulator" (rein, UMD, node-testbar).
 * Grid 4x3, Drag&Drop/Saat-Leiste in der UI. Wachstum ist zeitstempelbasiert
 * (plantedAt) -> funktioniert offline: beim Oeffnen wird der Stand aus Date.now()
 * fortgeschrieben. Gießen (watered) verdoppelt das Wachstum und gibt +25% XP beim
 * Ernten. Farm-XP -> Farm-Level -> neue Kulturen (Unlock-Mechanismus).
 * Zustand wird unter storage key 'farm' persistiert (siehe sanitizeFarm).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyFarm = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const COLS = 4;
  const ROWS = 3;
  const PLOTS = COLS * ROWS;
  const WATER_GROWTH_MULT = 2;   // gegossen = doppelt so schnell
  const WATER_XP_BONUS = 0.25;   // +25% XP beim Ernten
  const START_SEEDS = { carrot: 5 };

  const CROPS = {
    carrot: { id: 'carrot', name: 'Karotte', icon: '🥕', growMs: 30000, xp: 5, seeds: [1, 2], unlockLevel: 1, color: '#e8833a' },
    tomato: { id: 'tomato', name: 'Tomate', icon: '🍅', growMs: 60000, xp: 10, seeds: [1, 2], unlockLevel: 2, color: '#e05252' },
    pumpkin: { id: 'pumpkin', name: 'Kürbis', icon: '🎃', growMs: 120000, xp: 25, seeds: [1, 3], unlockLevel: 3, color: '#f2a65a' },
    melon: { id: 'melon', name: 'Melone', icon: '🍉', growMs: 240000, xp: 50, seeds: [1, 3], unlockLevel: 5, color: '#7fc96b' },
  };

  const FARM_XP_THRESHOLDS = [0, 50, 150, 400, 900, 1600];

  function farmLevelForXp(xp) {
    let level = 1;
    for (let i = 0; i < FARM_XP_THRESHOLDS.length; i++) if (xp >= FARM_XP_THRESHOLDS[i]) level = i + 1;
    return level;
  }

  function unlockedCrops(level) {
    return Object.values(CROPS).filter((c) => c.unlockLevel <= Math.max(1, level));
  }

  function isUnlocked(cropId, level) {
    const c = CROPS[cropId];
    return !!c && c.unlockLevel <= Math.max(1, level);
  }

  function defaultState() {
    return { xp: 0, level: 1, seeds: Object.assign({}, START_SEEDS), plots: new Array(PLOTS).fill(null) };
  }

  // Robustes Laden: kaputte/teilweise Daten -> Default mit Sanitisierung.
  function sanitizeFarm(raw) {
    const s = defaultState();
    if (!raw || typeof raw !== 'object') return s;
    if (Number.isFinite(Number(raw.xp)) && Number(raw.xp) >= 0) s.xp = Math.floor(Number(raw.xp));
    s.level = farmLevelForXp(s.xp);
    if (raw.seeds && typeof raw.seeds === 'object') {
      for (const id of Object.keys(CROPS)) {
        const n = Math.floor(Number(raw.seeds[id]));
        if (Number.isFinite(n) && n >= 0) s.seeds[id] = n;
      }
    }
    if (Array.isArray(raw.plots)) {
      for (let i = 0; i < Math.min(PLOTS, raw.plots.length); i++) {
        const p = raw.plots[i];
        if (p && CROPS[p.crop] && Number.isFinite(Number(p.plantedAt))) {
          s.plots[i] = { crop: p.crop, plantedAt: Number(p.plantedAt), watered: p.watered === true };
        }
      }
    }
    return s;
  }

  function addFarmXp(state, xp) {
    state.xp = Math.max(0, Math.floor(state.xp + Math.max(0, xp)));
    state.level = farmLevelForXp(state.xp);
    return state;
  }

  // Wachstum 0..1 — rein aus Zeitstempeln (offline-tauglich).
  function growth(plot, now) {
    if (!plot || !CROPS[plot.crop] || !plot.plantedAt) return 0;
    const g = (now - plot.plantedAt) / CROPS[plot.crop].growMs;
    return Math.min(1, Math.max(0, plot.watered ? g * WATER_GROWTH_MULT : g));
  }

  function isGrown(plot, now) {
    return growth(plot, now) >= 1;
  }

  // Pflanzen: Slot frei, Saatgut vorhanden, Kultur freigeschaltet.
  function plant(state, index, cropId, now) {
    if (!Number.isInteger(index) || index < 0 || index >= PLOTS) return { ok: false, error: 'invalid plot' };
    const c = CROPS[cropId];
    if (!c) return { ok: false, error: 'unknown crop' };
    if (state.plots[index]) return { ok: false, error: 'occupied' };
    if (!isUnlocked(cropId, state.level)) return { ok: false, error: 'locked' };
    if ((state.seeds[cropId] || 0) <= 0) return { ok: false, error: 'no seeds' };
    state.seeds[cropId] -= 1;
    state.plots[index] = { crop: cropId, plantedAt: now, watered: false };
    return { ok: true };
  }

  // Gießen: einmalig pro Pflanze, verdoppelt Wachstum.
  function water(state, index) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    if (p.watered) return { ok: false, error: 'already watered' };
    p.watered = true;
    return { ok: true };
  }

  // Ernten: nur wenn ausgewachsen. Liefert XP (ggf. Wasser-Bonus) + Saatgut zurück.
  function harvest(state, index, now, rand) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    if (!isGrown(p, now)) return { ok: false, error: 'not grown', growth: growth(p, now) };
    const c = CROPS[p.crop];
    const r = typeof rand === 'function' ? rand() : Math.random();
    let xp = c.xp;
    if (p.watered) xp = Math.round(xp * (1 + WATER_XP_BONUS));
    const seedGain = c.seeds[0] + Math.floor(r * (c.seeds[1] - c.seeds[0] + 1));
    state.seeds[p.crop] = (state.seeds[p.crop] || 0) + seedGain;
    state.plots[index] = null;
    addFarmXp(state, xp);
    return { ok: true, xp, seedGain, level: state.level, crop: p.crop };
  }

  return {
    COLS, ROWS, PLOTS, CROPS, FARM_XP_THRESHOLDS, WATER_GROWTH_MULT, WATER_XP_BONUS, START_SEEDS,
    farmLevelForXp, unlockedCrops, isUnlocked, defaultState, sanitizeFarm, addFarmXp,
    growth, isGrown, plant, water, harvest,
  };
});
