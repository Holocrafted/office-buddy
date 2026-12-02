/*
 * gamerun.js — "Jump & Run" (Geometry-Dash-like Auto-Runner), reine Regeln (UMD, node-testbar).
 *
 * WICHTIG: Level sind DETERMINISTISCH — jedes Level hat einen festen Seed, die Layouts
 * (Hindernisse/Coins) werden per mulberry32(seed) erzeugt und sind damit für alle Spieler
 * identisch ("the level always stays the same"). Fairness ist garantiert: beim Generieren
 * wird jedes Hindernis gegen die Physik geprüft (isPassable) und per simulate() kann ein
 * Auto-Player das komplette Level durchspielen (Playability-Test).
 *
 * 3 Level, aufsteigend: L1 Lobby (einfach), L2 Großraumbüro (Doppelsprung + Coins),
 * L3 Chefetage (bewegte Hindernisse + schneller + Coins).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyGameRun = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  // Physik (pro Frame @60fps). JUMP_V ist die POSITIVE Sprunggeschwindigkeit (h-up in
  // simulate); die UI (Screen-y-down) negiert sie fürs Canvas.
  const GRAVITY = 0.55;
  const JUMP_V = 11.5;
  const MAX_FALL = 14;
  const PLAYER_X = 60;
  const PLAYER_SIZE = 44;
  const GROUND_OFFSET = 40; // Boden ist H - GROUND_OFFSET

  const LEVELS = [
    { id: 1, name: 'Lobby', stars: 1, seed: 11235, length: 2600, speed: 4.0, features: { doubleJump: false, coins: false, moving: false } },
    { id: 2, name: 'Großraumbüro', stars: 2, seed: 42424, length: 3600, speed: 5.0, features: { doubleJump: true, coins: true, moving: false } },
    { id: 3, name: 'Chefetage', stars: 3, seed: 90210, length: 4800, speed: 6.0, features: { doubleJump: true, coins: true, moving: true } },
  ];

  // deterministischer PRNG
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // max. Sprunghöhe/-weite aus der Physik
  function maxJumpHeight() { return (JUMP_V * JUMP_V) / (2 * GRAVITY); }
  function airFrames() { return (2 * JUMP_V) / GRAVITY; }
  function maxJumpDistance(speed, jumps) {
    return speed * airFrames() * (jumps || 1) * 0.92; // 8% Sicherheitspuffer
  }

  const OBSTACLE_TYPES = {
    block: { w: 30, h: 30 },
    spike: { w: 26, h: 24 },
    tall: { w: 26, h: 52 },
    double: { w: 82, h: 24 }, // zwei Spitzen nebeneinander (braucht Doppelsprung)
  };

  // Ein Hindernis gegen die Physik prüfen (Fairness): Lücke seit dem letzten Hindernis und
  // Höhe müssen mit den Sprungwerten erreichbar sein. Moving-Hindernisse gelten konservativ
  // mit voller Maximalhöhe.
  // Mindestlücke, damit man nach einem Sprung landet, BEVOR das næchste Hindernis kommt
  // (sonst ist man noch in der Luft und kann nicht erneut springen — unfair).
  function minLandGap(speed, prevW) {
    return Math.ceil(speed * airFrames() * 0.92) + 20 - (prevW || 0);
  }

  function isPassable(prev, ob, levelDef) {
    const speed = levelDef.speed;
    const doubleMax = maxJumpDistance(speed, 2);
    // erstes Hindernis: freie Anlaufstrecke ab Start — nur Höhe prüfen
    if (prev) {
      const gap = ob.x - (prev.x + prev.w);
      if (gap < minLandGap(speed, prev.w)) {
        return { ok: false, reason: 'gap zu klein zum Landen: ' + Math.round(gap) + ' < ' + Math.round(minLandGap(speed, prev.w)) };
      }
      if (ob.type === 'double') {
        if (!levelDef.features.doubleJump) return { ok: false, reason: 'double ohne Doppelsprung' };
        if (ob.w > doubleMax * 0.6) return { ok: false, reason: 'double zu breit' };
      }
    }
    const effH = ob.moving ? OBSTACLE_TYPES.tall.h : ob.h;
    if (effH > maxJumpHeight() * 0.85) return { ok: false, reason: 'zu hoch: ' + effH };
    return { ok: true };
  }

  // Level deterministisch aus dem Seed erzeugen; jedes Hindernis wird sofort auf Fairness
  // geprüft — nie ein unschaffbares Layout.
  function generateLevel(levelDef) {
    const rnd = mulberry32(levelDef.seed);
    const obstacles = [];
    const coins = [];
    let prev = null;
    while (true) {
      const r = rnd();
      let type = 'block';
      if (r < 0.3) type = 'spike';
      else if (r < 0.5) type = 'tall';
      else if (r > 0.85 && levelDef.features.doubleJump) type = 'double';
      const t = OBSTACLE_TYPES[type];
      const moving = levelDef.features.moving && rnd() < 0.35 && type !== 'double';
      const ob = { x: 0, type, w: t.w, h: t.h, moving: moving ? { amp: 26 + rnd() * 20, speed: 0.04 + rnd() * 0.03, phase: rnd() * Math.PI * 2 } : null };
      // Fairness: Lücke ≥ minLandGap (man landet dazwischen) und nicht absurd groß
      const base = prev ? prev.x + prev.w : PLAYER_X + 420;
      const minGap = minLandGap(levelDef.speed, prev ? prev.w : 0) + 10;
      const maxGap = minGap + 120 + rnd() * 160;
      const gap = minGap + rnd() * (maxGap - minGap);
      ob.x = Math.round(base + gap);
      if (ob.x > levelDef.length - 350) break;
      const chk = isPassable(prev, ob, levelDef);
      if (!chk.ok) break; // Sicherheitsnetz: nie unschaffbar platzieren
      // Coins: Bogen in der Lücke vor diesem Hindernis (ab L2)
      if (levelDef.features.coins && prev) {
        const cx = Math.round((prev.x + prev.w + ob.x) / 2);
        for (let i = -1; i <= 1; i++) coins.push({ x: cx + i * 26, h: 95 - Math.abs(i) * 22, collected: false });
      }
      obstacles.push(ob);
      prev = ob;
    }
    return { def: levelDef, obstacles, coins, length: levelDef.length, speed: levelDef.speed };
  }

  // Auto-Player-Simulation (Playability): gleicher fixer Frame-Step wie die UI (Höhe h über
  // Boden, positiv nach oben). Springt rechtzeitig vor Hindernissen (Doppelsprung wenn
  // freigeschaltet). Moving-Hindernisse kollidieren konservativ mit Maximalhöhe.
  // Liefert { completed, collisions, coinsCollected, frames, dist }.
  function simulate(levelDef, opts) {
    const o = opts || {};
    const level = generateLevel(levelDef);
    let h = 0, vy = 0, onGround = true, jumps = 0;
    let dist = 0, frame = 0, collisions = 0, coinsCollected = 0;
    const coins = level.coins.map((c) => Object.assign({}, c));
    while (dist < level.length + 600 && frame < 60 * 300) {
      frame++;
      dist += level.speed;
      vy = Math.max(vy - GRAVITY, -MAX_FALL);
      h += vy;
      if (h <= 0) { h = 0; vy = 0; onGround = true; jumps = 0; }
      // Auto-Player — Trigger an der VORDERKANTE der Spieler-Box (wie die UI-Kollision)
      const px = PLAYER_X + dist;
      const boxFront = px + 6 + (PLAYER_SIZE - 12);
      const nextOb = level.obstacles.find((ob) => ob.x + ob.w > px + 6);
      if (nextOb) {
        const d = nextOb.x - boxFront;
        // spät genug springen, dass die Landung vor dem næchsten Hindernis liegt
        const trigger = level.speed * airFrames() * 0.38;
        if (d < trigger && d > 0 && (onGround || (levelDef.features.doubleJump && jumps < 2))) {
          vy = JUMP_V; onGround = false; jumps++;
        }
      }
      // Kollision (gleiche Box wie die UI; moving -> konservativ volle Höhe)
      const box = { x: px + 6, w: PLAYER_SIZE - 12 };
      const effH = (ob) => (ob.moving ? OBSTACLE_TYPES.tall.h : ob.h);
      for (const ob of level.obstacles) {
        if (ob.x > box.x + box.w || ob.x + ob.w < box.x) continue;
        if (h + 6 < effH(ob)) {
          collisions++;
          if (o.stopOnCollision !== false) return { completed: false, collisions, coinsCollected, frames: frame, dist };
        }
      }
      // Coins (Spieler-Mitte auf Höhe h + PLAYER_SIZE/2)
      const mid = h + PLAYER_SIZE / 2;
      for (const c of coins) {
        if (!c.collected && Math.abs(c.x - px) < 24 && Math.abs(c.h - mid) < 30) { c.collected = true; coinsCollected++; }
      }
    }
    return { completed: dist >= level.length, collisions, coinsCollected, frames: frame, dist };
  }

  function hits(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // Score/XP: Distanz + Coins + Completion-Bonus; XP daraus abgeleitet.
  function scoreFor(levelDef, result) {
    const distance = Math.floor(Math.min(result.dist || 0, levelDef.length));
    const coins = result.coinsCollected || 0;
    const completed = !!result.completed;
    const score = distance + coins * 50 + (completed ? 500 : 0);
    const xp = Math.floor(score / 100) + (completed ? levelDef.id * 10 : 0);
    return { score, xp, distance, coins, completed };
  }

  // Best pro Level aus dem games-Storage-Objekt lesen
  function bestForLevel(gamesObj, levelId) {
    const g = gamesObj && gamesObj.jump;
    return (g && g.levels && Number(g.levels[levelId])) || 0;
  }

  return {
    GRAVITY, JUMP_V, MAX_FALL, PLAYER_X, PLAYER_SIZE, GROUND_OFFSET,
    LEVELS, OBSTACLE_TYPES,
    mulberry32, maxJumpHeight, airFrames, maxJumpDistance, isPassable,
    generateLevel, simulate, hits, scoreFor, bestForLevel,
  };
});
