/* onboarding.js — Character-Select: Name + Spezies als Sprite-Karten + Farbe + Live-Vorschau. */
(function () {
  'use strict';

  /* global OfficeBuddySpecies, OfficeBuddyApi, OfficeBuddyRender, chrome */

  let selectedSpecies = null;
  let selectedColor = null;

  function drawPreview() {
    OfficeBuddyRender.drawCompanion(document.getElementById('preview'), {
      speciesId: selectedSpecies,
      color: selectedColor,
      mood: 'happy',
      frame: 0,
      anim: 'idle',
    });
  }

  function fillSpeciesCards() {
    const box = document.getElementById('species-cards');
    box.innerHTML = '';
    const list = OfficeBuddySpecies.listSpecies();
    selectedSpecies = list[0].id;
    for (const sp of list) {
      const card = document.createElement('div');
      card.className = 'species-card' + (sp.id === selectedSpecies ? ' selected' : '');
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 64;
      OfficeBuddyRender.drawCompanion(cv, { speciesId: sp.id, color: sp.colors[0], mood: 'happy', frame: 0 });
      const lab = document.createElement('span');
      lab.className = 'sp-name';
      lab.textContent = sp.name;
      card.appendChild(cv);
      card.appendChild(lab);
      const pick = () => {
        selectedSpecies = sp.id;
        box.querySelectorAll('.species-card').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        fillSwatches();
        drawPreview();
      };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      box.appendChild(card);
    }
    fillSwatches();
    drawPreview();
  }

  function fillSwatches() {
    const sp = OfficeBuddySpecies.getSpecies(selectedSpecies);
    const box = document.getElementById('swatches');
    box.innerHTML = '';
    selectedColor = sp.colors[0];
    for (const color of sp.colors) {
      const el = document.createElement('div');
      el.className = 'swatch' + (color === selectedColor ? ' selected' : '');
      el.style.background = color;
      el.setAttribute('role', 'button');
      el.tabIndex = 0;
      const pick = () => {
        selectedColor = color;
        box.querySelectorAll('.swatch').forEach((s) => s.classList.remove('selected'));
        el.classList.add('selected');
        drawPreview();
      };
      el.addEventListener('click', pick);
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      box.appendChild(el);
    }
  }

  document.getElementById('create').addEventListener('click', async () => {
    const msg = document.getElementById('msg');
    const name = document.getElementById('name').value.trim() || 'Buddy';
    try {
      const res = await OfficeBuddyApi.create(name, selectedSpecies, selectedColor);
      if (!res || !res.ok) throw new Error((res && res.error) || 'create fehlgeschlagen');
      chrome.tabs.create({ url: chrome.runtime.getURL('ui/popup.html') });
      window.close();
    } catch (e) {
      if (msg) msg.textContent = 'Fehler: ' + (e && e.message ? e.message : e);
    }
  });

  fillSpeciesCards();
})();
