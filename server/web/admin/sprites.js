/* admin/sprites.js — Debug-Seite im Admin-Panel: alle Spezies × Farben × Moods × Anim-Zustände.
 * Spezies kommen aus /vendor/species.js (UMD), Fallback: GET /api/species. */
(function () {
  'use strict';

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
    window.OfficeBuddyRender.drawCompanion(canvas, { speciesId: sp.id, color, mood, anim, frame });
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
    r.style.display = 'flex';
    r.style.flexWrap = 'wrap';
    r.style.gap = '8px';
    r.style.marginBottom = '14px';
    grid.appendChild(r);
    return r;
  }

  async function speciesList() {
    if (window.OfficeBuddySpecies) return window.OfficeBuddySpecies.listSpecies();
    const r = await fetch('/api/species');
    const j = await r.json();
    return (j && j.species) || [];
  }

  (async () => {
    if (!window.OfficeBuddyRender) {
      document.getElementById('fallback').style.display = '';
      return;
    }
    const list = await speciesList();
    for (const sp of list) {
      const h = document.createElement('h2');
      h.textContent = sp.name + ' (' + sp.type + ')';
      grid.appendChild(h);
      const r = row();
      for (const color of sp.colors) {
        for (const mood of MOODS) addCell(r, sp, color, mood, 'idle', 0, mood);
      }
      const a = row();
      for (const anim of ANIM_STATES) addCell(a, sp, sp.colors[0], 'happy', anim, 0, anim);
      const w = row();
      for (let f = 0; f < 4; f++) addCell(w, sp, sp.colors[0], 'happy', 'walk', f * 2, 'walk ' + f);
    }
  })();
})();
