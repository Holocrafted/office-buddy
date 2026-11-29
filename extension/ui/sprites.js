/* sprites.js — Dev-Seite: rendert alle Spezies × Farben × Moods als Pixel-Sprites. */
(function () {
  'use strict';

  /* global OfficeBuddySpecies, OfficeBuddyRender */

  const MOODS = ['happy', 'thirsty', 'sad'];
  const CELL = 64;
  const grid = document.getElementById('grid');

  function addCell(row, sp, color, mood, anim, frame, label) {
    const cell = document.createElement('div');
    cell.className = 'sprite-cell';
    const canvas = document.createElement('canvas');
    canvas.width = CELL;
    canvas.height = CELL;
    OfficeBuddyRender.drawCompanion(canvas, { speciesId: sp.id, color, mood, anim, frame });
    const lab = document.createElement('div');
    lab.className = 'sprite-label';
    lab.textContent = label;
    cell.appendChild(canvas);
    cell.appendChild(lab);
    row.appendChild(cell);
  }

  for (const sp of OfficeBuddySpecies.listSpecies()) {
    const h = document.createElement('h2');
    h.textContent = sp.name + ' (' + sp.type + ')';
    grid.appendChild(h);
    const row = document.createElement('div');
    row.className = 'sprite-row';
    for (const color of sp.colors) {
      for (const mood of MOODS) addCell(row, sp, color, mood, 'idle', 0, mood);
    }
    grid.appendChild(row);
    // Walk-Animation: 4 Frames in der ersten Farbe
    const wrow = document.createElement('div');
    wrow.className = 'sprite-row';
    for (let f = 0; f < 4; f++) addCell(wrow, sp, sp.colors[0], 'happy', 'walk', f * 2, 'walk ' + f);
    grid.appendChild(wrow);
  }
})();
