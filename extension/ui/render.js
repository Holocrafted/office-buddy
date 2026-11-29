/*
 * render.js — 8-Bit-Pixel-Rendering des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Alle Sprites auf 32×32-Gitter mit Palette: fill / outline / shade (Boden) / secondary (Schnauze/Bauch)
 * / blush (Wangen) / highlight / eye+glint / mouth.
 * Spezies "schleim": programmatisch generiert (gerundetes Quadrat + Gesicht).
 * fuchs / katze / eevee: Pixel-Masken (SPRITE_MASKS). Mund biegt sich nach Mood, Blinzeln alle ~12s.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyRender = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const GRID = 32; // Sprite-Gitter 32×32 px (8-Bit-Look)
  const INK = '#1c1f2a'; // Augen/Mund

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

  // Palette fürs Sprite: fill = Spezies-Farbe, outline dunkler, shade (Boden) zwischendrin,
  // secondary heller (Schnauze/Bauch), blush rosa (Wangen), ink = INK
  function pixelPalette(color) {
    const base = color || '#5fd35f';
    return {
      fill: base,
      outline: mix(base, { r: 0, g: 0, b: 0 }, 0.45),
      shade: mix(base, { r: 0, g: 0, b: 0 }, 0.18),
      secondary: mix(base, { r: 255, g: 255, b: 255 }, 0.72),
      blush: mix(base, { r: 255, g: 130, b: 150 }, 0.5),
      highlight: mix(base, { r: 255, g: 255, b: 255 }, 0.45),
      ink: INK,
      glint: '#ffffff',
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

  // Mund als Pixel-Koordinaten auf dem 32×32-Gitter (Bogen via Sinus generiert)
  function mouthPixels(kind) {
    const px = [];
    const x0 = 9, x1 = 22; // Mund-Spanne
    for (let x = x0; x <= x1; x++) {
      const t = (x - x0) / (x1 - x0); // 0..1
      if (kind === 'smile') px.push([x, 23 + Math.round(3.5 * Math.sin(Math.PI * t))]);
      else if (kind === 'frown') px.push([x, 26 - Math.round(3.5 * Math.sin(Math.PI * t))]);
      else px.push([x, 24]);
    }
    return px;
  }

  /* ---------- Schleim (programmatisch) ---------- */

  // Augen: 4×4-Blöcke; Glint oben links je Auge; Wangen (blush)
  const EYE_BOXES = [[9, 14], [19, 14]]; // linke obere Ecke je Auge (4×4)
  const EYE_PIXELS = [];
  for (const [bx, by] of EYE_BOXES) {
    for (let y = by; y < by + 4; y++) for (let x = bx; x < bx + 4; x++) EYE_PIXELS.push([x, y]);
  }
  const GLINT_PIXELS = [[9, 14], [10, 14], [9, 15], [19, 14], [20, 14], [19, 15]];
  const BLUSH_PIXELS = [[7, 20], [8, 20], [23, 20], [24, 20]];

  // Glanz: kleine Ellipse oben links im Körper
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

  // Körper: gerundetes Quadrat via Ellipse auf dem 32×32-Gitter; Kante = outline, unterer Teil = shade.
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

  // Komplette Sprite-Zellenliste für einen Mood (blink=true → Augen zu).
  // Typen: fill | outline | shade | highlight | blush | eye | glint | mouth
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

  /* ---------- Tier-Sprites (Fuchs, Evee, Katze): 32×32-Masken ----------
   * Legende: ' '=leer  '#'=outline  '.'=fill  'd'=shade  's'=secondary  'b'=blush
   *          'H'=highlight  'E'=eye  'G'=glint  'M'=mouth
   */
  const SPRITE_MASKS = {
    fuchs: [
      '                                ',
      '                                ',
      '    ###                    ###  ',
      '   #sss#                  #sss# ',
      '   #sss#                  #sss# ',
      '   #sss#                  #sss# ',
      '   #ss##                  ##ss# ',
      '    ####                  ####  ',
      '   ##......................##   ',
      '  #..........................#  ',
      ' #............................# ',
      ' #............................# ',
      ' #........EEE......EEE........# ',
      ' #........GEE......GEE........# ',
      ' #........EEE......EEE........# ',
      ' #............................# ',
      ' #....bb..........bb.........# ',
      ' #.........ssssssss..........#  ',
      ' #.......ssssssssssss........#  ',
      ' #..ss..sssssMMsssss...ss.....# ',
      ' #..ss..sssssMMsssss...ss.....# ',
      ' #......ssssssssssss.........#  ',
      ' #........ssssssss...........#  ',
      '  #..........................#  ',
      '  ##........................##  ',
      '   ##......########......##   ',
      '    #......#ssssss#......#    ',
      '    #.....#ssssssss#.....#    ',
      '    #.....#........#.....#    ',
      '    #.....#..dddd..#.....#    ',
      '    #......#dddd#......#      ',
      '     ##....#dddd#....##       ',
    ],
    katze: [
      '                                ',
      '                                ',
      '   ###                    ###   ',
      '  #sss#                  #sss#  ',
      '  #sss#                  #sss#  ',
      '  #ss##                  ##ss#  ',
      '   ####                  ####   ',
      '   ##....................##    ',
      '  #..........................#  ',
      ' #............................# ',
      ' #............................# ',
      ' #........EEE......EEE........# ',
      ' #........GEE......GEE........# ',
      ' #........EEE......EEE........# ',
      '## #........................# ##',
      '## #........................# ##',
      ' #..........sssss............# ',
      ' #....bb....sMMs....bb.......# ',
      ' #...........MM..............# ',
      ' #............M...............# ',
      ' #............................# ',
      '  #..........................#  ',
      '  ##........................##  ',
      '   ##......########......##   ',
      '    #.....#........#.....#    ',
      '    #.....#........#.....#    ',
      '    #.....#........#.....#    ',
      '    #.....#..dddd..#.....#    ',
      '     ##....#dddd#....##       ',
      '                                ',
      '                                ',
    ],
    eevee: [
      '                                ',
      '                                ',
      '       ##                ##     ',
      '      #ss#              #ss#    ',
      '      #ss#              #ss#    ',
      '      #ss##            ##ss#    ',
      '     ##ssss##########ssss##    ',
      '   ##ssssssssssssssssssssss##   ',
      '  #sssssssssssssssssssssssss#  ',
      ' #sssssssss##########ssssssss# ',
      ' #sssssss#............#sssssss# ',
      ' #sssss#..HH..........#sssss#  ',
      ' #ssss#..................#ssss# ',
      ' #sss....EEE......EEE....sss#   ',
      ' #sss...GEEE....GEEE.....sss#   ',
      ' #sss....EEE.......EEE...sss#   ',
      ' #sss.....EE......EE.....sss#   ',
      ' #ssss........MM.........ssss#  ',
      ' #ssss........MM.........ssss#  ',
      ' #ssss#..................#sss# ',
      ' #ssssss#............#ssssss#   ',
      ' #ssssssss##########ssssssss#  ',
      '  #sssssssssssssssssssssssss#  ',
      '   ##ssssssssssssssssssssss##   ',
      '     ##ssssssssssssssssssss##     ',
      '       ##ssssssssssssssss##       ',
      '         ##ssssddddss##         ',
      '           ##ssddss##           ',
      '             ####               ',
      '                                ',
      '                                ',
    ],
  };

  const MASK_LEGEND = { '#': 'outline', '.': 'fill', 'd': 'shade', 's': 'secondary', 'b': 'blush', 'H': 'highlight', 'E': 'eye', 'G': 'glint', 'M': 'mouth', ' ': null };

  // Maske -> Zellenliste (Reihen werden auf GRID normalisiert)
  function maskCells(speciesId) {
    const mask = SPRITE_MASKS[speciesId];
    if (!mask) return null;
    const cells = [];
    for (let y = 0; y < GRID; y++) {
      const row = (mask[y] || '') + ' '.repeat(GRID);
      for (let x = 0; x < GRID; x++) {
        const type = MASK_LEGEND[row[x]];
        if (type) cells.push({ x, y, type });
      }
    }
    return cells;
  }

  // Tier-Sprite-Zellen nach Mood: Mund-Pixel werden gebogen (smile ∪ / frown ∩ / flat), Blinzeln schließt Augen.
  function spriteCells(speciesId, mood, blink) {
    const cells = maskCells(speciesId);
    if (!cells) return null;
    const mouth = cells.filter((c) => c.type === 'mouth');
    const kind = mouthForMood(mood).kind;
    if (mouth.length > 0 && kind !== 'flat') {
      const xs = mouth.map((c) => c.x);
      const minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
      const span = Math.max(1, maxX - minX);
      for (const c of mouth) {
        // Zellen zentriert mappen, damit auch schmale Münder (2 px) biegen
        const t = (c.x - minX + 0.5) / (span + 1);
        const bend = Math.round(1.4 * Math.sin(Math.PI * t));
        c.y = kind === 'smile' ? c.y + bend : c.y - bend;
      }
    }
    if (blink) for (const c of cells) if (c.type === 'eye') c.type = 'outline';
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
    const bob = mood === 'happy' ? Math.round(Math.sin(f / 4) * 2) : 0; // ganze Pixel
    const blink = f % 48 >= 45;
    drawCells(ctx, S, slimeCells(mood, blink), color, bob);
  }

  function drawMaskSprite(ctx, S, speciesId, color, mood, frame) {
    const f = typeof frame === 'number' ? frame : 0;
    const bob = mood === 'happy' ? Math.round(Math.sin(f / 4) * 2) : 0;
    const blink = f % 48 >= 45;
    drawCells(ctx, S, spriteCells(speciesId, mood, blink), color, bob);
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
    else if (SPRITE_MASKS[o.speciesId]) drawMaskSprite(ctx, S, o.speciesId, o.color, o.mood, o.frame);
    else drawBlob(ctx, S, o.color, o.mood, o.frame);
    return canvas;
  }

  return { drawCompanion, mouthForMood, pixelPalette, slimeCells, spriteCells, SPRITE_MASKS, GRID };
});
