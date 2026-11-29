/*
 * state.js — State-Machine des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Rein, ohne Storage-/Netzwerkzugriff.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyState = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const XP_THRESHOLDS = [0, 50, 150, 300, 600, 1000, 1500, 2500, 4000];
  const TICK_DECAY = { hydration: 8, focus: 6, energy: 4, happiness: 3 };
  const STATS = ['hydration', 'focus', 'energy', 'happiness'];
  const MOOD_BY_STAT = {
    hydration: 'thirsty',
    focus: 'screen-tired',
    energy: 'sleepy',
    happiness: 'lonely',
  };
  const CARE_ACTIONS = {
    drink: { stat: 'hydration', amount: 30, xp: 10 },
    break: { stat: 'focus', amount: 30, xp: 10 },
    pet: { stat: 'happiness', amount: 15, xp: 5 },
  };

  function clamp(v) {
    return Math.max(0, Math.min(100, v));
  }

  function levelForXp(xp) {
    let level = 1;
    for (let i = 0; i < XP_THRESHOLDS.length; i++) {
      if (xp >= XP_THRESHOLDS[i]) level = i + 1;
    }
    return level;
  }

  function moodFromStats(stats) {
    const values = STATS.map((s) => stats[s]);
    if (values.every((v) => v > 60)) return 'happy';
    let lowest = STATS[0];
    for (const s of STATS) {
      if (stats[s] < stats[lowest]) lowest = s;
    }
    return MOOD_BY_STAT[lowest];
  }

  function createCompanion(name, speciesId, color, now) {
    return {
      name: String(name || 'Buddy'),
      speciesId: speciesId,
      color: color,
      xp: 0,
      level: 1,
      stats: { hydration: 100, focus: 100, energy: 100, happiness: 100 },
      mood: 'happy',
      createdAt: typeof now === 'number' ? now : Date.now(),
      updatedAt: typeof now === 'number' ? now : Date.now(),
    };
  }

  function addXp(state, amount) {
    state.xp = Math.max(0, state.xp + amount);
    state.level = levelForXp(state.xp);
    return state;
  }

  // Ein Care-Tick (alle 5 Min): Decay × Spezies-Modifikator, clamp 0–100, Mood neu berechnen.
  function tick(state, speciesDef, now) {
    const mod = speciesDef && typeof speciesDef.decayModifier === 'number' ? speciesDef.decayModifier : 1;
    for (const s of STATS) {
      state.stats[s] = clamp(state.stats[s] - TICK_DECAY[s] * mod);
    }
    state.mood = moodFromStats(state.stats);
    state.updatedAt = typeof now === 'number' ? now : Date.now();
    return state;
  }

  // Care-Aktion: drink / break / pet.
  function care(state, action, now) {
    const def = CARE_ACTIONS[action];
    if (!def) throw new Error('unknown care action: ' + action);
    state.stats[def.stat] = clamp(state.stats[def.stat] + def.amount);
    addXp(state, def.xp);
    state.mood = moodFromStats(state.stats);
    state.updatedAt = typeof now === 'number' ? now : Date.now();
    return state;
  }

  return {
    XP_THRESHOLDS,
    TICK_DECAY,
    STATS,
    MOOD_BY_STAT,
    CARE_ACTIONS,
    clamp,
    levelForXp,
    moodFromStats,
    createCompanion,
    addXp,
    tick,
    care,
  };
});
