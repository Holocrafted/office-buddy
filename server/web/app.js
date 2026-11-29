/* app.js — Web-Dashboard: Login ODER Companion-Setup/Anzeige + Extension-Download/Pairing. */
(function () {
  'use strict';

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = null;
    try { j = await r.json(); } catch (e) { /* leer */ }
    return { status: r.status, json: j };
  }

  /* Mini-Renderer: Schleim = farbiges gerundetes Quadrat mit Augen + Lächeln.
   * Fachliches Duplikat zu extension/ui/render.js (das Server-Image enthaelt die
   * Extension nicht) — bei Aenderungen BEIDE pflegen. */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawCompanion(canvas, speciesId, color, mood) {
    const ctx = canvas.getContext('2d');
    const S = Math.min(canvas.width, canvas.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (speciesId !== 'schleim') {
      ctx.fillStyle = color || '#9cc0ee';
      ctx.fillRect(S * 0.2, S * 0.2, S * 0.6, S * 0.6);
      return;
    }
    const u = S / 32;
    ctx.fillStyle = color || '#5fd35f';
    roundRect(ctx, 4 * u, 5 * u, 24 * u, 23 * u, 8 * u);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = u;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(11.5 * u, 10.5 * u, 3.2 * u, 1.8 * u, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1c1f2a';
    for (const ex of [12.5, 19.5]) {
      ctx.beginPath();
      ctx.arc(ex * u, 16.5 * u, 1.7 * u, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = '#1c1f2a';
    ctx.lineWidth = 1.3 * u;
    ctx.lineCap = 'round';
    ctx.beginPath();
    if (mood === 'happy') ctx.arc(16 * u, 19.5 * u, 6 * u, Math.PI * 0.15, Math.PI * 0.85);
    else if (['sad', 'lonely', 'angry', 'stressed', 'anxious'].indexOf(mood) !== -1) ctx.arc(16 * u, 22.5 * u, 5 * u, Math.PI * 1.15, Math.PI * 1.85);
    else { ctx.moveTo(10 * u, 20 * u); ctx.lineTo(22 * u, 20 * u); }
    ctx.stroke();
  }

  const STAT_LABELS = { hydration: 'Hydration', focus: 'Fokus', energy: 'Energie', happiness: 'Glück' };

  let speciesList = [];
  let selectedColor = null;

  function el(id) { return document.getElementById(id); }

  function fillSpeciesSelect(companion) {
    const sel = el('cspecies');
    sel.innerHTML = '';
    for (const s of speciesList) {
      const o = document.createElement('option');
      o.value = s.id;
      o.textContent = s.name + ' (' + s.type + ')';
      sel.appendChild(o);
    }
    sel.value = companion && companion.speciesId ? companion.speciesId : speciesList[0].id;
    el('cname').value = companion && companion.name ? companion.name : '';
    sel.onchange = fillSwatches;
    fillSwatches();
  }

  function currentSpecies() {
    return speciesList.find((s) => s.id === el('cspecies').value) || speciesList[0];
  }

  function fillSwatches() {
    const sp = currentSpecies();
    const box = el('swatches');
    box.innerHTML = '';
    selectedColor = sp.colors[0];
    for (const c of sp.colors) {
      const d = document.createElement('div');
      d.className = 'swatch' + (c === selectedColor ? ' selected' : '');
      d.style.background = c;
      d.addEventListener('click', () => {
        selectedColor = c;
        box.querySelectorAll('.swatch').forEach((x) => x.classList.remove('selected'));
        d.classList.add('selected');
        drawPreview();
      });
      box.appendChild(d);
    }
    drawPreview();
  }

  function drawPreview() {
    drawCompanion(el('buddy'), el('cspecies').value, selectedColor, 'happy');
  }

  function renderCompanion(companion) {
    if (!companion) {
      el('stats').innerHTML = '<i style="color:#9aa3b8;font-size:12px">Noch kein Companion — unten anlegen.</i>';
      el('moodline').textContent = '';
      drawPreview();
      return;
    }
    drawCompanion(el('buddy'), companion.speciesId, companion.color, companion.mood || 'happy');
    const box = el('stats');
    box.innerHTML = '';
    for (const k of Object.keys(STAT_LABELS)) {
      const v = Math.round((companion.stats && companion.stats[k]) || 0);
      const row = document.createElement('div');
      row.className = 'stat';
      row.innerHTML = '<label><span>' + STAT_LABELS[k] + '</span><span>' + v + '</span></label>' +
        '<div class="bar"><div style="width:' + v + '%"></div></div>';
      box.appendChild(row);
    }
    el('moodline').textContent = 'Level ' + (companion.level || 1) + ' · ' + (companion.xp || 0) + ' XP · Stimmung: ' + (companion.mood || '—');
  }

  async function load() {
    const health = await api('/health');
    if (!health.json || String(health.json.authMode || '').indexOf('oidc') === -1) {
      el('sso-row').style.display = 'none';
    }
    const me = await api('/api/me');
    if (me.status !== 200 || !me.json || !me.json.ok) {
      el('login-view').style.display = '';
      el('app-view').style.display = 'none';
      return;
    }
    el('login-view').style.display = 'none';
    el('app-view').style.display = '';
    el('who').textContent = (me.json.user && me.json.user.displayName) || '?';
    el('server-url-hint').textContent = location.origin;
    const sp = await api('/api/species');
    speciesList = (sp.json && sp.json.species) || [];
    fillSpeciesSelect(me.json.companion);
    renderCompanion(me.json.companion);
  }

  async function localAuth(kind) {
    const r = await api('/api/auth/' + kind, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: el('u').value, password: el('p').value }),
    });
    if (r.json && r.json.ok) { location.reload(); return; }
    el('msg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
  }

  el('btn-register').addEventListener('click', () => localAuth('register'));
  el('btn-login').addEventListener('click', () => localAuth('login'));

  el('save').addEventListener('click', async () => {
    const r = await api('/api/companion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: el('cname').value, speciesId: el('cspecies').value, color: selectedColor }),
    });
    if (r.json && r.json.ok) {
      el('savemsg').textContent = '✓ gespeichert — die Extension holt es sich beim Sync ab';
      fillSpeciesSelect(r.json.companion);
      renderCompanion(r.json.companion);
    } else {
      el('savemsg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
    }
  });

  el('btn-pair').addEventListener('click', async () => {
    const r = await api('/api/pairing/register', { method: 'POST' });
    if (r.json && r.json.ok && r.json.token) {
      el('pairmsg').textContent = 'Token erstellt — Tab öffnet sich…';
      window.open('/extension/verbinden?t=' + encodeURIComponent(r.json.token), '_blank');
    } else {
      el('pairmsg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
    }
  });

  load();
})();
