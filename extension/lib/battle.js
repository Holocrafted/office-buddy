/*
 * battle.js — "Companion VS …" Wave-Battle v2, reine Regeln (UMD, node-testbar).
 *
 * 3 Office-Maps als Schwierigkeitsstufen (Lobby / Großraumbüro / Chefetage), deterministisch
 * pro (map.seed, wave) — wie bei Jump&Run: gleiche Waves für alle. Gegner: Staub 🌫️,
 * Ticket-Gruppen 📄 und Boss „Meeting" 📅. Waves spawnen von selbst.
 *
 * Währung: ⚡ Energie (pro Kill + Wave-Bonus). Türme: 🧹 Staubsauger / 🖨️ Drucker / 🗑️
 * Papierkorb — unterschiedliche Kosten/Reichweite/Schaden, bis Level 3 upgradebar.
 *
 * Balance ist getestet: simulate() spielt jede Map mit einer simplen Greedy-Strategie
 * (Türme kaufen/upgraden, Vakuum auf Cluster) durch und muss den Companion retten.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyBattle = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const FIELD_W = 480;
  const FIELD_H = 280;
  const GROUND = FIELD_H - 30;
  const COMP_X = 30;
  const COMP_SIZE = 56;
  const COMP_RANGE = 420;
  const COMP_DMG = 1;
  const COMP_INTERVAL = 700;
  const VACUUM_DMG = 2;
  const VACUUM_RADIUS = 70;
  const VACUUM_COOLDOWN = 700;

  const MAPS = [
    { id: 1, name: 'Lobby', stars: 1, seed: 7001, waves: 5, companionHp: 3, startEnergy: 6 },
    { id: 2, name: 'Großraumbüro', stars: 2, seed: 8002, waves: 8, companionHp: 3, startEnergy: 6 },
    { id: 3, name: 'Chefetage', stars: 3, seed: 9003, waves: 10, companionHp: 4, startEnergy: 8 },
  ];

  const ENEMIES = {
    dust: { icon: '🌫️', hp: 1, speed: 1.2, size: 20, energy: 1, label: 'Staub' },
    ticket: { icon: '📄', hp: 2, speed: 0.6, size: 22, energy: 2, label: 'Ticket' },
    meeting: { icon: '📅', hp: 14, speed: 0.25, size: 44, energy: 12, boss: true, label: 'Meeting-Boss' },
  };

  const TOWERS = {
    vacuum: { icon: '🧹', name: 'Staubsauger', cost: 3, dmg: 1, range: 130, interval: 700, maxLevel: 3 },
    printer: { icon: '🖨️', name: 'Drucker', cost: 6, dmg: 2, range: 190, interval: 900, maxLevel: 3 },
    trash: { icon: '🗑️', name: 'Papierkorb', cost: 10, dmg: 1, range: 110, interval: 1100, maxLevel: 3, slow: 0.5 },
  };
  const TOWER_ORDER = ['vacuum', 'printer', 'trash'];

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 6 Turm-Slots deterministisch aus dem Map-Seed (im Spielfeld verteilt)
  function slotsFor(mapDef) {
    const rnd = mulberry32(mapDef.seed);
    const slots = [];
    const rows = [GROUND - 40, GROUND - 95, GROUND - 150];
    for (let i = 0; i < 6; i++) {
      slots.push({ x: Math.round(120 + (i % 3) * 110 + rnd() * 40), y: rows[Math.floor(i / 3)] - Math.round(rnd() * 20) });
    }
    return slots;
  }

  // Waves deterministisch pro (mapSeed, wave): Anzahl skaliert, Ticket-Gruppen, Meeting-Boss.
  // Ergebnis: [{ type, hp, speed, size, icon, energy, dx }] — dx = Versatz innerhalb der Gruppe.
  function waveFor(mapDef, wave) {
    const w = Math.max(1, Math.floor(wave));
    const rnd = mulberry32(mapDef.seed * 1000 + w);
    const list = [];
    // Boss: jede 3. Welle auf der Chefetage, sonst jede 5.
    const bossEvery = mapDef.id === 3 ? 3 : 5;
    if (w % bossEvery === 0) {
      const m = ENEMIES.meeting;
      list.push({ type: 'meeting', hp: m.hp + w, speed: m.speed, size: m.size, icon: m.icon, energy: m.energy, dx: 0 });
    }
    const count = Math.min(4 + w * 2, 16);
    let placed = 0;
    while (placed < count) {
      const r = rnd();
      if (r < 0.45) {
        // Staub (einzeln, schneller)
        list.push(mk('dust', w, rnd, 0, mapDef.id));
        placed++;
      } else {
        // Ticket-Gruppe (2–3 Tickets versetzt)
        const group = 2 + Math.floor(rnd() * 2);
        for (let i = 0; i < group && placed < count; i++) {
          list.push(mk('ticket', w, rnd, (i - (group - 1) / 2) * 34, mapDef.id));
          placed++;
        }
      }
    }
    return list;
  }

  function mk(type, wave, rnd, dx, mapId) {
    const e = ENEMIES[type];
    // HP skaliert mit Welle UND Map-Schwierigkeit; Speed zusätzlich pro Map
    return {
      type,
      hp: e.hp + Math.floor((wave - 1) * 0.75) + (mapId - 1),
      speed: e.speed + wave * 0.02 + (mapId - 1) * 0.06,
      size: e.size, icon: e.icon, energy: e.energy, dx,
    };
  }

  // Turm platzieren: gültiger Slot, leer, genug Energie
  function canPlace(slots, towerState, index, towerType, energy) {
    const t = TOWERS[towerType];
    if (!t) return { ok: false, reason: 'unbekannter Turm' };
    if (!Array.isArray(slots) || !Number.isInteger(index) || index < 0 || index >= slots.length) return { ok: false, reason: 'invalid slot' };
    if (towerState[index]) return { ok: false, reason: 'occupied' };
    if ((energy || 0) < t.cost) return { ok: false, reason: 'not enough energy' };
    return { ok: true, cost: t.cost };
  }

  // Turm upgraden: Level < maxLevel, genug Energie (Kosten = cost * aktuelles Level)
  function upgradeCost(towerType, level) {
    const t = TOWERS[towerType];
    if (!t || level >= t.maxLevel) return null;
    return t.cost * level;
  }
  function towerStats(towerType, level) {
    const t = TOWERS[towerType];
    const lv = Math.max(1, Math.min(t.maxLevel, level || 1));
    return { dmg: t.dmg + (lv - 1), range: t.range + (lv - 1) * 15, interval: Math.max(350, t.interval - (lv - 1) * 100), slow: t.slow || 0, level: lv };
  }

  function waveXp(mapDef, wave, kills) {
    return wave * 10 + kills + (wave % 5 === 0 ? 25 : 0);
  }
  function scoreFor(mapDef, result) {
    const wave = result.wave || 0;
    const kills = result.kills || 0;
    const cleared = !!result.cleared;
    const score = wave * 100 + kills * 10 + (cleared ? mapDef.waves * 200 : 0);
    const xp = Math.floor(score / 50) + (cleared ? mapDef.id * 15 : 0);
    return { score, xp, wave, kills, cleared };
  }

  function bestForMap(gamesObj, mapId) {
    const g = gamesObj && gamesObj.battle;
    return (g && g.levels && Number(g.levels[mapId])) || 0;
  }

  // Balance-Simulation: spielt die Map mit Greedy-Strategie durch. Muss den Companion retten.
  // opts.playerVacuum: false = Spieler saugt nie (Härte-Test). Liefert { ok, wave, hpLeft, kills }.
  function simulate(mapDef, opts) {
    const o = opts || {};
    const slots = slotsFor(mapDef);
    let hp = mapDef.companionHp;
    let energy = mapDef.startEnergy;
    const towers = new Array(slots.length).fill(null); // { type, level, lastAt }
    let kills = 0;
    for (let wave = 1; wave <= mapDef.waves && hp > 0; wave++) {
      const spawn = waveFor(mapDef, wave);
      const enemies = spawn.map((e, i) => ({
        ...e, hp: e.hp, maxHp: e.hp, x: FIELD_W + 40 + i * 70 + e.dx, slowUntil: 0,
      }));
      let now = 0;
      let lastComp = 0;
      let lastVac = 0;
      const towerLast = new Array(slots.length).fill(0);
      while (enemies.length > 0 && now < 60000 * 10) {
        now += 50; // 50ms-Step
        // Gegner bewegen (mit Slow)
        for (const e of enemies) {
          const slowed = now < e.slowUntil;
          e.x -= e.speed * (slowed ? 0.5 : 1) * (50 / 16.7);
        }
        // Companion saugt selbst
        if (now - lastComp >= COMP_INTERVAL) {
          lastComp = now;
          let nearest = null, nd = 1e9;
          for (const e of enemies) { const d = e.x - COMP_X; if (d >= 0 && d < COMP_RANGE && d < nd) { nd = d; nearest = e; } }
          if (nearest) { nearest.hp -= COMP_DMG; if (nearest.hp <= 0) killEnemy(enemies, nearest); }
        }
        // Türme feuern
        for (let i = 0; i < towers.length; i++) {
          const t = towers[i];
          if (!t) continue;
          const st = towerStats(t.type, t.level);
          if (now - towerLast[i] < st.interval) continue;
          let nearest = null, nd = 1e9;
          for (const e of enemies) { const d = e.x - slots[i].x; if (d >= -20 && d < st.range && d < nd) { nd = d; nearest = e; } }
          if (nearest) {
            towerLast[i] = now;
            nearest.hp -= st.dmg;
            if (st.slow) nearest.slowUntil = now + 1500;
            if (nearest.hp <= 0) killEnemy(enemies, nearest);
          }
        }
        // Spieler-Vakuum auf dichteste Stelle (außer deaktiviert)
        if (o.playerVacuum !== false && now - lastVac >= VACUUM_COOLDOWN && enemies.length > 0) {
          lastVac = now;
          let bestX = enemies[0].x, bestN = -1;
          for (const e of enemies) {
            const n = enemies.filter((o2) => Math.abs(o2.x - e.x) < VACUUM_RADIUS).length;
            if (n > bestN) { bestN = n; bestX = e.x; }
          }
          for (const e of enemies.slice()) {
            if (Math.abs(e.x - bestX) <= VACUUM_RADIUS) {
              e.hp -= VACUUM_DMG;
              if (e.hp <= 0) killEnemy(enemies, e);
            }
          }
        }
        // Gegner erreichen den Companion
        for (const e of enemies.slice()) {
          if (e.x <= COMP_X + COMP_SIZE - 6) {
            enemies.splice(enemies.indexOf(e), 1);
            hp -= 1;
          }
        }
        // Greedy-Strategie: Türme kaufen/upgraden (per opts.buyTowers=false abschaltbar für Härte-Tests)
        if (o.buyTowers !== false) for (let i = 0; i < slots.length; i++) {
          if (!towers[i]) {
            const affordable = TOWER_ORDER.find((tt) => energy >= TOWERS[tt].cost);
            if (affordable) { const c = canPlace(slots, towers, i, affordable, energy); if (c.ok) { towers[i] = { type: affordable, level: 1 }; energy -= c.cost; } }
            break;
          }
        }
        for (let i = 0; i < slots.length; i++) {
          const t = towers[i];
          if (t) {
            const up = upgradeCost(t.type, t.level);
            if (up !== null && energy >= up) { t.level++; energy -= up; break; }
          }
        }
        if (enemies.length === 0) {
          energy += 2 + wave; // Wave-Bonus
        }
      }
      kills += spawn.length;
      if (enemies.length > 0) return { ok: false, wave, hpLeft: hp, kills }; // Timeout übrig
    }
    return { ok: hp > 0, wave: mapDef.waves, hpLeft: hp, kills, wavesCleared: hp > 0 ? mapDef.waves : 0 };
  }

  function killEnemy(enemies, e) {
    const i = enemies.indexOf(e);
    if (i !== -1) enemies.splice(i, 1);
  }

  return {
    FIELD_W, FIELD_H, GROUND, COMP_X, COMP_SIZE, COMP_RANGE, COMP_DMG, COMP_INTERVAL,
    VACUUM_DMG, VACUUM_RADIUS, VACUUM_COOLDOWN,
    MAPS, ENEMIES, TOWERS, TOWER_ORDER,
    mulberry32, slotsFor, waveFor, canPlace, upgradeCost, towerStats, waveXp, scoreFor, bestForMap, simulate,
  };
});
