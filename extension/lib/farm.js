/*
 * farm.js — Farming-Simulator v2 (Idle-Game), reine Regeln (UMD, node-testbar).
 *
 * - VIELE Kulturen mit langen Wachstumszeiten, Unlock über Farm-Level (bestLevel = jemals max).
 * - Gießen = Speed-Boost: +25% sofortiger Fortschritt + 3× Wachstum für 60 s (boostUntil).
 * - Boden pro Feld aufwertbar (soil 1..5): +25% Wachstum und +20% Ertrag pro Stufe, kostet Farm-XP.
 * - PRESTIGE ab Farm-Level 5: Reset (XP/Level/Felder), aber +25% permanently Wachstum pro
 *   Prestige UND +1 Feld-Reihe (bis 6 Reihen) — bigger field. Saatgut bleibt erhalten.
 * - Offline: Wachstum rein aus Zeitstempeln (plantedAt) — offline weiterwachsend.
 * - Best-Liste: score = prestige*10000 + level*100 + xp (encode/decodeFarmScore).
 * Zustand: storage key 'farm', sanitizeFarm migriert v1.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyFarm = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const COLS = 4;
  const ROWS_BASE = 3;
  const ROWS_MAX_EXTRA = 3;          // +1 Reihe pro Prestige, bis 6 Reihen
  const WATER_BOOST_MS = 60000;      // Gießen: 3× für 60 s
  const WATER_BOOST_MULT = 3;
  const WATER_INSTANT = 0.25;        // +25% sofort
  const SOIL_MAX = 5;
  const SOIL_GROWTH_PER_LV = 0.25;    // +25% Wachstum pro Bodenstufe
  const SOIL_YIELD_PER_LV = 0.20;     // +20% XP-Ertrag pro Bodenstufe
  const PRESTIGE_MIN_LEVEL = 5;
  const PRESTIGE_GROWTH_BONUS = 0.25; // +25% permanent pro Prestige
  const PRESTIGE_YIELD_BONUS = 0.10;  // +10% Ertrag pro Prestige
  const START_SEEDS = { carrot: 5 };

  const CROPS = {
    carrot: { id: 'carrot', name: 'Karotte', icon: '🥕', growMs: 30000, xp: 5, seeds: [1, 2], unlockLevel: 1, color: '#e8833a' },
    tomato: { id: 'tomato', name: 'Tomate', icon: '🍅', growMs: 120000, xp: 12, seeds: [1, 2], unlockLevel: 2, color: '#e05252' },
    potato: { id: 'potato', name: 'Kartoffel', icon: '🥔', growMs: 300000, xp: 25, seeds: [1, 2], unlockLevel: 3, color: '#c9a86a' },
    corn: { id: 'corn', name: 'Mais', icon: '🌽', growMs: 600000, xp: 50, seeds: [1, 3], unlockLevel: 4, color: '#f2d54a' },
    pumpkin: { id: 'pumpkin', name: 'Kürbis', icon: '🎃', growMs: 1200000, xp: 110, seeds: [1, 3], unlockLevel: 5, color: '#f2a65a' },
    pepper: { id: 'pepper', name: 'Chili', icon: '🌶️', growMs: 2700000, xp: 250, seeds: [1, 3], unlockLevel: 7, color: '#d43d2a' },
    melon: { id: 'melon', name: 'Melone', icon: '🍉', growMs: 5400000, xp: 500, seeds: [1, 4], unlockLevel: 9, color: '#7fc96b' },
    dragon: { id: 'dragon', name: 'Drachenfrucht', icon: '🐉', growMs: 14400000, xp: 2000, seeds: [2, 4], unlockLevel: 12, color: '#ff6fb5' },
  };

  // längere Level-Kurve (Idle-Progression), 15 Level
  const FARM_XP_THRESHOLDS = [0, 50, 150, 300, 600, 1000, 1500, 2500, 4000, 6500, 10000, 15000, 22000, 30000, 40000];

  function rowsFor(prestige) {
    return Math.min(ROWS_BASE + Math.max(0, prestige || 0), ROWS_BASE + ROWS_MAX_EXTRA);
  }
  function plotCount(prestige) { return COLS * rowsFor(prestige); }

  function farmLevelForXp(xp) {
    let level = 1;
    for (let i = 0; i < FARM_XP_THRESHOLDS.length; i++) if (xp >= FARM_XP_THRESHOLDS[i]) level = i + 1;
    return level;
  }

  function defaultState() {
    return { v: 2, xp: 0, level: 1, bestLevel: 1, prestige: 0, seeds: Object.assign({}, START_SEEDS), plots: new Array(plotCount(0)).fill(null) };
  }

  // v1 (alt) oder kaputt → v2 migrieren: bekannte Crops/Felder/Saatgut übernehmen, Rest default
  function sanitizeFarm(raw) {
    const s = defaultState();
    if (!raw || typeof raw !== 'object') return s;
    if (Number.isFinite(Number(raw.xp)) && Number(raw.xp) >= 0) s.xp = Math.floor(Number(raw.xp));
    s.level = farmLevelForXp(s.xp);
    s.bestLevel = Math.max(s.level, Math.floor(Number(raw.bestLevel) || 0) || s.level);
    if (Number.isFinite(Number(raw.prestige)) && Number(raw.prestige) >= 0) s.prestige = Math.floor(Number(raw.prestige));
    if (raw.seeds && typeof raw.seeds === 'object') {
      for (const id of Object.keys(CROPS)) {
        const n = Math.floor(Number(raw.seeds[id]));
        if (Number.isFinite(n) && n >= 0) s.seeds[id] = n;
      }
    }
    const nPlots = plotCount(s.prestige);
    if (Array.isArray(raw.plots)) {
      for (let i = 0; i < Math.min(nPlots, raw.plots.length); i++) {
        const p = raw.plots[i];
        if (p && CROPS[p.crop] && Number.isFinite(Number(p.plantedAt))) {
          s.plots[i] = {
            crop: p.crop,
            plantedAt: Number(p.plantedAt),
            boostUntil: Number(p.boostUntil) || 0,
            bonus: Math.min(1, Math.max(0, Number(p.bonus) || 0)),
            soil: Math.max(1, Math.min(SOIL_MAX, Math.floor(Number(p.soil) || 1))),
          };
        }
      }
    }
    while (s.plots.length < nPlots) s.plots.push(null);
    return s;
  }

  function addFarmXp(state, xp) {
    state.xp = Math.max(0, Math.floor(state.xp + Math.max(0, xp)));
    state.level = farmLevelForXp(state.xp);
    state.bestLevel = Math.max(state.bestLevel || 1, state.level);
    return state;
  }

  function unlockedCrops(bestLevel) {
    return Object.values(CROPS).filter((c) => c.unlockLevel <= Math.max(1, bestLevel || 1));
  }
  function isUnlocked(cropId, bestLevel) {
    const c = CROPS[cropId];
    return !!c && c.unlockLevel <= Math.max(1, bestLevel || 1);
  }

  /* ---------- Wachstum (rein aus Zeitstempeln → offline) ---------- */

  function soilGrowthMult(soil) { return 1 + SOIL_GROWTH_PER_LV * ((soil || 1) - 1); }
  function prestigeGrowthMult(prestige) { return 1 + PRESTIGE_GROWTH_BONUS * (prestige || 0); }
  function waterActive(plot, now) { return !!plot && now < (plot.boostUntil || 0); }

  // 0..1 — Boden-Level, Prestige-Bonus, Wasser-Boost (3× für 60 s) und Instant-Bonus
  function growth(plot, now, prestige) {
    if (!plot || !CROPS[plot.crop] || !plot.plantedAt) return 0;
    const c = CROPS[plot.crop];
    const rate = (1 / c.growMs) * soilGrowthMult(plot.soil) * prestigeGrowthMult(prestige) * (waterActive(plot, now) ? WATER_BOOST_MULT : 1);
    return Math.min(1, Math.max(0, (now - plot.plantedAt) * rate + (plot.bonus || 0)));
  }
  function isGrown(plot, now, prestige) { return growth(plot, now, prestige) >= 1; }

  /* ---------- Aktionen ---------- */

  function plant(state, index, cropId, now) {
    if (!Number.isInteger(index) || index < 0 || index >= state.plots.length) return { ok: false, error: 'invalid plot' };
    const c = CROPS[cropId];
    if (!c) return { ok: false, error: 'unknown crop' };
    if (state.plots[index]) return { ok: false, error: 'occupied' };
    if (!isUnlocked(cropId, state.bestLevel)) return { ok: false, error: 'locked' };
    if ((state.seeds[cropId] || 0) <= 0) return { ok: false, error: 'no seeds' };
    state.seeds[cropId] -= 1;
    state.plots[index] = { crop: cropId, plantedAt: now, boostUntil: 0, bonus: 0, soil: 1 };
    return { ok: true };
  }

  // Gießen: Boost 60 s lang aktiv; vorher nicht erneut möglich.
  function water(state, index, now) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    if (isGrown(p, now, state.prestige)) return { ok: false, error: 'already grown' };
    if (now < (p.boostUntil || 0)) return { ok: false, error: 'boost active', until: p.boostUntil };
    p.boostUntil = now + WATER_BOOST_MS;
    p.bonus = Math.min(1, (p.bonus || 0) + WATER_INSTANT);
    return { ok: true, until: p.boostUntil };
  }

  function soilUpgradeCost(soil) { return 25 * (soil || 1); } // Farm-XP

  function upgradeSoil(state, index) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    if ((p.soil || 1) >= SOIL_MAX) return { ok: false, error: 'max soil' };
    const cost = soilUpgradeCost(p.soil);
    if (state.xp < cost) return { ok: false, error: 'not enough xp', cost };
    state.xp -= cost;
    p.soil = (p.soil || 1) + 1;
    return { ok: true, soil: p.soil, cost };
  }

  // Ernten: XP mit Boden-/Prestige-Ertragsboni, Saatgut zurück, Farm-XP + Level.
  function harvest(state, index, now, rand) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    if (!isGrown(p, now, state.prestige)) return { ok: false, error: 'not grown', growth: growth(p, now, state.prestige) };
    const c = CROPS[p.crop];
    const r = typeof rand === 'function' ? rand() : Math.random();
    const yieldMult = (1 + SOIL_YIELD_PER_LV * ((p.soil || 1) - 1)) * (1 + PRESTIGE_YIELD_BONUS * (state.prestige || 0));
    const xp = Math.round(c.xp * yieldMult);
    const seedGain = c.seeds[0] + Math.floor(r * (c.seeds[1] - c.seeds[0] + 1));
    state.seeds[p.crop] = (state.seeds[p.crop] || 0) + seedGain;
    state.plots[index] = null;
    addFarmXp(state, xp);
    return { ok: true, xp, seedGain, level: state.level, crop: p.crop, yieldMult };
  }

  /* ---------- Prestige ---------- */

  function canPrestige(state) {
    return (state.bestLevel || state.level) >= PRESTIGE_MIN_LEVEL;
  }

  // Prestige: XP/Level/Felder zurücksetzen, Saatgut bleibt; +1 Reihe (bigger field),
  // permanenter Wachstumsbonus +25%/Prestige, Ertrag +10%/Prestige.
  function prestige(state) {
    if (!canPrestige(state)) return { ok: false, error: 'level ' + PRESTIGE_MIN_LEVEL + ' nötig (bestLevel=' + (state.bestLevel || state.level) + ')' };
    state.prestige = (state.prestige || 0) + 1;
    state.xp = 0;
    state.level = 1;
    const nPlots = plotCount(state.prestige);
    state.plots = new Array(nPlots).fill(null);
    return {
      ok: true,
      prestige: state.prestige,
      growthBonus: PRESTIGE_GROWTH_BONUS * state.prestige,
      yieldBonus: PRESTIGE_YIELD_BONUS * state.prestige,
      rows: rowsFor(state.prestige),
      plots: nPlots,
    };
  }

  /* ---------- Best-Liste ---------- */

  function encodeFarmScore(state) {
    return (state.prestige || 0) * 10000 + (state.level || 1) * 100 + Math.floor(state.xp || 0);
  }
  function decodeFarmScore(score) {
    const s = Math.max(0, Math.floor(Number(score) || 0));
    return { prestige: Math.floor(s / 10000), level: Math.floor((s % 10000) / 100), xp: s % 100 };
  }

  // Offline-Zusammenfassung: was ist seit `lastSeen` gereift?
  function offlineSummary(state, now, lastSeen) {
    let ready = 0, growing = 0;
    for (const p of state.plots) {
      if (!p) continue;
      if (isGrown(p, now, state.prestige)) ready++;
      else if (p.plantedAt <= (lastSeen || 0) && !isGrown(p, lastSeen || 0, state.prestige)) growing++;
    }
    return { ready, growing };
  }

  return {
    COLS, ROWS_BASE, ROWS_MAX_EXTRA, WATER_BOOST_MS, WATER_BOOST_MULT, WATER_INSTANT,
    SOIL_MAX, SOIL_GROWTH_PER_LV, SOIL_YIELD_PER_LV, PRESTIGE_MIN_LEVEL, PRESTIGE_GROWTH_BONUS, PRESTIGE_YIELD_BONUS,
    START_SEEDS, CROPS, FARM_XP_THRESHOLDS,
    rowsFor, plotCount, farmLevelForXp, defaultState, sanitizeFarm, addFarmXp,
    unlockedCrops, isUnlocked, soilGrowthMult, prestigeGrowthMult, waterActive,
    growth, isGrown, plant, water, soilUpgradeCost, upgradeSoil, harvest,
    canPrestige, prestige, encodeFarmScore, decodeFarmScore, offlineSummary,
  };
});
