/* sprites.js — Dev-Seite: rendert alle Spezies × Farben × Moods als Pixel-Sprites. */
(function () {
  'use strict';

  /* global OfficeBuddySpecies, OfficeBuddyRender */

  const MOODS = ['happy', 'thirsty', 'sad'];
  const CELL = 64;
  const grid = document.getElementById('grid');

  for (const sp of OfficeBuddySpecies.listSpecies()) {
    const h = document.createElement('h2');
    h.textContent = sp.name + ' (' + sp.type + ')';
    grid.appendChild(h);
    const row = document.createElement('div');
    row.className = 'sprite-row';
    for (const color of sp.colors) {
      for (const mood of MOODS) {
        const cell = document.createElement('div');
        cell.className = 'sprite-cell';
        const canvas = document.createElement('canvas');
        canvas.width = CELL;
        canvas.height = CELL;
        OfficeBuddyRender.drawCompanion(canvas, { speciesId: sp.id, color, mood, frame: 0 });
        const label = document.createElement('div');
        label.className = 'sprite-label';
        label.textContent = mood;
        cell.appendChild(canvas);
        cell.appendChild(label);
        row.appendChild(cell);
      }
    }
    grid.appendChild(row);
  }
})();
