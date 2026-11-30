/* sprites.js — Dev-Seite: alle Spezies × Farben × Moods × Animationszustände als Pixel-Sprites. */
(function () {
  'use strict';

  /* global OfficeBuddySpecies, OfficeBuddyRender */

  const MOODS = ['happy', 'hungry', 'sad'];
  const ANIM_STATES = ['idle', 'happy', 'sleep', 'sit', 'eat', 'pet'];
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

  function row() {
    const r = document.createElement('div');
    r.className = 'sprite-row';
    grid.appendChild(r);
    return r;
  }

  for (const sp of OfficeBuddySpecies.listSpecies()) {
    const h = document.createElement('h2');
    h.textContent = sp.name + ' (' + sp.type + ')';
    grid.appendChild(h);
    const r = row();
    for (const color of sp.colors) {
      for (const mood of MOODS) addCell(r, sp, color, mood, 'idle', 0, mood);
    }
    // Animationszustände in der ersten Farbe
    const a = row();
    for (const anim of ANIM_STATES) addCell(a, sp, sp.colors[0], 'happy', anim, 0, anim);
    // Walk-Animation: 4 Frames
    const w = row();
    for (let f = 0; f < 4; f++) addCell(w, sp, sp.colors[0], 'happy', 'walk', f * 2, 'walk ' + f);
  }
})();
