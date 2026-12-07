/*
 * farm.js — Farming-Simulator v3 (Idle-Game), reine Regeln (UMD, node-testbar).
 *
 * - VIELE Kulturen mit langen Wachstumszeiten, Unlock über Farm-Level (bestLevel = jemals max).
 * - Start-Saatgut für ALLE Kulturen (locked bis Level) — obere Level-Seeds sofort da.
 * - Währung 🪙: Ernten landen als Produkte im Inventar, Verkauf bringt Coins. Shop: Saatgut
 *   (unlocked) + Boden-Upgrade + Gießkanne-Upgrade (länger/stärkerer Boost) kaufbar.
 * - Gießen = Speed-Boost: sofortiger Fortschritt + Multiplikator für eine Zeit (boostUntil),
 *   skaliert mit Gießkanne-Level.
 * - Boden pro FELD (soil[] persistent, nicht pro Pflanze): bleibt beim Neupflanzen erhalten,
 *   kostet Coins. +25% Wachstum und +20% Ertrag pro Stufe.
 * - PRESTIGE ab Farm-Level 5 (aktueller Level!): komplettes Reset (XP/Level/bestLevel/Coins/
 *   Saatgut/Inventar/Boden/Upgrades/Felder), nur Prestige-Zahl, +1 Feld-Reihe (bis 6 Reihen)
 *   und permanenter Wachstums-/Ertrag-Bonus bleiben.
 * - Offline: Wachstum rein aus Zeitstempeln (plantedAt) — offline weiterwachsend.
 * - Best-Liste: score = prestige*10000 + level*100 + xp (encode/decodeFarmScore).
 * Zustand: storage key 'farm', sanitizeFarm migriert v1/v2.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyFarm = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const VERSION = 3;
  const COLS = 4;
  const ROWS_BASE = 3;
  const ROWS_MAX_EXTRA = 3;          // +1 Reihe pro Prestige, bis 6 Reihen
  const WATER_BOOST_MS = 60000;      // Gießen-Basis: 3× für 60 s
  const WATER_BOOST_MULT = 3;
  const WATER_INSTANT = 0.25;        // +25% sofort
  const CAN_MAX = 5;                 // Gießkanne-Level
  const CAN_MS_PER_LV = 20000;       // +20 s Boost-Dauer pro Stufe
  const CAN_MULT_PER_LV = 1;         // +1× Boost-Multiplikator pro Stufe
  const CAN_INSTANT_PER_LV = 0.05;   // +5% Sofort-Bonus pro Stufe
  const SOIL_MAX = 5;
  const SOIL_GROWTH_PER_LV = 0.25;   // +25% Wachstum pro Bodenstufe
  const SOIL_YIELD_PER_LV = 0.20;    // +20% Ertrag pro Bodenstufe
  const SOIL_COST_BASE = 10;         // Boden-Upgrade: 10 × Stufe Coins (10/20/30/40)
  const PRESTIGE_MIN_LEVEL = 5;
  const PRESTIGE_GROWTH_BONUS = 0.25; // +25% permanent pro Prestige
  const PRESTIGE_YIELD_BONUS = 0.10;  // +10% Ertrag pro Prestige
  const START_COINS = 20;
  const START_SEEDS = { carrot: 5, tomato: 3, potato: 3, corn: 2, pumpkin: 2, pepper: 2, melon: 1, dragon: 1 };

  const CROPS = {
    carrot: { id: 'carrot', name: 'Karotte', icon: '🥕', growMs: 30000, xp: 5, sell: 3, seedCost: 8, unlockLevel: 1, color: '#e8833a' },
    tomato: { id: 'tomato', name: 'Tomate', icon: '🍅', growMs: 120000, xp: 12, sell: 6, seedCost: 18, unlockLevel: 2, color: '#e05252' },
    potato: { id: 'potato', name: 'Kartoffel', icon: '🥔', growMs: 300000, xp: 25, sell: 12, seedCost: 40, unlockLevel: 3, color: '#c9a86a' },
    corn: { id: 'corn', name: 'Mais', icon: '🌽', growMs: 600000, xp: 50, sell: 25, seedCost: 90, unlockLevel: 4, color: '#f2d54a' },
    pumpkin: { id: 'pumpkin', name: 'Kürbis', icon: '🎃', growMs: 1200000, xp: 110, sell: 55, seedCost: 200, unlockLevel: 5, color: '#f2a65a' },
    pepper: { id: 'pepper', name: 'Chili', icon: '🌶️', growMs: 2700000, xp: 250, sell: 120, seedCost: 450, unlockLevel: 7, color: '#d43d2a' },
    melon: { id: 'melon', name: 'Melone', icon: '🍉', growMs: 5400000, xp: 500, sell: 250, seedCost: 950, unlockLevel: 9, color: '#7fc96b' },
    dragon: { id: 'dragon', name: 'Drachenfrucht', icon: '🐉', growMs: 14400000, xp: 2000, sell: 1000, seedCost: 4000, unlockLevel: 12, color: '#ff6fb5' },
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
    const n = plotCount(0);
    return {
      v: VERSION, xp: 0, level: 1, bestLevel: 1, prestige: 0,
      coins: START_COINS, seeds: Object.assign({}, START_SEEDS),
      inventory: {}, upgrades: { can: 0 },
      soil: new Array(n).fill(1), plots: new Array(n).fill(null),
    };
  }

  // v1/v2 (alt) oder kaputt → v3 migrieren: XP/Prestige/Seeds/Plots übernehmen, Soil pro Feld
  // aus v2-Plots, Rest (Coins/Inventar/Upgrades) mit Defaults.
  function sanitizeFarm(raw) {
    const s = defaultState();
    if (!raw || typeof raw !== 'object') return s;
    if (Number.isFinite(Number(raw.xp)) && Number(raw.xp) >= 0) s.xp = Math.floor(Number(raw.xp));
    s.level = farmLevelForXp(s.xp);
    s.bestLevel = Math.max(s.level, Math.floor(Number(raw.bestLevel) || 0) || s.level);
    if (Number.isFinite(Number(raw.prestige)) && Number(raw.prestige) >= 0) s.prestige = Math.floor(Number(raw.prestige));
    if (Number.isFinite(Number(raw.coins)) && Number(raw.coins) >= 0) s.coins = Math.floor(Number(raw.coins));
    if (raw.seeds && typeof raw.seeds === 'object') {
      for (const id of Object.keys(CROPS)) {
        const n = Math.floor(Number(raw.seeds[id]));
        if (Number.isFinite(n) && n >= 0) s.seeds[id] = n;
      }
    }
    if (raw.inventory && typeof raw.inventory === 'object') {
      for (const id of Object.keys(CROPS)) {
        const n = Math.floor(Number(raw.inventory[id]));
        if (Number.isFinite(n) && n > 0) s.inventory[id] = n;
      }
    }
    if (raw.upgrades && typeof raw.upgrades === 'object') {
      const can = Math.floor(Number(raw.upgrades.can));
      if (Number.isFinite(can)) s.upgrades.can = Math.max(0, Math.min(CAN_MAX, can));
    }
    const nPlots = plotCount(s.prestige);
    if (Array.isArray(raw.soil)) {
      for (let i = 0; i < Math.min(nPlots, raw.soil.length); i++) {
        const lv = Math.floor(Number(raw.soil[i]));
        if (Number.isFinite(lv)) s.soil[i] = Math.max(1, Math.min(SOIL_MAX, lv));
      }
    }
    if (Array.isArray(raw.plots)) {
      for (let i = 0; i < Math.min(nPlots, raw.plots.length); i++) {
        const p = raw.plots[i];
        if (p && CROPS[p.crop] && Number.isFinite(Number(p.plantedAt))) {
          s.plots[i] = {
            crop: p.crop,
            plantedAt: Number(p.plantedAt),
            boostUntil: Number(p.boostUntil) || 0,
            bonus: Math.min(1, Math.max(0, Number(p.bonus) || 0)),
          };
          // v2: Soil hing an der Pflanze → ins Feld-Level übernehmen
          if (raw.v !== VERSION) {
            const lv = Math.floor(Number(p.soil));
            if (Number.isFinite(lv)) s.soil[i] = Math.max(1, Math.min(SOIL_MAX, lv));
          }
        }
      }
    }
    while (s.plots.length < nPlots) s.plots.push(null);
    while (s.soil.length < nPlots) s.soil.push(1);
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

  function soilAt(state, index) { return (state.soil && state.soil[index]) || 1; }
  function soilGrowthMult(soil) { return 1 + SOIL_GROWTH_PER_LV * ((soil || 1) - 1); }
  function prestigeGrowthMult(prestige) { return 1 + PRESTIGE_GROWTH_BONUS * (prestige || 0); }
  function waterActive(plot, now) { return !!plot && now < (plot.boostUntil || 0); }

  // Gießkanne-Level: Boost-Dauer/-Stärke/Sofort-Bonus
  function waterParams(state) {
    const can = (state.upgrades && state.upgrades.can) || 0;
    return {
      ms: WATER_BOOST_MS + CAN_MS_PER_LV * can,
      mult: WATER_BOOST_MULT + CAN_MULT_PER_LV * can,
      instant: WATER_INSTANT + CAN_INSTANT_PER_LV * can,
    };
  }
  function canUpgradeCost(can) { return Math.round(40 * Math.pow(3, can || 0)); } // 40/120/360/…

  // 0..1 — Boden-Level, Prestige-Bonus, Wasser-Boost und Instant-Bonus
  function growth(plot, now, prestige, soil) {
    if (!plot || !CROPS[plot.crop] || !plot.plantedAt) return 0;
    const c = CROPS[plot.crop];
    const rate = (1 / c.growMs) * soilGrowthMult(soil) * prestigeGrowthMult(prestige) * (waterActive(plot, now) ? WATER_BOOST_MULT : 1);
    return Math.min(1, Math.max(0, (now - plot.plantedAt) * rate + (plot.bonus || 0)));
  }
  function isGrown(plot, now, prestige, soil) { return growth(plot, now, prestige, soil) >= 1; }

  /* ---------- Aktionen ---------- */

  function plant(state, index, cropId, now) {
    if (!Number.isInteger(index) || index < 0 || index >= state.plots.length) return { ok: false, error: 'invalid plot' };
    const c = CROPS[cropId];
    if (!c) return { ok: false, error: 'unknown crop' };
    if (state.plots[index]) return { ok: false, error: 'occupied' };
    if (!isUnlocked(cropId, state.bestLevel)) return { ok: false, error: 'locked' };
    if ((state.seeds[cropId] || 0) <= 0) return { ok: false, error: 'no seeds' };
    state.seeds[cropId] -= 1;
    // Boden bleibt am Feld — Neupflanzen erbt die Bodenstufe
    state.plots[index] = { crop: cropId, plantedAt: now, boostUntil: 0, bonus: 0 };
    return { ok: true };
  }

  // Gießen: Boost aktiv für waterParams(state).ms; vorher nicht erneut möglich.
  function water(state, index, now) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    if (isGrown(p, now, state.prestige, soilAt(state, index))) return { ok: false, error: 'already grown' };
    if (now < (p.boostUntil || 0)) return { ok: false, error: 'boost active', until: p.boostUntil };
    const wp = waterParams(state);
    p.boostUntil = now + wp.ms;
    p.bonus = Math.min(1, (p.bonus || 0) + wp.instant);
    return { ok: true, until: p.boostUntil, mult: wp.mult, ms: wp.ms };
  }

  function soilUpgradeCost(soil) { return SOIL_COST_BASE * (soil || 1); } // Coins

  // Boden-Upgrade pro FELD (auch leer): kostet Coins, bleibt beim Neupflanzen erhalten.
  function upgradeSoil(state, index) {
    if (!Number.isInteger(index) || index < 0 || index >= state.plots.length) return { ok: false, error: 'invalid plot' };
    const soil = soilAt(state, index);
    if (soil >= SOIL_MAX) return { ok: false, error: 'max soil' };
    const cost = soilUpgradeCost(soil);
    if (state.coins < cost) return { ok: false, error: 'not enough coins', cost };
    state.coins -= cost;
    state.soil[index] = soil + 1;
    return { ok: true, soil: soil + 1, cost };
  }

  // Gießkanne-Upgrade: längerer + stärkerer Boost. Kostet Coins.
  function upgradeCan(state) {
    const can = (state.upgrades && state.upgrades.can) || 0;
    if (can >= CAN_MAX) return { ok: false, error: 'max can' };
    const cost = canUpgradeCost(can);
    if (state.coins < cost) return { ok: false, error: 'not enough coins', cost };
    state.coins -= cost;
    state.upgrades.can = can + 1;
    return { ok: true, can: can + 1, cost };
  }

  // Ernten: Produkte ins Inventar (Boden-/Prestige-Ertragsboni), Farm-XP + Level.
  // Saatgut gibt es nicht mehr direkt — dafür kaufbar im Shop.
  function harvest(state, index, now, rand) {
    const p = state.plots[index];
    if (!p) return { ok: false, error: 'empty' };
    const soil = soilAt(state, index);
    if (!isGrown(p, now, state.prestige, soil)) return { ok: false, error: 'not grown', growth: growth(p, now, state.prestige, soil) };
    const c = CROPS[p.crop];
    const r = typeof rand === 'function' ? rand() : Math.random();
    const yieldMult = (1 + SOIL_YIELD_PER_LV * (soil - 1)) * (1 + PRESTIGE_YIELD_BONUS * (state.prestige || 0));
    const xp = Math.round(c.xp * yieldMult);
    const products = Math.max(1, Math.round((1 + r) * yieldMult)); // Basis 1–2 × Ertragsboni
    state.inventory[p.crop] = (state.inventory[p.crop] || 0) + products;
    state.plots[index] = null;
    addFarmXp(state, xp);
    return { ok: true, xp, products, yieldMult, level: state.level, crop: p.crop, sell: c.sell };
  }

  /* ---------- Währung / Shop ---------- */

  function sell(state, cropId) {
    const c = CROPS[cropId];
    const n = (state.inventory && state.inventory[cropId]) || 0;
    if (!c || n <= 0) return { ok: false, error: 'nothing to sell' };
    const coins = n * c.sell;
    state.inventory[cropId] = 0;
    state.coins += coins;
    return { ok: true, crop: cropId, amount: n, coins, total: state.coins };
  }

  function sellAll(state) {
    let coins = 0, amount = 0;
    for (const id of Object.keys(CROPS)) {
      const n = (state.inventory && state.inventory[id]) || 0;
      if (n > 0) { coins += n * CROPS[id].sell; amount += n; state.inventory[id] = 0; }
    }
    state.coins += coins;
    return { ok: true, amount, coins, total: state.coins };
  }

  function buySeed(state, cropId) {
    const c = CROPS[cropId];
    if (!c) return { ok: false, error: 'unknown crop' };
    if (!isUnlocked(cropId, state.bestLevel)) return { ok: false, error: 'locked', unlockLevel: c.unlockLevel };
    if (state.coins < c.seedCost) return { ok: false, error: 'not enough coins', cost: c.seedCost };
    state.coins -= c.seedCost;
    state.seeds[cropId] = (state.seeds[cropId] || 0) + 1;
    return { ok: true, crop: cropId, cost: c.seedCost, seeds: state.seeds[cropId] };
  }

  /* ---------- Prestige ---------- */

  // Prestige braucht den AKTUELLEN Level (nicht bestLevel) — sonst nach einmaligem Unlock
  // endlos prestigierbar ohne Fortschritt.
  function canPrestige(state) {
    return (state.level || 1) >= PRESTIGE_MIN_LEVEL;
  }

  // Prestige: komplettes Reset (XP/Level/bestLevel/Coins/Saatgut/Inventar/Boden/Upgrades/
  // Felder). Nur Prestige-Zahl (+1 Reihe = bigger field) und permanenter Bonus bleiben.
  function prestige(state) {
    if (!canPrestige(state)) return { ok: false, error: 'level ' + PRESTIGE_MIN_LEVEL + ' nötig (aktuell L' + (state.level || 1) + ')' };
    state.prestige = (state.prestige || 0) + 1;
    state.xp = 0;
    state.level = 1;
    state.bestLevel = 1;
    state.coins = START_COINS;
    state.seeds = Object.assign({}, START_SEEDS);
    state.inventory = {};
    state.upgrades = { can: 0 };
    const nPlots = plotCount(state.prestige);
    state.soil = new Array(nPlots).fill(1);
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
    for (let i = 0; i < state.plots.length; i++) {
      const p = state.plots[i];
      if (!p) continue;
      if (isGrown(p, now, state.prestige, soilAt(state, i))) ready++;
      else if (p.plantedAt <= (lastSeen || 0) && !isGrown(p, lastSeen || 0, state.prestige, soilAt(state, i))) growing++;
    }
    return { ready, growing };
  }

  return {
    VERSION, COLS, ROWS_BASE, ROWS_MAX_EXTRA, WATER_BOOST_MS, WATER_BOOST_MULT, WATER_INSTANT,
    CAN_MAX, CAN_MS_PER_LV, CAN_MULT_PER_LV, CAN_INSTANT_PER_LV,
    SOIL_MAX, SOIL_GROWTH_PER_LV, SOIL_YIELD_PER_LV, SOIL_COST_BASE,
    PRESTIGE_MIN_LEVEL, PRESTIGE_GROWTH_BONUS, PRESTIGE_YIELD_BONUS,
    START_COINS, START_SEEDS, CROPS, FARM_XP_THRESHOLDS,
    rowsFor, plotCount, farmLevelForXp, defaultState, sanitizeFarm, addFarmXp,
    unlockedCrops, isUnlocked, soilAt, soilGrowthMult, prestigeGrowthMult, waterActive, waterParams,
    growth, isGrown, plant, water, soilUpgradeCost, upgradeSoil, canUpgradeCost, upgradeCan,
    harvest, sell, sellAll, buySeed,
    canPrestige, prestige, encodeFarmScore, decodeFarmScore, offlineSummary,
  };
});
