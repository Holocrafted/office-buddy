/*
 * render.js — 8-Bit-Pixel-Rendering des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Alle Sprites auf 32×32-Gitter. Palette: fill / outline / shade / secondary / blush / highlight / eye / glint / nose / mouth.
 * - schleim: programmatisch (gerundetes Quadrat + Gesicht + Shading + Blush)
 * - fuchs / katze / eevee: Side-View-Ganzkörper, aus Basis-Formen (Ellipsen/Rechtecke/Dreiecke) komponiert
 *   mit automatischem Outline (SPRITE_DEFS) — realistischere Proportionen (Kopf/Schnauze/Ohren, Körper,
 *   Beine/Pfoten, Schwanz). Detail-Layer (Augen, Nase, Mund, Fell-Details) wird nach dem Outline aufgesetzt.
 * Mood biegt den Mund (happy ∪ / negativ ∩ / flat), Blinzeln alle ~12s, happy-Bob in ganzen Pixeln.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyRender = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const GRID = 32; // Sprite-Gitter 32×32 px (8-Bit-Look)
  const INK = '#1c1f2a'; // Augen/Nase/Mund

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
      nose: INK,
      glint: '#ffffff',
    };
  }

  /* ---------- Mood → Mund ---------- */

  function mouthForMood(mood) {
    if (mood === 'happy') return { kind: 'smile', width: 0.5, depth: 0.35 };
    if (['sad', 'lonely', 'angry', 'stressed', 'anxious'].indexOf(mood) !== -1) {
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

  function slimeCells(mood, blink) {
    const map = {};
    for (const c of BODY_CELLS) map[c.x + ',' + c.y] = { x: c.x, y: c.y, type: c.type };
    const set = (pixels, type, force) => {
      for (const [x, y] of pixels) {
        const k = x + ',' + y;
        if (map[k] && (force || map[k].type === 'fill')) map[k] = { x, y, type };
      }
    };
    set(HIGHLIGHT_PIXELS, 'highlight');
    set(BLUSH_PIXELS, 'blush');
    if (blink) set(EYE_PIXELS, 'outline', true);
    else {
      set(EYE_PIXELS, 'eye');
      set(GLINT_PIXELS, 'glint', true);
    }
    set(mouthPixels(mouthForMood(mood).kind), 'mouth');
    return Object.values(map);
  }

  /* ---------- Tier-Sprites: Side-View aus Formen komponiert ----------
   * Basis-Formen: ellipse {shape:'ellipse',cx,cy,rx,ry,type} | rect {shape:'rect',x,y,w,h,type}
   *               | tri {shape:'tri',cx,y,w,h,type} (Spitze oben)
   * Danach automatischer Outline; dann Detail-Layer (darf nur fill/shade/secondary übermalen).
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
      if (mode === 'base' || !cur || ['fill', 'shade', 'secondary'].indexOf(cur.type) !== -1) {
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

  // Side-View, Blick nach links, Chibi-Proportionen im Stil von ToffeeCrafts Fox Pack
  // (großer Kopf, kleiner Körper, kurze Beine, buschiger Schwanz, helle Brust/Bauch/Schwanzspitze).
  // Beine tragen ein leg-Tag ('front'/'back') für die Walk-Animation (Offset pro Frame).
  const SPRITE_DEFS = {
    fuchs: {
      base: [
        { shape: 'ellipse', cx: 26.5, cy: 15, rx: 4.5, ry: 6, type: 'fill' },    // buschiger Schwanz
        { shape: 'ellipse', cx: 17, cy: 20, rx: 7, ry: 5, type: 'fill' },        // kleiner Körper
        { shape: 'ellipse', cx: 10, cy: 11, rx: 6.5, ry: 6, type: 'fill' },      // großer Kopf
        { shape: 'tri', cx: 6.5, y: 3, w: 3.5, h: 5, type: 'fill' },             // Ohren
        { shape: 'tri', cx: 12, y: 3, w: 3.5, h: 5, type: 'fill' },
        { shape: 'rect', x: 13, y: 23, w: 2.2, h: 4.5, type: 'fill', leg: 'front' },   // Beine (kurz)
        { shape: 'rect', x: 19, y: 23, w: 2.2, h: 4.5, type: 'fill', leg: 'back' },
        { shape: 'rect', x: 12.4, y: 27, w: 3, h: 1.6, type: 'shade', leg: 'front' },  // Pfoten
        { shape: 'rect', x: 18.4, y: 27, w: 3, h: 1.6, type: 'shade', leg: 'back' },
      ],
      detail: [
        { shape: 'ellipse', cx: 28.5, cy: 10.5, rx: 2.2, ry: 2.2, type: 'secondary' }, // Schwanzspitze hell
        { shape: 'ellipse', cx: 4.5, cy: 13.5, rx: 2.8, ry: 2.2, type: 'secondary' },  // Schnauze hell
        { shape: 'ellipse', cx: 11.5, cy: 18, rx: 3, ry: 3.5, type: 'secondary' },      // Brust hell
        { shape: 'ellipse', cx: 2.8, cy: 12.8, rx: 1.3, ry: 1.1, type: 'nose' },       // Nase
        { shape: 'rect', x: 8, y: 9.5, w: 2, h: 2, type: 'eye' },
        { shape: 'rect', x: 8, y: 9.5, w: 1, h: 1, type: 'glint' },
        { shape: 'rect', x: 3.5, y: 15.5, w: 2.5, h: 1, type: 'mouth' },               // Mund
        { shape: 'ellipse', cx: 17, cy: 23.2, rx: 5.5, ry: 1.4, type: 'shade' },       // Bauch
        { shape: 'ellipse', cx: 13, cy: 8.5, rx: 2, ry: 1.3, type: 'highlight' },
        { shape: 'tri', cx: 6.5, y: 4, w: 1.6, h: 3, type: 'secondary' },              // Ohren innen
        { shape: 'tri', cx: 12, y: 4, w: 1.6, h: 3, type: 'secondary' },
      ],
    },
    katze: {
      base: [
        { shape: 'ellipse', cx: 25, cy: 13, rx: 2.2, ry: 5.5, type: 'fill' },     // Schwanz hoch (gebogen angedeutet)
        { shape: 'ellipse', cx: 17, cy: 20, rx: 6.5, ry: 4.5, type: 'fill' },     // schlanker Körper
        { shape: 'ellipse', cx: 10, cy: 11, rx: 5.5, ry: 5.5, type: 'fill' },     // Kopf
        { shape: 'tri', cx: 6.5, y: 3.5, w: 3, h: 4.5, type: 'fill' },            // Ohren
        { shape: 'tri', cx: 12.5, y: 3.5, w: 3, h: 4.5, type: 'fill' },
        { shape: 'rect', x: 13.5, y: 23, w: 2, h: 4.5, type: 'fill', leg: 'front' },
        { shape: 'rect', x: 19.5, y: 23, w: 2, h: 4.5, type: 'fill', leg: 'back' },
        { shape: 'rect', x: 13, y: 27, w: 2.8, h: 1.5, type: 'shade', leg: 'front' },
        { shape: 'rect', x: 19, y: 27, w: 2.8, h: 1.5, type: 'shade', leg: 'back' },
      ],
      detail: [
        { shape: 'ellipse', cx: 25, cy: 8.5, rx: 2.2, ry: 2, type: 'secondary' },  // Schwanzspitze
        { shape: 'ellipse', cx: 4.5, cy: 13, rx: 2.4, ry: 1.8, type: 'secondary' }, // Schnauze hell
        { shape: 'ellipse', cx: 11.5, cy: 18.5, rx: 2.6, ry: 3, type: 'secondary' },// Brust hell
        { shape: 'rect', x: 0.5, y: 12, w: 3, h: 0.8, type: 'outline' },           // Schnurrhaare
        { shape: 'rect', x: 0.5, y: 14.5, w: 3, h: 0.8, type: 'outline' },
        { shape: 'ellipse', cx: 3, cy: 12.3, rx: 1.1, ry: 0.9, type: 'nose' },     // Nase
        { shape: 'rect', x: 8, y: 9.5, w: 2, h: 2, type: 'eye' },
        { shape: 'rect', x: 8, y: 9.5, w: 1, h: 1, type: 'glint' },
        { shape: 'rect', x: 3.5, y: 15, w: 2.5, h: 1, type: 'mouth' },             // Mund
        { shape: 'ellipse', cx: 17, cy: 23, rx: 5.5, ry: 1.2, type: 'shade' },     // Bauch
        { shape: 'ellipse', cx: 13, cy: 9, rx: 1.8, ry: 1.2, type: 'highlight' },
        { shape: 'tri', cx: 6.5, y: 4.5, w: 1.4, h: 2.6, type: 'secondary' },      // Ohren innen
        { shape: 'tri', cx: 12.5, y: 4.5, w: 1.4, h: 2.6, type: 'secondary' },
      ],
    },
    eevee: {
      base: [
        { shape: 'ellipse', cx: 26, cy: 18, rx: 3.5, ry: 4.5, type: 'fill' },     // buschiger Schwanz
        { shape: 'ellipse', cx: 17, cy: 21, rx: 6, ry: 4.5, type: 'fill' },       // Körper
        { shape: 'ellipse', cx: 12, cy: 13, rx: 8.5, ry: 7.5, type: 'secondary' },// großer Ruff (Kragen)
        { shape: 'ellipse', cx: 11, cy: 13, rx: 5.5, ry: 5, type: 'fill' },       // Gesicht
        { shape: 'tri', cx: 7, y: 3, w: 3, h: 4.5, type: 'fill' },                // Ohren
        { shape: 'tri', cx: 15, y: 3, w: 3, h: 4.5, type: 'fill' },
        { shape: 'rect', x: 13.5, y: 24, w: 2, h: 3.5, type: 'fill', leg: 'front' },
        { shape: 'rect', x: 19, y: 24, w: 2, h: 3.5, type: 'fill', leg: 'back' },
        { shape: 'rect', x: 13, y: 27, w: 2.8, h: 1.4, type: 'shade', leg: 'front' },
        { shape: 'rect', x: 18.5, y: 27, w: 2.8, h: 1.4, type: 'shade', leg: 'back' },
      ],
      detail: [
        { shape: 'ellipse', cx: 26, cy: 14.5, rx: 1.8, ry: 1.8, type: 'shade' },   // dunkle Schwanzspitze
        { shape: 'rect', x: 8, y: 11, w: 2.4, h: 2.4, type: 'eye' },               // große Augen
        { shape: 'rect', x: 8, y: 11, w: 1.2, h: 1.2, type: 'glint' },
        { shape: 'rect', x: 10.8, y: 14, w: 1.4, h: 1.1, type: 'nose' },           // Nase
        { shape: 'rect', x: 10.2, y: 15.8, w: 2.4, h: 1, type: 'mouth' },          // Mund
        { shape: 'rect', x: 6.8, y: 14.5, w: 1.5, h: 1.2, type: 'blush' },
        { shape: 'ellipse', cx: 17, cy: 24, rx: 4.5, ry: 1.6, type: 'secondary' }, // heller Bauch
        { shape: 'ellipse', cx: 7.5, cy: 7.5, rx: 1.8, ry: 1.3, type: 'highlight' },// Glanz im Ruff
      ],
    },
  };

  const SPRITE_CACHE = {};
  function maskCells(speciesId) {
    if (SPRITE_CACHE[speciesId]) return SPRITE_CACHE[speciesId].map((c) => ({ x: c.x, y: c.y, type: c.type, leg: c.leg }));
    const def = SPRITE_DEFS[speciesId];
    if (!def) return null;
    const cells = composeCells(def);
    SPRITE_CACHE[speciesId] = cells;
    return cells.map((c) => ({ x: c.x, y: c.y, type: c.type, leg: c.leg }));
  }

  // Tier-Sprite-Zellen nach Mood/Animation: Mund biegt (smile ∪ / frown ∩ / flat), Blinzeln schließt Augen,
  // Walk-Animation versetzt Vorder-/Hinterbeine abwechselnd um 1 px.
  function spriteCells(speciesId, mood, blink, anim, frame) {
    const cells = maskCells(speciesId);
    if (!cells) return null;
    const mouth = cells.filter((c) => c.type === 'mouth');
    const kind = mouthForMood(mood).kind;
    if (mouth.length > 0 && kind !== 'flat') {
      const xs = mouth.map((c) => c.x);
      const minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
      const span = Math.max(1, maxX - minX);
      for (const c of mouth) {
        const t = (c.x - minX + 0.5) / (span + 1);
        const bend = Math.round(1.2 * Math.sin(Math.PI * t));
        c.y = kind === 'smile' ? c.y + bend : c.y - bend;
      }
    }
    if (blink) for (const c of cells) if (c.type === 'eye') c.type = 'outline';
    if (anim === 'walk') {
      const step = [0, 1, 0, -1][Math.floor((frame || 0) / 2) % 4];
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

  function drawSlimeSprite(ctx, S, color, mood, frame) {
    const f = typeof frame === 'number' ? frame : 0;
    const bob = mood === 'happy' ? Math.round(Math.sin(f / 4) * 2) : 0;
    const blink = f % 48 >= 45;
    drawCells(ctx, S, slimeCells(mood, blink), color, bob);
  }

  function drawMaskSprite(ctx, S, speciesId, color, mood, frame, anim) {
    const f = typeof frame === 'number' ? frame : 0;
    let bob = 0;
    if (anim === 'walk') bob = Math.floor(f / 2) % 2;
    else if (mood === 'happy') bob = Math.round(Math.sin(f / 4) * 2);
    const blink = f % 48 >= 45;
    drawCells(ctx, S, spriteCells(speciesId, mood, blink, anim, f), color, bob);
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

  // drawCompanion(canvas, { speciesId, color, mood, frame })
  function drawCompanion(canvas, opts) {
    const o = opts || {};
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = false; // harte Pixel (8-Bit-Look)
    const S = Math.min(canvas.width, canvas.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (o.speciesId === 'schleim') drawSlimeSprite(ctx, S, o.color, o.mood, o.frame);
    else if (SPRITE_DEFS[o.speciesId]) drawMaskSprite(ctx, S, o.speciesId, o.color, o.mood, o.frame, o.anim);
    else drawBlob(ctx, S, o.color, o.mood, o.frame);
    return canvas;
  }

  return { drawCompanion, mouthForMood, pixelPalette, slimeCells, spriteCells, SPRITE_DEFS, GRID };
});
