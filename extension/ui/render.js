/*
 * render.js — 8-Bit-Pixel-Rendering des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Alle Sprites auf 32×32-Gitter. Palette: fill / outline / shade / secondary / blush / highlight / eye / mouth / glint / nose / heart.
 * - schleim: programmatisch (gerundetes Quadrat + Gesicht + Shading + Blush + Herzchen)
 * - fuchs / katze / eevee: Front-View-Chibi (grosser Kopf als Hauptmerkmal wie beim Schleim,
 *   kleine Körper-Andeutung) aus Basis-Formen (Ellipsen/Rechtecke/Dreiecke) komponiert mit
 *   automatischem Outline (SPRITE_DEFS); Detail-Layer (Ohren innen, Schnauze, Augen, Nase,
 *   Mund, Schnurrhaare, Fell-Details) wird danach aufgesetzt.
 * Animations-Zustände (anim): idle | happy | sleep | sit | eat | pet | walk
 *   sleep = Augen zu, sit = Squash-Transform beim Zeichnen, eat = offener Mund (Kauen per Frame),
 *   pet = Herzchen über dem Kopf + rote Backen, happy = Bob, walk = Bein-Offset pro Frame.
 * Mood biegt den Mund (happy ∪ / negativ ∩ / flat), Blinzeln alle ~12 s.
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

  /* ---------- Schleim (programmatisch) ---------- */

  const EYE_BOXES = [[9, 14], [19, 14]];
  const EYE_PIXELS = [];
  for (const [bx, by] of EYE_BOXES) {
    for (let y = by; y < by + 4; y++) for (let x = bx; x < bx + 4; x++) EYE_PIXELS.push([x, y]);
  }
  const GLINT_PIXELS = [[9, 14], [10, 14], [9, 15], [19, 14], [20, 14], [19, 15]];
  const BLUSH_PIXELS = [[7, 20], [8, 20], [23, 20], [24, 20]];

  function highlightPixels() {
    const px = [];
    const cx = 10, cy = 9, r = 3.2;
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        const dx = (x - cx) / r, dy = (y - cy) / (r * 0.6);
        if (dx * dx + dy * dy <= 1) px.push([x, y]);
      }
    }
    return px;
  }
  const HIGHLIGHT_PIXELS = highlightPixels();

  function buildBodyCells() {
    const cells = [];
    const cx = 15.5, cy = 17.5, rx = 13.4, ry = 12.4;
    const inside = (x, y) => {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      return dx * dx + dy * dy <= 1;
    };
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        if (!inside(x, y)) continue;
        const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
        const dy = (y - cy) / ry;
        cells.push({ x, y, type: edge ? 'outline' : (dy > 0.55 ? 'shade' : 'fill') });
      }
    }
    return cells;
  }
  const BODY_CELLS = buildBodyCells();

  // slimeCells(mood, blink, anim, frame) — anim: sleep (Augen zu), eat (offener Mund/Kauen), pet (Herzchen + rote Backen)
  function slimeCells(mood, blink, anim, frame) {
    const map = {};
    for (const c of BODY_CELLS) map[c.x + ',' + c.y] = { x: c.x, y: c.y, type: c.type };
    const set = (pixels, type, force) => {
      for (const [x, y] of pixels) {
        const k = x + ',' + y;
        if (map[k] && (force || map[k].type === 'fill')) map[k] = { x, y, type };
      }
    };
    set(HIGHLIGHT_PIXELS, 'highlight');
    const closed = blink || anim === 'sleep';
    if (closed) set(EYE_PIXELS, 'outline', true);
    else {
      set(EYE_PIXELS, 'eye');
      set(GLINT_PIXELS, 'glint', true);
    }
    if (anim === 'eat' && Math.floor((frame || 0) / 4) % 2 === 0) {
      set(mouthDisc(15.5, 24.5, 2.4), 'mouth', true);
    } else {
      set(mouthPixels(mouthForMood(mood).kind), 'mouth');
    }
    if (anim === 'pet') {
      set(BLUSH_PIXELS, 'heart', true);
    } else {
      set(BLUSH_PIXELS, 'blush');
    }
    const cells = Object.values(map);
    if (anim === 'pet') cells.push.apply(cells, heartCells(13, 0, frame));
    return cells;
  }

  /* ---------- Tier-Sprites: Front-View-Chibi aus Formen komponiert ----------
   * Basis-Formen: ellipse {shape:'ellipse',cx,cy,rx,ry,type} | rect {shape:'rect',x,y,w,h,type}
   *               | tri {shape:'tri',cx,y,w,h,type} (Spitze oben)
   * Reihenfolge in base ist die Mal-Reihenfolge (hinten zuerst). Danach automatischer
   * Outline über die gesamte Silhouette; dann Detail-Layer (darf fill/shade/secondary
   * übermalen und freie Zellen neu belegen, z. B. Schnurrhaare).
   */
  function paintShape(p, cb) {
    if (p.shape === 'ellipse') {
      for (let y = 0; y < GRID; y++) {
        for (let x = 0; x < GRID; x++) {
          const dx = (x - p.cx) / p.rx, dy = (y - p.cy) / p.ry;
          if (dx * dx + dy * dy <= 1) cb(x, y);
        }
      }
    } else if (p.shape === 'rect') {
      for (let y = Math.round(p.y); y < p.y + p.h; y++) {
        for (let x = Math.round(p.x); x < p.x + p.w; x++) cb(x, y);
      }
    } else if (p.shape === 'tri') {
      for (let yy = 0; yy < p.h; yy++) {
        const half = (p.w / 2) * (1 - yy / p.h);
        for (let xx = Math.round(p.cx - half); xx <= Math.round(p.cx + half); xx++) {
          cb(xx, Math.round(p.y + yy));
        }
      }
    }
  }

  function composeCells(def) {
    const map = {};
    const set = (x, y, type, mode, leg) => {
      if (x < 0 || x >= GRID || y < 0 || y >= GRID) return;
      const k = x + ',' + y;
      const cur = map[k];
      if (mode === 'base' || !cur || ['fill', 'shade', 'secondary', 'eye'].indexOf(cur.type) !== -1) {
        map[k] = { x, y, type, leg: leg || (cur && cur.leg) || undefined };
      }
    };
    for (const p of def.base) paintShape(p, (x, y) => set(x, y, p.type, 'base', p.leg));
    for (const k of Object.keys(map)) {
      const c = map[k];
      const edge = [[c.x - 1, c.y], [c.x + 1, c.y], [c.x, c.y - 1], [c.x, c.y + 1]].some(([x, y]) => !map[x + ',' + y]);
      if (edge) map[k] = { x: c.x, y: c.y, type: 'outline', leg: c.leg };
    }
    for (const p of def.detail) paintShape(p, (x, y) => set(x, y, p.type, 'detail', p.leg));
    return Object.values(map);
  }

  // Front-View-Chibi im Stil niedlicher Referenz-Sprites: ein grosser, runder Kopf
  // (Hauptmerkmal, wie beim Schleim) fuellt das Bild, darunter eine kleine, runde
  // Körper-Andeutung. Gemeinsame Teile (Kopf/Körper/Füsschen/Gesicht) als Konstanten,
  // pro Spezies nur Ohren/Schnauze/Whisker/Ruff + Schwanzspitze verschieden.
  const HEAD = { shape: 'ellipse', cx: 15.5, cy: 15.5, rx: 10.5, ry: 9.5, type: 'fill' };
  const BODY = { shape: 'ellipse', cx: 15.5, cy: 28.2, rx: 6.5, ry: 3.8, type: 'fill' };
  const FEET = [
    { shape: 'rect', x: 10.5, y: 30, w: 3, h: 1.6, type: 'shade', leg: 'front' },
    { shape: 'rect', x: 18.5, y: 30, w: 3, h: 1.6, type: 'shade', leg: 'back' },
  ];
  const EYES = [
    { shape: 'ellipse', cx: 10.7, cy: 14.5, rx: 1.9, ry: 2.5, type: 'eye' },
    { shape: 'ellipse', cx: 10, cy: 13.4, rx: 0.8, ry: 0.8, type: 'glint' },
    { shape: 'ellipse', cx: 20.3, cy: 14.5, rx: 1.9, ry: 2.5, type: 'eye' },
    { shape: 'ellipse', cx: 19.6, cy: 13.4, rx: 0.8, ry: 0.8, type: 'glint' },
  ];
  const CHIN_SHADE = { shape: 'ellipse', cx: 15.5, cy: 21.8, rx: 8.5, ry: 3.6, type: 'shade' };
  const MUZZLE = { shape: 'ellipse', cx: 15.5, cy: 20.6, rx: 4.8, ry: 3.3, type: 'secondary' };
  const NOSE = { shape: 'ellipse', cx: 15.5, cy: 18.7, rx: 1.1, ry: 0.8, type: 'nose' };
  const BLUSH = [
    { shape: 'ellipse', cx: 7.8, cy: 18.6, rx: 1.4, ry: 0.9, type: 'blush' },
    { shape: 'ellipse', cx: 23.2, cy: 18.6, rx: 1.4, ry: 0.9, type: 'blush' },
  ];
  const HIGHLIGHT = { shape: 'ellipse', cx: 9.5, cy: 9, rx: 3, ry: 1.8, type: 'highlight' };
  const BELLY = { shape: 'ellipse', cx: 15.5, cy: 29, rx: 4, ry: 2.2, type: 'secondary' };

  const SPRITE_DEFS = {
    fuchs: {
      base: [
        BODY,
        HEAD,
        { shape: 'tri', cx: 8, y: 2.5, w: 5.5, h: 7, type: 'fill' },              // spitze Ohren
        { shape: 'tri', cx: 23, y: 2.5, w: 5.5, h: 7, type: 'fill' },
        FEET[0], FEET[1],
      ],
      detail: [
        { shape: 'tri', cx: 8, y: 4.5, w: 2.8, h: 3.8, type: 'secondary' },       // Ohren innen hell
        { shape: 'tri', cx: 23, y: 4.5, w: 2.8, h: 3.8, type: 'secondary' },
        CHIN_SHADE,                                                              // Rundungs-Shading am Kinn
        MUZZLE,
        BELLY,
        EYES[0], EYES[1], EYES[2], EYES[3],
        NOSE, BLUSH[0], BLUSH[1], HIGHLIGHT,
      ],
    },
    katze: {
      base: [
        BODY,
        HEAD,
        { shape: 'tri', cx: 8.5, y: 3, w: 5, h: 6.5, type: 'fill' },              // Ohren
        { shape: 'tri', cx: 22.5, y: 3, w: 5, h: 6.5, type: 'fill' },
        FEET[0], FEET[1],
      ],
      detail: [
        { shape: 'tri', cx: 8.5, y: 5, w: 2.4, h: 3.2, type: 'secondary' },       // Ohren innen hell
        { shape: 'tri', cx: 22.5, y: 5, w: 2.4, h: 3.2, type: 'secondary' },
        { shape: 'rect', x: 2.5, y: 19.3, w: 4, h: 0.8, type: 'outline' },        // Schnurrhaare
        { shape: 'rect', x: 2.5, y: 21, w: 4, h: 0.8, type: 'outline' },
        { shape: 'rect', x: 25.5, y: 19.3, w: 4, h: 0.8, type: 'outline' },
        { shape: 'rect', x: 25.5, y: 21, w: 4, h: 0.8, type: 'outline' },
        CHIN_SHADE,
        { shape: 'ellipse', cx: 15.5, cy: 20.6, rx: 4.4, ry: 3, type: 'secondary' }, // helle Schnauze
        BELLY,
        EYES[0], EYES[1], EYES[2], EYES[3],
        NOSE, BLUSH[0], BLUSH[1], HIGHLIGHT,
      ],
    },
    eevee: {
      base: [
        { shape: 'ellipse', cx: 15.5, cy: 17, rx: 12.5, ry: 10.5, type: 'secondary' }, // grosser heller Ruff (Kragen)
        BODY,
        { shape: 'ellipse', cx: 15.5, cy: 15, rx: 8.5, ry: 8, type: 'fill' },      // Gesicht im Ruff
        { shape: 'tri', cx: 8, y: 2, w: 4.5, h: 7, type: 'fill' },                 // lange Ohren
        { shape: 'tri', cx: 23, y: 2, w: 4.5, h: 7, type: 'fill' },
        FEET[0], FEET[1],
      ],
      detail: [
        { shape: 'tri', cx: 8, y: 2, w: 4.5, h: 2.2, type: 'shade' },             // dunkle Ohrenspitzen
        { shape: 'tri', cx: 23, y: 2, w: 4.5, h: 2.2, type: 'shade' },
        { shape: 'ellipse', cx: 10.5, cy: 14, rx: 2.1, ry: 2.7, type: 'eye' },     // sehr grosse Augen
        { shape: 'ellipse', cx: 9.7, cy: 12.9, rx: 0.9, ry: 0.9, type: 'glint' },
        { shape: 'ellipse', cx: 20.5, cy: 14, rx: 2.1, ry: 2.7, type: 'eye' },
        { shape: 'ellipse', cx: 19.7, cy: 12.9, rx: 0.9, ry: 0.9, type: 'glint' },
        { shape: 'ellipse', cx: 15.5, cy: 20.5, rx: 6.5, ry: 2.8, type: 'shade' }, // Kinn-Shading
        { shape: 'ellipse', cx: 15.5, cy: 18.2, rx: 0.9, ry: 0.7, type: 'nose' },
        { shape: 'ellipse', cx: 8.3, cy: 17.6, rx: 1.3, ry: 0.9, type: 'blush' },
        { shape: 'ellipse', cx: 22.7, cy: 17.6, rx: 1.3, ry: 0.9, type: 'blush' },
        { shape: 'ellipse', cx: 15.5, cy: 28.5, rx: 4, ry: 2.5, type: 'secondary' }, // heller Bauch
        { shape: 'ellipse', cx: 8, cy: 11.5, rx: 2.6, ry: 1.6, type: 'highlight' },  // Glanz im Ruff
      ],
    },
  };

  // Mund als eigene Pixel-Linie (biegt sich je Mood: smile ∪ / frown ∩ / flat).
  // yEdge = Kante des Mundes; smile senkt die Mitte ab, frown hebt sie an.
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

  const SPRITE_CACHE = {};
  function maskCells(speciesId) {
    if (SPRITE_CACHE[speciesId]) return SPRITE_CACHE[speciesId].map((c) => ({ x: c.x, y: c.y, type: c.type, leg: c.leg }));
    const def = SPRITE_DEFS[speciesId];
    if (!def) return null;
    const cells = composeCells(def);
    SPRITE_CACHE[speciesId] = cells;
    return cells.map((c) => ({ x: c.x, y: c.y, type: c.type, leg: c.leg }));
  }

  // Tier-Sprite-Zellen nach Mood/Animation.
  function spriteCells(speciesId, mood, blink, anim, frame) {
    const cells = maskCells(speciesId);
    if (!cells) return null;
    const f = typeof frame === 'number' ? frame : 0;
    // Mund neu als Pixel setzen (alte Mund-Zellen entfernen — sie kamen frueher aus dem Detail-Layer)
    for (let i = cells.length - 1; i >= 0; i--) if (cells[i].type === 'mouth') cells.splice(i, 1);
    if (anim === 'eat' && Math.floor(f / 4) % 2 === 0) {
      // offener Mund (Kauen): Kreis statt Linie
      for (const [x, y] of mouthDisc(15.5, 21.5, 2.2)) cells.push({ x, y, type: 'mouth' });
    } else {
      for (const [x, y] of animalMouthPixels(mouthForMood(mood).kind, MOUTH_Y_EDGE[speciesId] || 21)) {
        cells.push({ x, y, type: 'mouth' });
      }
    }
    if (blink || anim === 'sleep') for (const c of cells) if (c.type === 'eye') c.type = 'outline';
    if (anim === 'pet') {
      for (const c of cells) if (c.type === 'blush') c.type = 'heart';
      cells.push.apply(cells, heartCells(13, 0, f));
    }
    if (anim === 'walk') {
      const step = [0, 1, 0, -1][Math.floor(f / 2) % 4];
      for (const c of cells) {
        if (!c.leg) continue;
        const nx = c.x + (c.leg === 'front' ? step : -step);
        c.x = Math.max(0, Math.min(GRID - 1, nx));
      }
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

  // sit: Sprite nach unten squashen (flacher) — im Chibi-Look "hingesetzt".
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

  return { drawCompanion, mouthForMood, pixelPalette, slimeCells, spriteCells, SPRITE_DEFS, GRID, ANIMS, heartCells, squashCells };
});
