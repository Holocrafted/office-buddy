/*
 * render.js — Canvas-Dev-Platzhalter (bis Künstler-Pixel-Assets geliefert werden).
 * Zeichnet einen einfachen Pixel-Blob in Spezies-Farbe, animiert nach mood.
 */
(function (root) {
  'use strict';

  const SIZE = 32; // Sprite-Sheet-Zielgröße 32×32 px

  // Einfache 8×8-Pixelmaske (Dev-Platzhalter), X = gefüllt.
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

  function drawCompanion(canvas, color, mood, frame) {
    const ctx = canvas.getContext('2d');
    const cell = canvas.width / 8;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const bob = mood === 'happy' ? Math.sin((frame || 0) / 4) * cell * 0.25 : 0;
    ctx.fillStyle = color || '#9cc0ee';
    for (let y = 0; y < MASK.length; y++) {
      for (let x = 0; x < MASK[y].length; x++) {
        if (MASK[y][x] === 'X') {
          ctx.fillRect(x * cell, y * cell + bob, cell, cell);
        }
      }
    }
    return canvas;
  }

  root.OfficeBuddyRender = { drawCompanion, SIZE };
})(typeof self !== 'undefined' ? self : globalThis);
