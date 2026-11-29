/*
 * render.js — 8-Bit-Pixel-Rendering des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Spezies "schleim" (Alpha): Pixel-Sprite auf 16×16-Gitter — gerundetes Quadrat, Outline, Glanz,
 * Augen (mit Glint + Blinzeln) und Mund als Pixel-Bogen nach Mood (happy ∪ / negativ ∩ / sonst —).
 * Andere Spezies: Pixel-Blob-Platzhalter (bis Künstler-Pixel-Assets geliefert werden).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyRender = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const GRID = 16; // Sprite-Gitter 16×16 px (8-Bit-Look)
  const INK = '#1c1f2a'; // Augen/Mund/Outline-Basis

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

  // Palette fürs Sprite: fill = Spezies-Farbe, outline dunkler, highlight heller, ink = INK
  function pixelPalette(color) {
    const base = color || '#5fd35f';
    return {
      fill: base,
      outline: mix(base, { r: 0, g: 0, b: 0 }, 0.45),
      highlight: mix(base, { r: 255, g: 255, b: 255 }, 0.55),
      ink: INK,
    };
  }

  /* ---------- Mood → Mund ---------- */

  // happy → smile (∪), negative Stimmungen → frown (∩), sonst flat (—)
  function mouthForMood(mood) {
    if (mood === 'happy') return { kind: 'smile', width: 0.5, depth: 0.35 };
    if (['sad', 'lonely', 'angry', 'stressed', 'anxious'].indexOf(mood) !== -1) {
      return { kind: 'frown', width: 0.42, depth: 0.3 };
    }
    return { kind: 'flat', width: 0.3, depth: 0 };
  }

  // Mund als Pixel-Koordinaten (16×16-Gitter)
  const MOUTH_PIXELS = {
    smile: [[4, 11], [5, 12], [6, 13], [7, 13], [8, 13], [9, 13], [10, 12], [11, 11]],
    frown: [[4, 13], [5, 12], [6, 11], [7, 11], [8, 11], [9, 11], [10, 12], [11, 13]],
    flat: [[4, 12], [5, 12], [6, 12], [7, 12], [8, 12], [9, 12], [10, 12], [11, 12]],
  };

  const EYE_PIXELS = [[4, 7], [5, 7], [4, 8], [5, 8], [10, 7], [11, 7], [10, 8], [11, 8]];
  const GLINT_PIXELS = [[4, 7], [10, 7]];
  const HIGHLIGHT_PIXELS = [[4, 4], [5, 3], [5, 4], [6, 4], [4, 5], [3, 4]];

  // Körper: gerundetes Quadrat via Ellipse auf dem 16×16-Gitter; Kante = outline.
  function buildBodyCells() {
    const cells = [];
    const cx = 7.5, cy = 8.5, rx = 6.4, ry = 5.9;
    const inside = (x, y) => {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      return dx * dx + dy * dy <= 1;
    };
    for (let y = 0; y < GRID; y++) {
      for (let x = 0; x < GRID; x++) {
        if (!inside(x, y)) continue;
        const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
        cells.push({ x, y, type: edge ? 'outline' : 'fill' });
      }
    }
    return cells;
  }
  const BODY_CELLS = buildBodyCells();

  // Komplette Sprite-Zellenliste für einen Mood (blink=true → Augen zu).
  // Typen: fill | outline | highlight | eye | glint | mouth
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
    if (blink) set(EYE_PIXELS, 'outline', true);
    else {
      set(EYE_PIXELS, 'eye');
      set(GLINT_PIXELS, 'glint', true);
    }
    set(MOUTH_PIXELS[mouthForMood(mood).kind] || MOUTH_PIXELS.flat, 'mouth');
    return Object.values(map);
  }

  /* ---------- Zeichnen ---------- */

  function drawSlimeSprite(ctx, S, color, mood, frame) {
    const scale = Math.max(1, Math.floor(S / GRID));
    const ox = Math.floor((S - GRID * scale) / 2);
    const oy = Math.floor((S - GRID * scale) / 2);
    const f = typeof frame === 'number' ? frame : 0;
    const bob = mood === 'happy' ? Math.round(Math.sin(f / 4) * 1.5) : 0; // ganze Pixel
    const blink = f % 48 >= 45;
    const pal = pixelPalette(color);
    for (const c of slimeCells(mood, blink)) {
      ctx.fillStyle = pal[c.type] || pal.fill;
      ctx.fillRect(ox + c.x * scale, oy + (c.y + bob) * scale, scale, scale);
    }
  }

  // Pixel-Blob-Platzhalter für die anderen Spezies (8×8-Maske)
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
        if (MASK[y][x] === 'X') {
          ctx.fillRect(x * cell, y * cell + bob, cell, cell);
        }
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
    else drawBlob(ctx, S, o.color, o.mood, o.frame);
    return canvas;
  }

  return { drawCompanion, mouthForMood, pixelPalette, slimeCells, GRID };
});
