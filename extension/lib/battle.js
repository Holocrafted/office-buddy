/*
 * battle.js — Regeln fürs Minigame "Companion VS Zombies" (Wave-Battle, rein, UMD).
 * Office-Theme: Gegner sind Tickets (📄), Staubflusen (🌫️) und alle 5 Wellen ein
 * großer Ticket-Stapel (📋). Der Companion saugt (vacuum) selbst die næchste Bedrohung,
 * der Spieler kann per Klick saugen (Flächenschaden) und Türme (🧹) auf Slots stellen.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyBattle = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const COMPANION_HP = 3;          // Herzen
  const TURRET_COST = 3;           // Turret-Punkte pro Turm
  const START_POINTS = 3;          // Turret-Punkte zu Beginn
  const TURRET_SLOTS = 6;          // feste Slots auf dem Feld
  const TURRET_DPS_INTERVAL = 1000; // ms
  const TURRET_DMG = 1;
  const VACUUM_DMG = 2;            // Flächenschaden pro Klick
  const VACUUM_RADIUS = 60;        // px um Klickpunkt
  const VACUUM_COOLDOWN = 800;     // ms
  const AUTO_DPS_INTERVAL = 500;   // ms — Companion saugt selbst
  const AUTO_DMG = 1;
  const AUTO_RANGE = 420;          // px Reichweite des Companions
  const KILL_POINTS = 1;           // Turret-Punkte pro Kill
  const BOSS_EVERY = 5;            // jede 5. Welle ein Boss

  const ENEMY_TYPES = {
    ticket: { icon: '📄', hp: 1, speed: 0.5, size: 22 },
    dust: { icon: '🌫️', hp: 1, speed: 1.1, size: 20 },
    boss: { icon: '📋', hp: 6, speed: 0.3, size: 40 },
  };

  // Gegner einer Welle: Anzahl und Composition skalieren mit der Welle.
  // enemiesForWave(wave, rand?) -> [{ type, hp, maxHp, speed, size, icon, x }]
  function enemiesForWave(wave, rand) {
    const w = Math.max(1, Math.floor(wave));
    const r = typeof rand === 'function' ? rand : Math.random;
    const list = [];
    if (w % BOSS_EVERY === 0) {
      const b = ENEMY_TYPES.boss;
      const hp = b.hp + Math.floor(w / BOSS_EVERY) * 2;
      list.push(mk('boss', hp, b, w));
    }
    const count = 2 + w * 2;
    for (let i = 0; i < count; i++) {
      // ab Welle 2 Staub, sonst Tickets
      const dust = w >= 2 && r() < Math.min(0.15 + w * 0.05, 0.5);
      const t = dust ? ENEMY_TYPES.dust : ENEMY_TYPES.ticket;
      const hp = t.hp + Math.floor((w - 1) / 2);
      list.push(mk(dust ? 'dust' : 'ticket', hp, t, w));
    }
    return list;
  }

  function mk(type, hp, t, wave) {
    return { type, hp, maxHp: hp, speed: t.speed + wave * 0.03, size: t.size, icon: t.icon, x: 0 };
  }

  // XP nach Spielende: Wellen-Bonus + Kills
  function waveXp(wave, kills) {
    return Math.max(0, Math.floor(wave)) * 10 + Math.max(0, Math.floor(kills));
  }

  // Turm darf nur auf leerem, gueltigem Slot platziert werden; Punkte reichen?
  function canPlaceTurret(slots, index, points) {
    if (!Array.isArray(slots) || !Number.isInteger(index)) return { ok: false, reason: 'invalid slot' };
    if (index < 0 || index >= slots.length) return { ok: false, reason: 'invalid slot' };
    if (slots[index]) return { ok: false, reason: 'occupied' };
    if ((points || 0) < TURRET_COST) return { ok: false, reason: 'not enough points' };
    return { ok: true };
  }

  // Vakuum-Klick: Schaden an allen Gegnern im Radius; Cooldown pruefen.
  function vacuumHit(enemies, x, y, now, lastVacuumAt) {
    if (now - (lastVacuumAt || 0) < VACUUM_COOLDOWN) return { ok: false, reason: 'cooldown', retryAt: (lastVacuumAt || 0) + VACUUM_COOLDOWN };
    const hit = [];
    for (const e of enemies || []) {
      const dx = (e.x + e.size / 2) - x, dy = (e.y || 0) - y;
      if (dx * dx + dy * dy <= VACUUM_RADIUS * VACUUM_RADIUS) hit.push(e);
    }
    return { ok: true, hit, dmg: VACUUM_DMG, at: now };
  }

  return {
    COMPANION_HP, TURRET_COST, START_POINTS, TURRET_SLOTS, TURRET_DMG, TURRET_DPS_INTERVAL,
    VACUUM_DMG, VACUUM_RADIUS, VACUUM_COOLDOWN, AUTO_DMG, AUTO_DPS_INTERVAL, AUTO_RANGE,
    KILL_POINTS, BOSS_EVERY, ENEMY_TYPES,
    enemiesForWave, waveXp, canPlaceTurret, vacuumHit,
  };
});
