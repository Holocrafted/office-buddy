/*
 * render.js — Canvas-Rendering des Companions (UMD: Classic Script in der Extension UND Node für Tests).
 * Spezies "schleim" (Alpha): farbiges gerundetes Quadrat mit Augen + Lächeln.
 * Andere Spezies: Pixel-Blob-Platzhalter (bis Künstler-Pixel-Assets geliefert werden).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyRender = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const SIZE = 32; // logische Sprite-Gittergröße (32×32 px), Canvas skaliert selbst

  // Einfache 8×8-Pixelmaske (Dev-Platzhalter für Nicht-Schleim-Spezies), X = gefüllt.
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

  const INK = '#1c1f2a'; // Augen/Mund

  // Reine Mood→Mund-Mapping (ohne Canvas, daher in Node testbar).
  // happy → smile (Bogen ∪), negative Stimmungen → frown (∩), sonst flat.
  function mouthForMood(mood) {
    if (mood === 'happy') return { kind: 'smile', width: 0.5, depth: 0.35 };
    if (['sad', 'lonely', 'angry', 'stressed', 'anxious'].indexOf(mood) !== -1) {
      return { kind: 'frown', width: 0.42, depth: 0.3 };
    }
    return { kind: 'flat', width: 0.3, depth: 0 };
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // Schleim: gerundetes Quadrat in Spezies-Farbe, Glanzfleck, zwei Augen, Mund nach Mood.
  // frame treibt Wackel/Bob-Animation (happy hüpft leicht).
  function drawSlime(ctx, S, color, mood, frame) {
    const u = S / SIZE;
    const f = typeof frame === 'number' ? frame : 0;
    const bob = mood === 'happy' ? Math.sin(f / 4) * u * 0.8 : 0;
    const wob = Math.sin(f / 3) * 0.03;
    const x = 4 * u, y = 5 * u + bob, w = 24 * u, h = 23 * u, r = 8 * u;

    ctx.save();
    ctx.translate(S / 2, y + h); // am unteren Rand squashen/stretchen
    ctx.scale(1 + wob, 1 - wob);
    ctx.translate(-S / 2, -(y + h));

    ctx.fillStyle = color || '#5fd35f';
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1 * u;
    ctx.stroke();

    // Glanzfleck oben links
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(11.5 * u, 10.5 * u, 3.2 * u, 1.8 * u, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Augen
    ctx.fillStyle = INK;
    for (const ex of [12.5, 19.5]) {
      ctx.beginPath();
      ctx.arc(ex * u, 16.5 * u + bob, 1.7 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(ex * u - 0.5 * u, 16 * u + bob, 0.55 * u, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = INK;
    }

    // Mund nach Mood (∪ smile / ∩ frown / — flat)
    const m = mouthForMood(mood);
    const cx = 16 * u, cy = 19.5 * u + bob, mr = (m.width * 12) * u;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (m.kind === 'smile') {
      ctx.arc(cx, cy, mr, Math.PI * 0.15, Math.PI * 0.85);
    } else if (m.kind === 'frown') {
      ctx.arc(cx, cy + m.depth * 10 * u, mr, Math.PI * 1.15, Math.PI * 1.85);
    } else {
      ctx.moveTo(cx - mr, cy);
      ctx.lineTo(cx + mr, cy);
    }
    ctx.stroke();

    ctx.restore();
  }

  function drawBlob(ctx, S, color, mood, frame) {
    const cell = S / 8;
    const bob = mood === 'happy' ? Math.sin((frame || 0) / 4) * cell * 0.25 : 0;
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
    const S = Math.min(canvas.width, canvas.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (o.speciesId === 'schleim') {
      drawSlime(ctx, S, o.color, o.mood, o.frame);
    } else {
      drawBlob(ctx, S, o.color, o.mood, o.frame);
    }
    return canvas;
  }

  return { drawCompanion, mouthForMood, SIZE };
});
