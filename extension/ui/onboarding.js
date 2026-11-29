/* onboarding.js — Name + Spezies + Farbe. */
(function () {
  'use strict';

  /* global OfficeBuddySpecies, OfficeBuddyApi, OfficeBuddyRender, chrome */

  let selectedColor = null;

  function drawPreview() {
    OfficeBuddyRender.drawCompanion(document.getElementById('preview'), {
      speciesId: document.getElementById('species').value,
      color: selectedColor,
      mood: 'happy',
      frame: 0,
    });
  }

  function fillSpecies() {
    const sel = document.getElementById('species');
    for (const sp of OfficeBuddySpecies.listSpecies()) {
      const opt = document.createElement('option');
      opt.value = sp.id;
      opt.textContent = sp.name + ' (' + sp.type + ')';
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => { fillSwatches(); drawPreview(); });
    fillSwatches();
    drawPreview();
  }

  function fillSwatches() {
    const sp = OfficeBuddySpecies.getSpecies(document.getElementById('species').value);
    const box = document.getElementById('swatches');
    box.innerHTML = '';
    selectedColor = sp.colors[0];
    for (const color of sp.colors) {
      const el = document.createElement('div');
      el.className = 'swatch' + (color === selectedColor ? ' selected' : '');
      el.style.background = color;
      el.addEventListener('click', () => {
        selectedColor = color;
        box.querySelectorAll('.swatch').forEach((s) => s.classList.remove('selected'));
        el.classList.add('selected');
        drawPreview();
      });
      box.appendChild(el);
    }
  }

  document.getElementById('create').addEventListener('click', async () => {
    const msg = document.getElementById('msg');
    const name = document.getElementById('name').value.trim() || 'Buddy';
    const speciesId = document.getElementById('species').value;
    try {
      const res = await OfficeBuddyApi.create(name, speciesId, selectedColor);
      if (!res || !res.ok) throw new Error((res && res.error) || 'create fehlgeschlagen');
      chrome.tabs.create({ url: chrome.runtime.getURL('ui/popup.html') });
      window.close();
    } catch (e) {
      if (msg) msg.textContent = 'Fehler: ' + (e && e.message ? e.message : e);
    }
  });

  fillSpecies();
})();
