/*
 * state.js — State-Machine des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Rein, ohne Storage-/Netzwerkzugriff.
 *
 * Stats v2 — getrennt:
 *   Companion-Stats: hunger, happiness   (Care: Füttern/Streicheln)
 *   User-Stats:      hydration, focus     (Trinken/Pause — gehören dem User, nicht dem Companion)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyState = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const XP_THRESHOLDS = [0, 50, 150, 300, 600, 1000, 1500, 2500, 4000];
  const LEVEL_TITLES = [
    'Frischling', 'Entdecker', 'Kuschelprofi', 'Pausen-Coach', 'Glückspilz',
    'Office-Star', 'Teamplayer', 'Legende', 'Unsterblich',
  ];
  const STATS_COMPANION = ['hunger', 'happiness'];
  const STATS_USER = ['hydration', 'focus'];
  const TICK_DECAY = { hunger: 5, happiness: 3, hydration: 6, focus: 4 };
  const MOOD_BY_STAT = { hunger: 'hungry', happiness: 'lonely' };
  const CARE_ACTIONS = {
    feed: { stat: 'hunger', amount: 30, xp: 10, anim: 'eat', label: 'Füttern' },
    pet: { stat: 'happiness', amount: 15, xp: 5, anim: 'pet', cooldownMs: 5000, label: 'Streicheln' },
  };
  const USER_ACTIONS = {
    drink: { stat: 'hydration', amount: 30, xp: 5, label: 'Trinken' },
    break: { stat: 'focus', amount: 30, xp: 5, label: 'Pause' },
  };
  const BLOCK_AT = 100; // Care gesperrt, wenn Stat voll
  const CARE_ANIM_MS = 4000; // Care-Animation läuft 4 s

  function clamp(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0; // NaN/undefined (z. B. Legacy-Companion) nie durchreichen
    return Math.max(0, Math.min(100, n));
  }

  // Legacy-/kaputte Companion reparieren: Stats müssen endliche Zahlen 0..100 sein,
  // xp/level/ mood sane. Default-Werte wie bei createCompanion.
  function sanitizeCompanion(c) {
    if (!c || typeof c !== 'object') return c;
    const def = createCompanion(c.name || 'Buddy', c.speciesId, c.color, c.createdAt || Date.now());
    if (!c.stats || typeof c.stats !== 'object') c.stats = {};
    for (const s of STATS_COMPANION) {
      c.stats[s] = Number.isFinite(Number(c.stats[s])) ? clamp(c.stats[s]) : def.stats[s];
    }
    c.xp = Number.isFinite(Number(c.xp)) && Number(c.xp) >= 0 ? Math.floor(Number(c.xp)) : 0;
    c.level = levelForXp(c.xp);
    if (typeof c.mood !== 'string' || !c.mood) c.mood = moodFromStats(c.stats);
    return c;
  }

  function levelForXp(xp) {
    let level = 1;
    for (let i = 0; i < XP_THRESHOLDS.length; i++) {
      if (xp >= XP_THRESHOLDS[i]) level = i + 1;
    }
    return level;
  }

  function levelTitle(level) {
    return LEVEL_TITLES[Math.max(0, Math.min(LEVEL_TITLES.length - 1, level - 1))] || LEVEL_TITLES[0];
  }

  function moodFromStats(stats) {
    const values = STATS_COMPANION.map((s) => stats[s]);
    if (values.every((v) => v > 60)) return 'happy';
    let lowest = STATS_COMPANION[0];
    for (const s of STATS_COMPANION) {
      if (stats[s] < stats[lowest]) lowest = s;
    }
    return MOOD_BY_STAT[lowest];
  }

  function createCompanion(name, speciesId, color, now) {
    const t = typeof now === 'number' ? now : Date.now();
    return {
      name: String(name || 'Buddy'),
      speciesId: speciesId,
      color: color,
      xp: 0,
      level: 1,
      stats: { hunger: 100, happiness: 100 },
      mood: 'happy',
      lastCare: null,
      createdAt: t,
      updatedAt: t,
    };
  }

  function createUserStats(now) {
    const t = typeof now === 'number' ? now : Date.now();
    return { hydration: 100, focus: 100, updatedAt: t };
  }

  function addXp(state, amount) {
    state.xp = Math.max(0, state.xp + amount);
    state.level = levelForXp(state.xp);
    return state;
  }

  // Ein Care-Tick (alle 5 Min): Companion-Stats decay × Spezies-Modifikator, clamp 0–100, Mood neu.
  function tick(state, speciesDef, now) {
    const mod = speciesDef && typeof speciesDef.decayModifier === 'number' ? speciesDef.decayModifier : 1;
    sanitizeCompanion(state);
    for (const s of STATS_COMPANION) {
      state.stats[s] = clamp(state.stats[s] - TICK_DECAY[s] * mod);
    }
    state.mood = moodFromStats(state.stats);
    state.updatedAt = typeof now === 'number' ? now : Date.now();
    return state;
  }

  // User-Stats decayen langsamer mit (eigener Tick).
  function tickUser(userStats, now) {
    for (const s of STATS_USER) {
      userStats[s] = clamp(userStats[s] - TICK_DECAY[s]);
    }
    userStats.updatedAt = typeof now === 'number' ? now : Date.now();
    return userStats;
  }

  // Darf diese Care-Aktion gerade ausgeführt werden? (Stat voll / Cooldown)
  function canCare(companion, action, now) {
    const def = CARE_ACTIONS[action];
    if (!def) return { ok: false, reason: 'unknown action' };
    if (companion.stats[def.stat] >= BLOCK_AT) return { ok: false, reason: 'full' };
    const t = typeof now === 'number' ? now : Date.now();
    if (def.cooldownMs && companion.lastCare && companion.lastCare.action === action &&
        t - companion.lastCare.at < def.cooldownMs) {
      return { ok: false, reason: 'cooldown', retryAt: companion.lastCare.at + def.cooldownMs };
    }
    return { ok: true };
  }

  // Companion-Care: feed / pet.
  function care(companion, action, now) {
    const def = CARE_ACTIONS[action];
    if (!def) throw new Error('unknown care action: ' + action);
    const t = typeof now === 'number' ? now : Date.now();
    sanitizeCompanion(companion);
    companion.stats[def.stat] = clamp(companion.stats[def.stat] + def.amount);
    addXp(companion, def.xp);
    companion.lastCare = { action, anim: def.anim, at: t };
    companion.mood = moodFromStats(companion.stats);
    companion.updatedAt = t;
    return companion;
  }

  // User-Aktionen: drink / break — wirken auf die User-Stats, geben dem Companion etwas XP.
  function careUser(userStats, companion, action, now) {
    const def = USER_ACTIONS[action];
    if (!def) throw new Error('unknown user action: ' + action);
    const t = typeof now === 'number' ? now : Date.now();
    if (!userStats || typeof userStats !== 'object') userStats = createUserStats(t);
    userStats[def.stat] = clamp((Number.isFinite(Number(userStats[def.stat])) ? Number(userStats[def.stat]) : 100) + def.amount);
    userStats.updatedAt = t;
    addXp(companion, def.xp);
    companion.updatedAt = t;
    return { userStats, companion };
  }

  // Animations-Zustand aus Companion-State ableiten: Care-Anim kurz nach Aktion,
  // nachts sleep, happy → happy, niedriger Stat → sit, sonst idle.
  function animFor(companion, now) {
    const t = typeof now === 'number' ? now : Date.now();
    if (companion.lastCare && t - companion.lastCare.at < CARE_ANIM_MS) {
      return companion.lastCare.anim || 'idle';
    }
    const h = new Date(t).getHours();
    if (h >= 22 || h < 7) return 'sleep';
    if (companion.mood === 'happy') return 'happy';
    const min = Math.min.apply(null, STATS_COMPANION.map((s) => companion.stats[s]));
    if (min < 30) return 'sit';
    return 'idle';
  }

  return {
    XP_THRESHOLDS,
    LEVEL_TITLES,
    STATS_COMPANION,
    STATS_USER,
    TICK_DECAY,
    MOOD_BY_STAT,
    CARE_ACTIONS,
    USER_ACTIONS,
    BLOCK_AT,
    CARE_ANIM_MS,
    clamp,
    sanitizeCompanion,
    levelForXp,
    levelTitle,
    moodFromStats,
    createCompanion,
    createUserStats,
    addXp,
    tick,
    tickUser,
    canCare,
    care,
    careUser,
    animFor,
  };
});
