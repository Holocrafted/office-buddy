/*
 * gamerun.js — "Jump & Run" v3 (Geometry-Dash-Auto-Runner), reine Regeln (UMD, node-testbar).
 *
 * v3 gegen v2: 6 feste Level mit steigender Schwierigkeit und 45–120 s Dauer; echte
 * Blöcke/Plattformen (drauf springen und von Block zu Block), Bodenlücken, Gravitations-Orbs
 * (🌀 — Gravitation dreht sich, du läufst an der Decke weiter), Flug-Zonen (🚀 — halte
 * Leertaste zum Fliegen), plus Doppelsprung, Coins und bewegte Hindernisse.
 *
 * Level sind DETERMINISTISCH — jeder Seed erzeugt per mulberry32(seed) ein festes Layout,
 * identisch für alle Spieler. Fairness: jedes Hindernis und jede Lücke wird gegen die Physik
 * geprüft (isPassable/checkLevel); Playability: simulate() spielt jedes Level mit einem
 * Auto-Player kollisionsfrei durch. UI und Simulation teilen exakt denselben Physik-Step
 * (step()), damit der Playability-Test die echte Spielphysik abdeckt.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyGameRun = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  // Physik (pro Frame @60fps). h ist die Höhe über dem Boden (positiv nach oben);
  // die UI (Screen-y-down) zeichnet negiert. dir = +1 normal, -1 nach Gravitations-Orb.
  const GRAVITY = 0.55;
  const JUMP_V = 11.5;
  const MAX_FALL = 14;
  const PLAYER_X = 60;
  const PLAYER_SIZE = 44;
  const GROUND_OFFSET = 40; // Boden ist H - GROUND_OFFSET
  const CEILING_H = 150;     // Decke (Höhe über Boden) im Gravitations-Modus
  const DEATH_H = -50;       // darunter ist man in eine Lücke gefallen
  const FLY_FRAMES = 170;    // Dauer einer Flug-Zone (~2,8 s)
  const FLY_THRUST = 1.1;    // Schub pro Frame, solange Taste gehalten
  const FLY_UP_V = 5.5;      // max. Steiggeschwindigkeit im Flug

  // 6 Level, aufsteigend. length = speed * 60fps * Sekunden (L1 45 s … L6 120 s).
  const LEVELS = [
    { id: 1, name: 'Lobby', stars: 1, seed: 11235, length: 10800, speed: 4.0, features: {} },
    { id: 2, name: 'Flur', stars: 2, seed: 42424, length: 14850, speed: 4.5, features: { platforms: true } },
    { id: 3, name: 'Großraumbüro', stars: 3, seed: 90210, length: 19500, speed: 5.0, features: { platforms: true, doubleJump: true, coins: true } },
    { id: 4, name: 'Zwischenetage', stars: 4, seed: 77331, length: 26400, speed: 5.5, features: { platforms: true, doubleJump: true, coins: true, moving: true } },
    { id: 5, name: 'Dachgeschoss', stars: 5, seed: 55123, length: 36000, speed: 6.0, features: { platforms: true, doubleJump: true, coins: true, moving: true, gravity: true } },
    { id: 6, name: 'Chefetage', stars: 6, seed: 88211, length: 46800, speed: 6.5, features: { platforms: true, doubleJump: true, coins: true, moving: true, gravity: true, fly: true } },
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

  // Hindernis-Typen. Props (Drucker, Schreibtisch, Stuhl, …) werden in der UI als
  // Pixel-Art gespritet (siehe jump.js); spike/double bleiben klassische Spitzen.
  const OBSTACLE_TYPES = {
    crate: { w: 30, h: 30, prop: 'crate' },
    printer: { w: 34, h: 30, prop: 'printer' },
    desk: { w: 46, h: 32, prop: 'desk' },
    chair: { w: 24, h: 30, prop: 'chair' },
    plant: { w: 22, h: 32, prop: 'plant' },
    server: { w: 26, h: 52, prop: 'server' },
    spike: { w: 26, h: 24 },
    double: { w: 82, h: 24 }, // zwei Spitzen nebeneinander (braucht Doppelsprung)
  };
  const PROP_TYPES = ['crate', 'printer', 'desk', 'chair', 'plant', 'server'];

  // Mindestlücke, damit man nach einem Sprung landet, BEVOR das nächste Hindernis kommt
  // (sonst ist man noch in der Luft und kann nicht erneut springen — unfair).
  function minLandGap(speed, prevW) {
    return Math.ceil(speed * airFrames() * 0.92) + 20 - (prevW || 0);
  }

  // Ein Hindernis gegen die Physik prüfen (Fairness). Moving-Hindernisse gelten konservativ
  // mit voller Amplitude als zusätzliche Höhe.
  function isPassable(prev, ob, levelDef) {
    const speed = levelDef.speed;
    if (prev) {
      const gap = ob.x - (prev.x + prev.w);
      if (gap < minLandGap(speed, prev.w)) {
        return { ok: false, reason: 'gap zu klein zum Landen: ' + Math.round(gap) + ' < ' + Math.round(minLandGap(speed, prev.w)) };
      }
      if (ob.type === 'double') {
        if (!levelDef.features.doubleJump) return { ok: false, reason: 'double ohne Doppelsprung' };
        if (ob.w > maxJumpDistance(speed, 2) * 0.6) return { ok: false, reason: 'double zu breit' };
      }
    }
    const effH = ob.h + (ob.moving ? ob.moving.amp : 0);
    if (effH > maxJumpHeight() * 0.85) return { ok: false, reason: 'zu hoch: ' + Math.round(effH) };
    return { ok: true };
  }

  /* ---------- Level-Generierung (deterministisch, pattern-basiert) ----------
   * Elemente: grounds (Bodensegmente, Lücken dazwischen), platforms (solide Blöcke,
   * Draufspringen + Seitencrash), obstacles (sitzen auf einer Oberfläche oder hängen an
   * der Decke), orbs (gravity/fly), coins. */

  function generateLevel(levelDef) {
    const rnd = mulberry32(levelDef.seed);
    const f = levelDef.features;
    const speed = levelDef.speed;
    const grounds = [{ x: -200, w: 0 }];
    const platforms = [];
    const obstacles = [];
    const orbs = [];
    const coins = [];
    let cursor = PLAYER_X + 420; // Anlaufstrecke
    let prevOb = null;
    grounds[0].w = cursor + 200;

    function endGround(atX) { const g = grounds[grounds.length - 1]; if (atX > g.x) g.w = atX - g.x; }
    function startGround(x) { grounds.push({ x, w: 0 }); }
    function addCoinsArc(cx, baseH) {
      if (!f.coins) return;
      for (let i = -1; i <= 1; i++) coins.push({ x: Math.round(cx + i * 26), h: (baseH || 95) - Math.abs(i) * 22, collected: false });
    }
    function addObstacle(x, surfY, hang, type) {
      const t = OBSTACLE_TYPES[type];
      const moving = f.moving && !hang && rnd() < 0.35 && type !== 'double';
      const ob = {
        x: Math.round(x), type, prop: t.prop || null, w: t.w, h: t.h,
        y0: hang ? CEILING_H - t.h : surfY,
        y1: hang ? CEILING_H : surfY + t.h,
        surfY: hang ? CEILING_H : surfY,
        hang: !!hang,
        moving: moving ? { amp: 20 + rnd() * 18, speed: 0.04 + rnd() * 0.03, phase: rnd() * Math.PI * 2 } : null,
      };
      const chk = isPassable(prevOb, ob, levelDef);
      if (!chk.ok) return null; // Sicherheitsnetz: nie unschaffbar platzieren
      obstacles.push(ob);
      prevOb = ob;
      return ob;
    }
    function gapAhead(minExtra) { return minLandGap(speed, prevOb ? prevOb.w : 0) + minExtra + rnd() * 120; }

    // flaches Hindernis auf dem Boden — meist ein Office-Prop (Pixel-Art)
    function flatPattern(x) {
      const r = rnd();
      let type;
      if (r < 0.18) type = 'spike';
      else if (r > 0.9 && f.doubleJump) type = 'double';
      else type = PROP_TYPES[Math.floor(rnd() * PROP_TYPES.length)];
      const ox = x + gapAhead(10);
      const ob = addObstacle(ox, 0, false, type);
      if (ob) addCoinsArc(ox - 60);
      return (ob ? ob.x + ob.w : ox) + minLandGap(speed, ob ? ob.w : 0) + 20 + rnd() * 100;
    }

    // Bodenlücke (springen, nicht drüberlaufen)
    function gapPattern(x) {
      endGround(x);
      const maxGap = Math.max(80, maxJumpDistance(speed, f.doubleJump ? 2 : 1) * 0.6);
      const g = Math.round(60 + rnd() * (maxGap - 60));
      const nx = x + g;
      startGround(nx);
      const r = rnd();
      let type = 'spike';
      if (r < 0.4) type = PROP_TYPES[Math.floor(rnd() * PROP_TYPES.length)];
      else if (r > 0.8 && f.doubleJump) type = 'double';
      const ob = addObstacle(nx + minLandGap(speed, 0) + 10 + rnd() * 60, 0, false, type);
      if (ob) addCoinsArc(x + g / 2, 110);
      return (ob ? ob.x + ob.w : nx) + minLandGap(speed, ob ? ob.w : 0) + 20 + rnd() * 90;
    }

    // solider Block/Pfeiler auf dem Boden — drauf springen, runter springen;
    // Hindernis kommt dahinter auf den Boden (auf dem Pfeiler selbst wäre nach dem
    // Landen kein Platz zum erneuten Springen — unfair)
    function blockPattern(x) {
      const y = Math.round(26 + rnd() * 36); // ≤ 62 < maxJumpHeight*0.85
      const w = Math.round(70 + rnd() * 80);
      const px = Math.round(x + gapAhead(10));
      platforms.push({ x: px, y, w, h: y }); // Pfeiler bis zum Boden
      let end = px + w;
      // Hindernis hinter dem Pfeiler: volle Landelücke (Fallhöhe vom Pfeiler oben einrechnen)
      if (rnd() < 0.6) {
        const ob = addObstacle(end + minLandGap(speed, 0) + 10 + rnd() * 60, 0, false, rnd() < 0.5 ? 'spike' : PROP_TYPES[Math.floor(rnd() * PROP_TYPES.length)]);
        if (ob) { addCoinsArc(px + w / 2, y + 90); end = ob.x + ob.w; }
      }
      return end + minLandGap(speed, 0) + 10 + rnd() * 80;
    }

    // Treppe aus schwebenden Blöcken (von Block zu Block springen)
    function stairsPattern(x) {
      let cx = x + gapAhead(10);
      let cy = Math.round(30 + rnd() * 20);
      const n = 2 + Math.floor(rnd() * 2);
      for (let i = 0; i < n; i++) {
        const w = Math.round(150 + rnd() * 70);
        platforms.push({ x: Math.round(cx), y: cy, w, h: 18 });
        cx += w + Math.round(50 + rnd() * 40); // Abstand ≥ Spielerbox (springbar)
        cy = Math.min(92, cy + Math.round(12 + rnd() * 14)); // Stufe nach oben
      }
      return cx + minLandGap(speed, 60) + rnd() * 80;
    }

    // Gravitations-Abschnitt: Orb → laufen an der Decke mit hängenden Spikes → Orb zurück
    function gravityPattern(x) {
      const orb1x = Math.round(x + gapAhead(20));
      orbs.push({ x: orb1x, kind: 'gravity', used: false });
      let cx = orb1x + 170;
      const n = 1 + Math.floor(rnd() * 3);
      let lastOb = null;
      for (let i = 0; i < n; i++) {
        const ob = addObstacle(cx, CEILING_H, true, 'spike');
        if (ob) { lastOb = ob; cx = ob.x + ob.w + minLandGap(speed, ob.w) + rnd() * 90; }
        else cx += 160;
      }
      const orb2x = Math.round((lastOb ? lastOb.x + lastOb.w : cx) + minLandGap(speed, 26) + 60 + rnd() * 120);
      orbs.push({ x: orb2x, kind: 'gravity', used: false });
      if (f.coins) addCoinsArc(orb1x + 80, CEILING_H - 60);
      return orb2x + minLandGap(speed, 0) + 80 + rnd() * 100;
    }

    // Flug-Zone: Orb → breite Lücke, die nur mit Flug (Taste halten) schaffbar ist
    function flyPattern(x) {
      const orbX = Math.round(x + gapAhead(20));
      orbs.push({ x: orbX, kind: 'fly', used: false });
      endGround(orbX + 60);
      const pitW = Math.round(speed * (FLY_FRAMES - 50) * (0.45 + rnd() * 0.3));
      const nx = orbX + 60 + pitW;
      startGround(nx);
      addCoinsArc(orbX + 60 + pitW / 2, 100);
      return nx + minLandGap(speed, 0) + 40 + rnd() * 90;
    }

    let prevKind = 'flat';
    while (cursor < levelDef.length - 500) {
      const r = rnd();
      // Nach einem Gravitations-Abschnitt (Rückflip) bzw. davor keine Lücke/Loch —
      // sonst würde man beim Zurückflippen in die Lücke fallen (unfair).
      const noPit = prevKind !== 'gravity';
      const noGravityAfterPit = prevKind !== 'gap' && prevKind !== 'fly';
      let kind;
      if (f.fly && noPit && r < 0.08) { cursor = flyPattern(cursor); kind = 'fly'; }
      else if (f.gravity && noGravityAfterPit && r < 0.16) { cursor = gravityPattern(cursor); kind = 'gravity'; }
      else if (f.platforms && r < 0.34) { cursor = blockPattern(cursor); kind = 'block'; }
      else if (f.platforms && r < 0.48) { cursor = stairsPattern(cursor); kind = 'stairs'; }
      else if (f.platforms && noPit && r < 0.60) { cursor = gapPattern(cursor); kind = 'gap'; }
      else { cursor = flatPattern(cursor); kind = 'flat'; }
      prevKind = kind;
    }
    endGround(levelDef.length + 400);

    return { def: levelDef, grounds, platforms, obstacles, orbs, coins, length: levelDef.length, speed: levelDef.speed };
  }

  /* ---------- geteilter Physik-Step (UI + Simulation) ---------- */

  function newState() {
    return { h: 0, vy: 0, jumps: 0, onGround: true, dir: 1, flyFrames: 0, dist: 0, frame: 0 };
  }

  // Oberfläche unter dem Spieler für die aktuelle Gravitation: Boden-Segmente + Plattform-Tops
  // (dir=+1) bzw. Decke + Plattform-Unterseiten (dir=-1).
  function pickSurface(level, st, px) {
    const boxX0 = px + 6, boxX1 = boxX0 + (PLAYER_SIZE - 12);
    const top = st.h + (PLAYER_SIZE - 4);
    let best = null;
    const consider = (y, x0, x1) => {
      if (x1 <= boxX0 || x0 >= boxX1) return;
      if (st.dir > 0) { if (y <= st.h + 3 && (!best || y > best.y)) best = { y, x0, x1 }; }
      else { if (y >= top - 3 && (!best || y < best.y)) best = { y, x0, x1 }; }
    };
    for (const g of level.grounds) consider(0, g.x, g.x + g.w);
    for (const p of level.platforms) {
      if (st.dir > 0) consider(p.y, p.x, p.x + p.w);
      else consider(p.y - p.h, p.x, p.x + p.w);
    }
    if (st.dir < 0) consider(CEILING_H, -1000, level.length + 1000);
    return best;
  }

  // Hindernis-Spanne (Höhenausdehnung) inkl. Bewegung — von UI und Step gemeinsam genutzt.
  function obstacleSpan(ob, frame) {
    if (!ob.moving) return { y0: ob.y0, y1: ob.y1 };
    const off = Math.sin(frame * ob.moving.speed + ob.moving.phase) * ob.moving.amp;
    if (ob.hang) return { y0: ob.y1 - ob.h - Math.max(0, off), y1: ob.y1 };
    return { y0: ob.y0, y1: ob.y0 + ob.h + Math.max(0, off) };
  }

  // Oberfläche, die in diesem Frame überquert wurde (Landung): dir=+1 -> höchste Fläche,
  // die von prevH nach st.h nach unten durchstoßen wurde; dir=-1 -> niedrigste, die nach
  // oben durchstoßen wurde. (Ohne Höhenfilter — sonst tunnelt man bei MAX_FALL durch.)
  function crossedSurface(level, st, px, prevH, prevTop) {
    const boxX0 = px + 6, boxX1 = boxX0 + (PLAYER_SIZE - 12);
    let best = null;
    const consider = (y, x0, x1) => {
      if (x1 <= boxX0 || x0 >= boxX1) return;
      if (st.dir > 0) {
        if (st.vy <= 0 && prevH >= y && st.h <= y && (!best || y > best.y)) best = { y, x0, x1 };
      } else {
        if (st.vy >= 0 && prevTop <= y && prevTop + st.vy >= y && (!best || y < best.y)) best = { y, x0, x1 };
      }
    };
    for (const g of level.grounds) consider(0, g.x, g.x + g.w);
    for (const p of level.platforms) {
      if (st.dir > 0) consider(p.y, p.x, p.x + p.w);
      else consider(p.y - p.h, p.x, p.x + p.w);
    }
    if (st.dir < 0) consider(CEILING_H, -1000, level.length + 1000);
    return best;
  }

  // Ein Frame. input = { jump: true bei Tastendruck, fly: true solange Flug-Taste gehalten }.
  // Liefert null, 'died' oder 'completed'; mutiert st und die used/collected-Flags des Levels.
  function step(st, level, input) {
    st.frame++;
    st.dist += level.speed;
    const px = PLAYER_X + st.dist;
    const boxX0 = px + 6, boxX1 = boxX0 + (PLAYER_SIZE - 12);

    // Orbs
    for (const orb of level.orbs) {
      if (orb.used) continue;
      if (boxX1 >= orb.x && boxX0 <= orb.x + 16) {
        orb.used = true;
        if (orb.kind === 'gravity') st.dir *= -1;
        else if (orb.kind === 'fly') st.flyFrames = FLY_FRAMES;
      }
    }

    // Sprung (Doppelsprung wenn freigeschaltet)
    const maxJumps = level.def.features.doubleJump ? 2 : 1;
    if (input.jump && (st.onGround || st.jumps < maxJumps)) {
      st.vy = JUMP_V * st.dir;
      st.onGround = false;
      st.jumps++;
    }

    // Schwerkraft / Flug
    if (st.flyFrames > 0) {
      st.flyFrames--;
      if (input.fly) st.vy = Math.min(st.vy + FLY_THRUST, FLY_UP_V);
      else st.vy = Math.max(st.vy - GRAVITY, -MAX_FALL);
      const cap = CEILING_H - (PLAYER_SIZE - 4);
      if (st.h > cap) { st.h = cap; if (st.vy > 0) st.vy = 0; }
    } else {
      st.vy = Math.max(-MAX_FALL, Math.min(MAX_FALL, st.vy - GRAVITY * st.dir));
    }

    const prevH = st.h, prevTop = st.h + (PLAYER_SIZE - 4);
    st.h += st.vy;
    const bottom = st.h + 4, top = st.h + (PLAYER_SIZE - 4);

    // Landen auf einer Oberfläche (one-way: nur von der richtigen Seite)
    st.onGround = false;
    const surf = crossedSurface(level, st, px, prevH, prevTop);
    if (surf) {
      if (st.dir > 0) { st.h = surf.y; st.vy = 0; st.onGround = true; st.jumps = 0; }
      else { st.h = surf.y - (PLAYER_SIZE - 4); st.vy = 0; st.onGround = true; st.jumps = 0; }
    }
    if (st.h < DEATH_H) return 'died';

    // solide Blöcke: Seiten-/Unterkanten-Crash (drauf landen wurde oben abgefangen)
    // Block-Rechteck: [p.y - p.h, p.y], Oberseite ist p.y.
    for (const p of level.platforms) {
      if (p.x > boxX1 || p.x + p.w < boxX0) continue;
      if (top <= p.y - p.h || bottom >= p.y) continue;
      if (st.onGround && st.dir > 0 && Math.abs(st.h - p.y) < 0.5) continue;
      if (st.onGround && st.dir < 0 && Math.abs(st.h + (PLAYER_SIZE - 4) - (p.y - p.h)) < 0.5) continue;
      return 'died';
    }

    // Hindernisse
    for (const ob of level.obstacles) {
      if (ob.x > boxX1 || ob.x + ob.w < boxX0) continue;
      const s = obstacleSpan(ob, st.frame);
      if (bottom < s.y1 && top > s.y0) return 'died';
    }

    // Coins (Spieler-Mitte)
    const mid = st.h + PLAYER_SIZE / 2;
    for (const c of level.coins) {
      if (!c.collected && Math.abs(c.x - px) < 24 && Math.abs(c.h - mid) < 30) c.collected = true;
    }

    if (st.dist >= level.length) return 'completed';
    return null;
  }

  /* ---------- Auto-Player (Playability) ---------- */

  function nextSurfaceAfter(level, st, edge) {
    let best = null;
    const consider = (y, x0, x1) => {
      if (x1 <= edge + 2) return;
      if (!best || x0 < best.x0) best = { y, x0, x1 };
    };
    for (const g of level.grounds) consider(0, g.x, g.x + g.w);
    for (const p of level.platforms) {
      if (st.dir > 0) consider(p.y, p.x, p.x + p.w);
      else consider(p.y - p.h, p.x, p.x + p.w);
    }
    if (st.dir < 0) consider(CEILING_H, -1000, level.length + 1000);
    return best;
  }

  function autoInput(st, level) {
    const def = level.def;
    const speed = level.speed;
    const px = PLAYER_X + st.dist;
    const front = px + 6 + (PLAYER_SIZE - 12);
    const fly = st.flyFrames > 0 && st.h < 70;
    if (st.flyFrames > 0) return { jump: false, fly };
    let jump = false;
    const maxJumps = def.features.doubleJump ? 2 : 1;
    const canJump = st.onGround || st.jumps < maxJumps;
    const trigger = speed * airFrames() * 0.35;
    const surf = pickSurface(level, st, px);
    if (surf) {
      // Hindernis auf der aktuellen Oberfläche voraus → springen; in der Luft nur bei
      // Doppelsprung-Hindernissen erneut springen (sonst fällt man bei umgekehrter
      // Gravitation zu tief nach unten)
      for (const ob of level.obstacles) {
        if (ob.surfY !== surf.y) continue;
        if (ob.x <= front - 4) continue;
        if (ob.x - front > maxJumpDistance(speed, maxJumps)) break;
        if (ob.x - front < trigger && (st.onGround || (st.jumps < maxJumps && (ob.type === 'double' || st.dir > 0)))) { jump = true; break; }
      }
      // höherer Block voraus → genau dann springen, wenn die Flugkurve auf dem Block
      // landet (Lande-Distanz der Parabel vorhersagen statt fester Schwelle)
      if (!jump && st.dir > 0 && st.onGround) {
        for (const p of level.platforms) {
          const dh = p.y - surf.y;
          if (dh <= 2 || dh > maxJumpHeight() * 0.8) continue;
          if (p.x + p.w < front) continue;
          const disc = JUMP_V * JUMP_V - 2 * GRAVITY * dh;
          if (disc < 0) continue;
          const tLand = (JUMP_V + Math.sqrt(disc)) / GRAVITY; // absteigender Ast
          const landX = front + tLand * speed;
          if (landX >= p.x + 10 && landX <= p.x + p.w - 5) { jump = true; break; }
        }
      }
      // Kante voraus: bei Lücke spät genug springen, dass die restliche Flugweite die
      // Lücke schafft; bei höherer Stufe landet die Vorhersage oben (step-up)
      if (!jump && st.onGround) {
        const edge = surf.x1;
        if (front < edge + 30) {
          const next = nextSurfaceAfter(level, st, edge);
          if (next && next.x0 > edge + 2 && next.y <= surf.y + 2) {
            const gapW = next.x0 - edge;
            const single = speed * airFrames() * 0.92;
            // breite Lücke (Doppelsprung nötig): spät an der Kante springen, in der Luft
            // folgt der Doppelsprung; schmale Lücke: so spät, dass die Flugweite reicht
            if (gapW > single ? front > edge - speed * airFrames() * 0.12
                               : edge - front < single - gapW - 5) jump = true;
          } else if (!next || next.y > surf.y + 2) {
            if (front > edge - speed * airFrames() * 0.12) jump = true;
          }
        }
      }
    }
    // in der Luft über einer Lücke: Doppelsprung nur wenn die Restlücke mehr als eine
    // halbe Sprungweite ist (bei schmalen Lücken würde man sonst ins nächste Hindernis springen)
    if (!jump && !surf && !st.onGround && st.jumps < maxJumps && st.vy < 0) {
      const next = nextSurfaceAfter(level, st, px + 6);
      const gapRest = next ? next.x0 - front : Infinity;
      if (gapRest > speed * airFrames() * 0.92 * 0.5) jump = true;
    }
    return { jump, fly };
  }

  // Spielt ein komplettes Level mit dem Auto-Player durch.
  // Liefert { completed, collisions, coinsCollected, frames, dist }.
  function simulate(levelDef, opts) {
    const o = opts || {};
    const level = generateLevel(levelDef);
    const st = newState();
    let collisions = 0, coinsCollected = 0;
    while (st.dist < level.length + 600 && st.frame < 60 * 400) {
      const ev = step(st, level, autoInput(st, level));
      if (ev === 'died') {
        collisions++;
        if (o.stopOnCollision !== false) return { completed: false, collisions, coinsCollected, frames: st.frame, dist: st.dist };
      }
      if (ev === 'completed') {
        coinsCollected = level.coins.filter((c) => c.collected).length;
        return { completed: true, collisions, coinsCollected, frames: st.frame, dist: st.dist };
      }
    }
    coinsCollected = level.coins.filter((c) => c.collected).length;
    return { completed: st.dist >= level.length, collisions, coinsCollected, frames: st.frame, dist: st.dist };
  }

  /* ---------- Fairness-Gesamtcheck eines generierten Levels ---------- */

  function checkLevel(level, levelDef) {
    const speed = levelDef.speed;
    const maxJumps = levelDef.features.doubleJump ? 2 : 1;
    const gs = level.grounds.slice().sort((a, b) => a.x - b.x);
    let prevG = null;
    for (const g of gs) {
      if (prevG && g.x > prevG.x + prevG.w + 2) {
        const gap = g.x - (prevG.x + prevG.w);
        const flyOrb = level.orbs.find((orb) => orb.kind === 'fly' && orb.x > prevG.x + prevG.w - 100 && orb.x < g.x);
        if (gap > maxJumpDistance(speed, maxJumps) && !flyOrb) {
          return { ok: false, reason: 'Lücke nicht springbar und ohne Flug-Orb: ' + Math.round(gap) };
        }
      }
      prevG = g;
    }
    for (const p of level.platforms) {
      if (p.y > maxJumpHeight() * 0.85) return { ok: false, reason: 'Plattform zu hoch: ' + p.y };
    }
    let prev = null;
    for (const ob of level.obstacles) {
      const chk = isPassable(prev, ob, levelDef);
      if (!chk.ok) return chk;
      prev = ob;
    }
    return { ok: true };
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
    GRAVITY, JUMP_V, MAX_FALL, PLAYER_X, PLAYER_SIZE, GROUND_OFFSET, CEILING_H, DEATH_H, FLY_FRAMES,
    LEVELS, OBSTACLE_TYPES, PROP_TYPES,
    mulberry32, maxJumpHeight, airFrames, maxJumpDistance, minLandGap, isPassable, checkLevel,
    generateLevel, newState, step, pickSurface, crossedSurface, obstacleSpan, autoInput, simulate, hits, scoreFor, bestForLevel,
  };
});
