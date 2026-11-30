/*
 * render.js — 8-Bit-Pixel-Rendering des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Retro-Look v2: echte Pixel-Maps (32×32, eine String-Zeile pro Reihe) statt weicher Formen.
 * Zeichen → Zelltyp:  o=outline  f=fill  s=shade  h=highlight  w=secondary(hell)  e=eye  g=glint
 *                    b=blush  n=nose  k=Schnurrhaar(outline)  L/R=Füsschen (leg front/back, walk)
 * Der Mund ('m') wird dynamisch je Mood gesetzt (smile ∪ / frown ∩ / flat), eat zeichnet einen
 * offenen Mund (Kreis, kauen per Frame). Palette: fill / outline / shade / secondary / blush /
 * highlight / eye / mouth / glint / nose / heart (siehe pixelPalette).
 * Animations-Zustände (anim): idle | happy | sleep | sit | eat | pet | walk
 *   sleep = Augen zu, sit = Squash-Transform, pet = Herzchen über dem Kopf + rote Backen,
 *   walk = Bein-Offset pro Frame, happy/pet = Bob.
 * Spezies: schleim (klassischer Blob-Slime), fuchs (Kitsune: spitze Ohren, weisse Schnauze,
 * weisse Schwanzspitze), eevee (grosser heller Ruff, lange Ohren mit dunklen Spitzen),
 * katze (Dreiecksohren rosa innen, Schnurrhaare, rosa Nase, Stirnstreifen).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyRender = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const GRID = 32; // Sprite-Gitter 32×32 px (8-Bit-Look)
  const INK = '#1c1f2a'; // Augen/Nase/Mund
  const HEART = '#ff5f7a'; // Herzchen (pet)
  const ANIMS = ['idle', 'happy', 'sleep', 'sit', 'eat', 'pet', 'walk'];

  /* ---------- Farb-Helfer (rein, testbar) ---------- */

  function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    const n = parseInt(full, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function mix(hex, target, amt) {
    const c = hexToRgb(hex);
    const m = (a, b) => Math.round(a + (b - a) * amt);
    return 'rgb(' + m(c.r, target.r) + ',' + m(c.g, target.g) + ',' + m(c.b, target.b) + ')';
  }

  function pixelPalette(color) {
    const base = color || '#5fd35f';
    return {
      fill: base,
      outline: mix(base, { r: 0, g: 0, b: 0 }, 0.45),
      shade: mix(base, { r: 0, g: 0, b: 0 }, 0.18),
      secondary: mix(base, { r: 255, g: 255, b: 255 }, 0.8),
      blush: mix(base, { r: 255, g: 130, b: 150 }, 0.5),
      highlight: mix(base, { r: 255, g: 255, b: 255 }, 0.45),
      ink: INK,
      eye: INK,
      mouth: INK,
      nose: INK,
      glint: '#ffffff',
      heart: HEART,
    };
  }

  /* ---------- Mood → Mund ---------- */

  function mouthForMood(mood) {
    if (mood === 'happy') return { kind: 'smile', width: 0.5, depth: 0.35 };
    if (['sad', 'lonely', 'angry', 'stressed', 'anxious', 'hungry'].indexOf(mood) !== -1) {
      return { kind: 'frown', width: 0.42, depth: 0.3 };
    }
    return { kind: 'flat', width: 0.3, depth: 0 };
  }

  // Schleim-Mund: breite Pixel-Linie x9..22, smile senkt die Mitte, frown hebt sie.
  function mouthPixels(kind) {
    const px = [];
    const x0 = 9, x1 = 22;
    for (let x = x0; x <= x1; x++) {
      const t = (x - x0) / (x1 - x0);
      if (kind === 'smile') px.push([x, 23 + Math.round(3.5 * Math.sin(Math.PI * t))]);
      else if (kind === 'frown') px.push([x, 26 - Math.round(3.5 * Math.sin(Math.PI * t))]);
      else px.push([x, 24]);
    }
    return px;
  }

  // Tier-Mund: kurze Pixel-Linie x13..18 an yEdge, smile senkt, frown hebt die Mitte.
  const MOUTH_Y_EDGE = { fuchs: 21, katze: 21, eevee: 20 };
  function animalMouthPixels(kind, yEdge) {
    const px = [];
    const x0 = 13, x1 = 18;
    for (let x = x0; x <= x1; x++) {
      const t = (x - x0) / (x1 - x0);
      const bend = Math.round(1.5 * Math.sin(Math.PI * t));
      let y;
      if (kind === 'smile') y = yEdge + bend;
      else if (kind === 'frown') y = yEdge + 2 - bend;
      else y = yEdge + 1;
      px.push([x, y]);
    }
    return px;
  }

  // Offener Mund (eat): ausgefüllter Kreis.
  function mouthDisc(cx, cy, r) {
    const px = [];
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r * r) px.push([x, y]);
      }
    }
    return px;
  }

  // Herzchen (pet) über dem Kopf, schwebt im Frame-Rhythmus.
  const HEART_SHAPE = [[1, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [1, 2], [2, 2], [3, 2], [2, 3]];
  function heartCells(cx, cy, frame) {
    const lift = Math.floor((frame || 0) / 4) % 2 === 0 ? 0 : -1;
    return HEART_SHAPE
      .map(([dx, dy]) => ({ x: cx + dx, y: cy + dy + lift, type: 'heart' }))
      .filter((c) => c.x >= 0 && c.x < GRID && c.y >= 0 && c.y < GRID);
  }

  /* ---------- Pixel-Maps (32×32, Retro-Charaktere) ---------- */

  const CHAR_TYPE = {
    o: 'outline', f: 'fill', s: 'shade', h: 'highlight', w: 'secondary',
    e: 'eye', g: 'glint', b: 'blush', n: 'nose', m: 'mouth', k: 'outline',
    L: 'shade', R: 'shade',
  };

  const SPRITE_MAPS = {
    schleim: [
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "................................",
      "...........hhoooooooo...........",
      ".........hhffffffffffoo.........",
      "........hhhffffffffffffo........",
      ".......ohhffffffffffffffo.......",
      "......offffffffffffffffffo......",
      ".....offffffffffffffffffffo.....",
      "....offffffffffffffffffffffo....",
      "....offffgeeffffffffgeeffffo....",
      "....offffeeeffffffffeeeffffo....",
      "....offffeeeffffffffeeeffffo....",
      "....offffeeeffffffffeeeffffo....",
      "....offffffffffffffffffffffo....",
      "....offffffffffffffffffffffo....",
      "....ofbbffffffffffffffffbbfo....",
      "....offffffffffffffffffffffo....",
      "....offfffffffffffffffffffso....",
      ".....osfffffffffffffffffffo.....",
      "......offfffffffffffffffso......",
      ".......osfffffffffffffffo.......",
      "........ofsfffffffffffso........",
      ".........oofsfsfsfsfsoo.........",
      "...........oooooooooo...........",
      "................................",
      "................................",
      "................................",
    ],
    fuchs: [
      "................................",
      "................................",
      ".....ossssso........ossssso.....",
      ".....ofsssfo........ofsssfo.....",
      "......offfo..........offfo......",
      "......owwwo..........owwwo......",
      ".......wwwo..oossoo...wwwo......",
      ".......wwhfoofffsffooowww.......",
      ".......hhhhhfffffffffffwo.......",
      "........hhhhfffffffffffo........",
      ".......ofhffffffffffffffo.......",
      "......offffffffffffffffffo......",
      "......offfeeffffffffeefffo......",
      "......offeeeeffffffeeeeffo......",
      "......offegeeffffffegeeffo......",
      ".....offfeeeeffffffeeeefffo.....",
      "......offeeeeffffffeeeeffo......",
      "......offfeeffffffffeefffo......",
      "......bbfffffwnnnnwfffffbb......",
      "......offffwwwwnnwwwwffffo......",
      ".......offfwwwwwwwwwwfffo.......",
      "........offwwwwwwwwwwffo........",
      ".........ofwwwwwwwwwwfo.........",
      "..........ssswwwwwwssssoooo.....",
      ".............sssssssssssfffwww..",
      "...........ssssssssssssfffwwwww.",
      "..........offfffffffffffffwwwww.",
      ".........offfffffffffffffffwww..",
      ".........osfsfsfsfsfsfsffffoo...",
      "..........osssssssssssooooo.....",
      "..........LLoffffffoRR..........",
      ".............oooooo.............",
    ],
    eevee: [
      "................................",
      "......ssssso.........ssssso.....",
      "......ossso..........ossso......",
      "......ofsfo..........ofsfo......",
      "......offfo..........offfo......",
      ".......ofo............ofo.......",
      ".......ofo............ofo.......",
      ".......ofo..oooooooo..ofo.......",
      "........o.ooffffffffoo.o........",
      "........hhhhffffffffffoo........",
      ".......ohhhhfffffffffffwo.......",
      "......owwffffffffffffffwwo......",
      ".....owwffeeeffffffeeeffwwo.....",
      "....owwwfegeeffffffgeeefwwwo....",
      "....owwwfeeeeeffffeeeeefwwwo....",
      "...owwwffeeeeffffffeeeeffwwwo...",
      "...owwwwffeeeffffffeeeffwwwwo...",
      "...owwwwffffffffffffffffwwwwo...",
      "...owwwbbffffffnnffffffbbwwwo...",
      "...owwwwwffffffffffffffwwwwwo...",
      "...owwwwwffffffffffffffwwwwwo...",
      "...owwwwwwffffffffffffwwwwwwo...",
      "....owwwwwwwffffffffwwwwwwwo....",
      "....owwwwwwwwwwwwwwwwwwwwwwo....",
      ".....owwwwwwwwwwwwwwwwwwwwo.....",
      "......owwwwwwffffffwwwwwso......",
      ".......oswsffffffffffwswo.......",
      "........osffffwwwwffffso........",
      ".........offfwwwwwwfffo.........",
      "..........offwwwwwwffo..........",
      "...........LLfwwwwfRR...........",
      ".............oooooo.............",
    ],
    katze: [
      "................................",
      "................................",
      "................................",
      "......ooooooo.......ooooooo.....",
      "......offffo........offffo......",
      "......obbbbo........obbbbo......",
      ".......bbbb..soosos..bbbb.......",
      ".......obhfooffffffoofbbo.......",
      "........hhhhffffffffffbb........",
      "........hhhhfffffffffffo........",
      ".......ofhffffffffffffffo.......",
      "......offffffffffffffffffo......",
      "......offfeeffffffffeefffo......",
      "......offeeeeffffffeeeeffo......",
      "......offegeeffffffegeeffo......",
      ".....offfeeeeffffffeeeefffo.....",
      "......offeeeeffffffeeeeffo......",
      "......offfeeffffffffeefffo......",
      "......offffffwwwwwwffffffo......",
      "..kkkkkfffffwwbbbbwwfffffkkkkk..",
      ".......offfwwwwbbwwwwfffo.......",
      "..kkkkk.offwwwwwwwwwwffo.kkkkk..",
      ".........offwwwwwwwwffo.........",
      "..........ssswwwwwwsss..........",
      ".............ssssss.............",
      "...........ssssssssss...........",
      "..........offffffffffo..........",
      ".........offffffffffffo.........",
      ".........osfsfsfsfsfsfo.........",
      "..........osssssssssso..........",
      "..........LLoffffffoRR..........",
      ".............oooooo.............",
    ],
  };

  const SPRITE_DEFS = {};
  for (const id of Object.keys(SPRITE_MAPS)) SPRITE_DEFS[id] = { map: SPRITE_MAPS[id] };

  const MAP_CACHE = {};
  function cloneCells(cells) {
    return cells.map((c) => ({ x: c.x, y: c.y, type: c.type, leg: c.leg }));
  }
  // Map → Zellen [{x,y,type,leg}]; L/R bekommen leg front/back (für walk).
  function mapCells(speciesId) {
    if (MAP_CACHE[speciesId]) return cloneCells(MAP_CACHE[speciesId]);
    const map = SPRITE_MAPS[speciesId];
    if (!map) return null;
    const cells = [];
    for (let y = 0; y < GRID; y++) {
      const row = map[y] || '';
      for (let x = 0; x < GRID; x++) {
        const ch = row.charAt(x);
        const type = CHAR_TYPE[ch];
        if (!type) continue;
        cells.push({ x, y, type, leg: ch === 'L' ? 'front' : ch === 'R' ? 'back' : undefined });
      }
    }
    MAP_CACHE[speciesId] = cells;
    return cloneCells(cells);
  }

  // Pixel-Liste auf Zellen anwenden (keyed, damit keine Doppel-Zellen entstehen).
  function applyPixels(cells, pixels, type, force) {
    const map = new Map();
    for (const c of cells) map.set(c.x + ',' + c.y, c);
    for (const p of pixels) {
      const x = p[0], y = p[1];
      if (x < 0 || x >= GRID || y < 0 || y >= GRID) continue;
      const k = x + ',' + y;
      const cur = map.get(k);
      if (cur) {
        if (force || cur.type === 'fill' || cur.type === 'secondary' || cur.type === 'shade') cur.type = type;
      } else {
        map.set(k, { x, y, type });
      }
    }
    return Array.from(map.values());
  }

  function removeType(cells, type) {
    return cells.filter((c) => c.type !== type);
  }

  // slimeCells(mood, blink, anim, frame) — anim: sleep (Augen zu), eat (offener Mund/Kauen), pet (Herzchen + rote Backen)
  function slimeCells(mood, blink, anim, frame) {
    const f = typeof frame === 'number' ? frame : 0;
    let cells = mapCells('schleim') || [];
    cells = removeType(cells, 'mouth');
    if (anim === 'eat' && Math.floor(f / 4) % 2 === 0) {
      cells = applyPixels(cells, mouthDisc(15.5, 24.5, 2.4), 'mouth', true);
    } else {
      cells = applyPixels(cells, mouthPixels(mouthForMood(mood).kind), 'mouth');
    }
    if (blink || anim === 'sleep') {
      cells = cells.map((c) => (c.type === 'eye' ? { x: c.x, y: c.y, type: 'outline', leg: c.leg } : c));
    }
    if (anim === 'pet') {
      cells = cells.map((c) => (c.type === 'blush' ? { x: c.x, y: c.y, type: 'heart', leg: c.leg } : c));
      cells.push.apply(cells, heartCells(13, 0, f));
    }
    return cells;
  }

  // Tier-Sprite-Zellen nach Mood/Animation.
  function spriteCells(speciesId, mood, blink, anim, frame) {
    const f = typeof frame === 'number' ? frame : 0;
    let cells = mapCells(speciesId);
    if (!cells) return null;
    cells = removeType(cells, 'mouth');
    if (anim === 'eat' && Math.floor(f / 4) % 2 === 0) {
      cells = applyPixels(cells, mouthDisc(15.5, 21.5, 2.2), 'mouth', true);
    } else {
      cells = applyPixels(cells, animalMouthPixels(mouthForMood(mood).kind, MOUTH_Y_EDGE[speciesId] || 21), 'mouth');
    }
    if (blink || anim === 'sleep') {
      cells = cells.map((c) => (c.type === 'eye' ? { x: c.x, y: c.y, type: 'outline', leg: c.leg } : c));
    }
    if (anim === 'pet') {
      cells = cells.map((c) => (c.type === 'blush' ? { x: c.x, y: c.y, type: 'heart', leg: c.leg } : c));
      cells.push.apply(cells, heartCells(13, 0, f));
    }
    if (anim === 'walk') {
      const step = [0, 1, 0, -1][Math.floor(f / 2) % 4];
      cells = cells.map((c) => {
        if (!c.leg) return c;
        const nx = c.x + (c.leg === 'front' ? step : -step);
        return { x: Math.max(0, Math.min(GRID - 1, nx)), y: c.y, type: c.type, leg: c.leg };
      });
    }
    return cells;
  }

  /* ---------- Zeichnen ---------- */

  function drawCells(ctx, S, cells, color, bob) {
    const scale = Math.max(1, Math.floor(S / GRID));
    const ox = Math.floor((S - GRID * scale) / 2);
    const oy = Math.floor((S - GRID * scale) / 2);
    const pal = pixelPalette(color);
    for (const c of cells) {
      ctx.fillStyle = pal[c.type] || pal.fill;
      ctx.fillRect(ox + c.x * scale, oy + (c.y + bob) * scale, scale, scale);
    }
  }

  // sit: Sprite nach unten squashen (flacher) — im Retro-Look "hingesetzt".
  function squashCells(cells) {
    return cells.map((c) => ({
      x: c.x,
      y: Math.max(0, Math.min(GRID - 1, Math.round(31 - (31 - c.y) * 0.85))),
      type: c.type,
      leg: c.leg,
    }));
  }

  function drawSlimeSprite(ctx, S, color, mood, frame, anim) {
    const f = typeof frame === 'number' ? frame : 0;
    let bob = 0;
    if (anim === 'happy' || anim === 'pet') bob = Math.round(Math.sin(f / 4) * 2);
    else if (anim === 'eat') bob = Math.floor(f / 4) % 2;
    let cells = slimeCells(mood, false, anim, f);
    if (anim === 'sit') cells = squashCells(cells);
    drawCells(ctx, S, cells, color, bob);
  }

  function drawMaskSprite(ctx, S, speciesId, color, mood, frame, anim) {
    const f = typeof frame === 'number' ? frame : 0;
    let bob = 0;
    if (anim === 'walk') bob = Math.floor(f / 2) % 2;
    else if (anim === 'happy' || anim === 'pet') bob = Math.round(Math.sin(f / 4) * 2);
    else if (anim === 'eat') bob = Math.floor(f / 4) % 2;
    let cells = spriteCells(speciesId, mood, false, anim, f);
    if (anim === 'sit') cells = squashCells(cells);
    drawCells(ctx, S, cells, color, bob);
  }

  // Pixel-Blob-Platzhalter für unbekannte Spezies (8×8-Maske)
  const MASK = [
    '..XXXX..',
    '.XXXXXX.',
    '.X.XX.X.',
    '.XXXXXX.',
    '.XXXXXX.',
    '..XXXX..',
    '.X.XX.X.',
    'XXXXXXXX',
  ];

  function drawBlob(ctx, S, color, mood, frame) {
    const cell = Math.max(1, Math.floor(S / 8));
    const bob = mood === 'happy' ? Math.round(Math.sin((frame || 0) / 4) * cell * 0.25) : 0;
    ctx.fillStyle = color || '#9cc0ee';
    for (let y = 0; y < MASK.length; y++) {
      for (let x = 0; x < MASK[y].length; x++) {
        if (MASK[y][x] === 'X') ctx.fillRect(x * cell, y * cell + bob, cell, cell);
      }
    }
  }

  // drawCompanion(canvas, { speciesId, color, mood, frame, anim })
  // anim: idle | happy | sleep | sit | eat | pet | walk (siehe ANIMS)
  function drawCompanion(canvas, opts) {
    const o = opts || {};
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false; // harte Pixel (8-Bit-Look)
    const S = Math.min(canvas.width, canvas.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (o.speciesId === 'schleim') drawSlimeSprite(ctx, S, o.color, o.mood, o.frame, o.anim);
    else if (SPRITE_DEFS[o.speciesId]) drawMaskSprite(ctx, S, o.speciesId, o.color, o.mood, o.frame, o.anim);
    else drawBlob(ctx, S, o.color, o.mood, o.frame);
    return canvas;
  }

  return { drawCompanion, mouthForMood, pixelPalette, slimeCells, spriteCells, SPRITE_DEFS, SPRITE_MAPS, GRID, ANIMS, heartCells, squashCells };
});
