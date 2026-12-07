/* app.js — Web-Dashboard v2 (Retro-UI): Login + Companion-Verwaltung (Sprite-Karten,
 * Farben, Name) + Geräte-Liste/Pairing + Extension-Downloads + PWA-Registrierung. */
(function () {
  'use strict';

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = null;
    try { j = await r.json(); } catch (e) { /* leer */ }
    return { status: r.status, json: j };
  }

  /* Pixel-Renderer: kommt aus /vendor/render.js (Kopie von extension/ui/render.js,
   * gebaut von scripts/pack-extensions.sh) — Fallback: einfaches farbiges Quadrat. */
  function drawCompanion(canvas, speciesId, color, mood, frame, anim) {
    if (window.OfficeBuddyRender) {
      window.OfficeBuddyRender.drawCompanion(canvas, { speciesId, color, mood, frame: frame || 0, anim: anim || 'idle' });
      return;
    }
    const ctx = canvas.getContext('2d');
    const S = Math.min(canvas.width, canvas.height);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = color || '#9cc0ee';
    ctx.fillRect(S * 0.2, S * 0.2, S * 0.6, S * 0.6);
  }

  // Stats v2: Companion (🥕 Hunger, ❤️ Glück) getrennt von User (💧 Trinken, 🌙 Fokus)
  const COMPANION_STATS = { hunger: ['🥕', 'Hunger'], happiness: ['❤️', 'Glück'] };
  const USER_STATS = { hydration: ['💧', 'Trinken'], focus: ['🌙', 'Fokus'] };
  const LEVEL_TITLES = ['Frischling', 'Entdecker', 'Kuschelprofi', 'Pausen-Coach', 'Glückspilz', 'Office-Star', 'Teamplayer', 'Legende', 'Unsterblich'];

  let speciesList = [];
  let selectedSpecies = null;
  let selectedColor = null;
  let currentCompanion = null;
  let animFrame = 0;

  function el(id) { return document.getElementById(id); }

  /* ---------- Companion-Verwaltung: Spezies-Karten + Swatches ---------- */

  function buildSpeciesCards() {
    const box = el('species-cards');
    box.innerHTML = '';
    for (const s of speciesList) {
      const card = document.createElement('div');
      card.className = 'species-card' + (s.id === selectedSpecies ? ' selected' : '');
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const cv = document.createElement('canvas');
      cv.width = 64; cv.height = 64;
      drawCompanion(cv, s.id, s.colors[0], 'happy', 0);
      const lab = document.createElement('span');
      lab.className = 'sp-name';
      lab.textContent = s.name;
      card.appendChild(cv);
      card.appendChild(lab);
      const pick = () => {
        selectedSpecies = s.id;
        box.querySelectorAll('.species-card').forEach((c) => c.classList.remove('selected'));
        card.classList.add('selected');
        fillSwatches();
        drawPreview();
      };
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      box.appendChild(card);
    }
  }

  function currentSpecies() {
    return speciesList.find((s) => s.id === selectedSpecies) || speciesList[0];
  }

  function fillSwatches() {
    const sp = currentSpecies();
    const box = el('swatches');
    box.innerHTML = '';
    selectedColor = (currentCompanion && currentCompanion.speciesId === sp.id && sp.colors.includes(currentCompanion.color))
      ? currentCompanion.color
      : sp.colors[0];
    for (const c of sp.colors) {
      const d = document.createElement('div');
      d.className = 'swatch' + (c === selectedColor ? ' selected' : '');
      d.style.background = c;
      d.setAttribute('role', 'button');
      d.tabIndex = 0;
      const pick = () => {
        selectedColor = c;
        box.querySelectorAll('.swatch').forEach((x) => x.classList.remove('selected'));
        d.classList.add('selected');
        drawPreview();
      };
      d.addEventListener('click', pick);
      d.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      box.appendChild(d);
    }
    drawPreview();
  }

  function drawPreview() {
    if (currentCompanion) drawCompanion(el('buddy'), selectedSpecies, selectedColor, 'happy', 0, 'idle');
  }

  function fillManagement(companion) {
    selectedSpecies = companion && companion.speciesId ? companion.speciesId : (speciesList[0] && speciesList[0].id);
    el('cname').value = companion && companion.name ? companion.name : '';
    buildSpeciesCards();
    fillSwatches();
  }

  /* ---------- Anzeige ---------- */

  function fillIcon(icon, value, label) {
    const v = Math.max(0, Math.min(100, Math.round(value)));
    return '<span class="ficon" title="' + label + ': ' + v + '/100">' +
      '<span class="ficon-base">' + icon + '</span>' +
      '<span class="ficon-fill" style="clip-path:inset(' + (100 - v) + '% 0 0 0)">' + icon + '</span>' +
      '<span class="ficon-val">' + v + '</span></span>';
  }

  function statIcons(stats, defs) {
    let html = '<div class="stat-icons">';
    for (const k of Object.keys(defs)) {
      const v = Math.round((stats && stats[k]) || 0);
      html += '<span class="stat-cell">' + fillIcon(defs[k][0], v, defs[k][1]) +
        '<span class="stat-label">' + defs[k][1] + '</span></span>';
    }
    return html + '</div>';
  }

  function renderCompanion(companion) {
    currentCompanion = companion;
    if (!companion) {
      el('stats').innerHTML = '<p class="muted">Noch kein Companion — unten anlegen.</p>';
      el('moodline').textContent = '';
      return;
    }
    drawCompanion(el('buddy'), companion.speciesId, companion.color, companion.mood || 'happy', 0, 'idle');
    const level = companion.level || 1;
    const title = LEVEL_TITLES[Math.max(0, Math.min(LEVEL_TITLES.length - 1, level - 1))] || LEVEL_TITLES[0];
    el('moodline').textContent = 'Level ' + level + ' · ' + title + ' · ' + (companion.xp || 0) + ' XP · Stimmung: ' + (companion.mood || '—');
    el('stats').innerHTML =
      '<h2 style="margin:10px 0 2px">Companion</h2>' + statIcons(companion.stats, COMPANION_STATS) +
      '<h2 style="margin:10px 0 2px">Du</h2>' + statIcons(companion.userStats, USER_STATS);
  }

  // dezente Animation des Buddy (happy-Bob), solange die Seite offen ist
  setInterval(() => {
    if (currentCompanion && window.OfficeBuddyRender) {
      window.OfficeBuddyRender.drawCompanion(el('buddy'), {
        speciesId: currentCompanion.speciesId,
        color: currentCompanion.color,
        mood: currentCompanion.mood || 'happy',
        frame: animFrame++,
        anim: (currentCompanion.mood || '') === 'happy' ? 'happy' : 'idle',
      });
    }
  }, 250);

  /* ---------- Geräte-Liste ---------- */

  function fmtTs(ts) {
    try { return new Date(Number(ts)).toLocaleString(); } catch (e) { return String(ts); }
  }

  async function loadDevices() {
    const box = el('devices');
    const r = await api('/api/devices');
    if (!r.json || !r.json.ok) { box.innerHTML = '<p class="muted">—</p>'; return; }
    const list = r.json.devices || [];
    if (list.length === 0) { box.innerHTML = '<p class="muted">Noch keine Geräte verbunden.</p>'; return; }
    box.innerHTML = '';
    for (const d of list) {
      const row = document.createElement('div');
      row.className = 'device-row';
      const meta = document.createElement('div');
      meta.innerHTML = '<span class="badge ' + (d.revoked ? 'off' : 'ok') + '">' + (d.revoked ? 'widerrufen' : 'aktiv') + '</span> ' +
        '<span class="dev-meta">…' + String(d.jti).slice(-8) + ' · seit ' + fmtTs(d.issued_at) + ' · bis ' + fmtTs(d.expires_at) + '</span>';
      row.appendChild(meta);
      if (!d.revoked) {
        const btn = document.createElement('button');
        btn.className = 'danger';
        btn.textContent = 'Widerrufen';
        btn.addEventListener('click', async () => {
          await api('/api/devices/revoke', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jti: d.jti }),
          });
          loadDevices();
        });
        row.appendChild(btn);
      }
      box.appendChild(row);
    }
  }

  /* ---------- Load / Auth ---------- */

  // Auth-Meta entscheidet, welche Login-Wege angezeigt werden:
  // SSO-Button bei oidcEnabled, lokales Formular bei localEnabled (AUTH_MODE=both zeigt beides).
  async function loadAuthMeta() {
    const meta = await api('/api/auth/meta');
    if (meta.json && meta.json.ok) {
      el('sso-row').style.display = meta.json.oidcEnabled ? '' : 'none';
      el('local-block').style.display = meta.json.localEnabled ? '' : 'none';
      if (meta.json.localEnabled && meta.json.registrationOpen === false) {
        el('invite').style.display = '';
        el('invite-hint').style.display = '';
      }
      return;
    }
    // Fallback (z. B. sehr alter Server ohne /api/auth/meta): nur bei explizitem
    // AUTH_MODE=local ausblenden — bei 'both'/'oidc'/unbekannt SSO-Button stehen lassen.
    const health = await api('/health');
    const mode = health.json && health.json.authMode;
    el('sso-row').style.display = mode === 'local' ? 'none' : '';
    if (health.json && typeof health.json.localEnabled === 'boolean') {
      el('local-block').style.display = health.json.localEnabled ? '' : 'none';
    }
  }

  async function load() {
    const me = await api('/api/me');
    if (me.status !== 200 || !me.json || !me.json.ok) {
      el('login-view').style.display = '';
      el('app-view').style.display = 'none';
      return;
    }
    el('login-view').style.display = 'none';
    el('app-view').style.display = '';
    const who = (me.json.user && me.json.user.displayName) || '?';
    el('top-user').style.display = '';
    el('top-user').innerHTML = '';
    const b = document.createElement('b');
    b.textContent = who;
    el('top-user').appendChild(b);
    el('top-user').appendChild(document.createTextNode(' · '));
    const soc = document.createElement('a');
    soc.href = '/social';
    soc.textContent = '👥 Sozial';
    el('top-user').appendChild(soc);
    el('top-user').appendChild(document.createTextNode(' · '));
    if (me.json.user && me.json.user.isAdmin) {
      const adm = document.createElement('a');
      adm.href = '/admin';
      adm.textContent = '🛠 Admin';
      el('top-user').appendChild(adm);
      el('top-user').appendChild(document.createTextNode(' · '));
    }
    const lo = document.createElement('a');
    lo.href = '/auth/logout';
    lo.textContent = 'Logout';
    el('top-user').appendChild(lo);
    el('server-url-hint').textContent = location.origin;
    const sp = await api('/api/species');
    speciesList = (sp.json && sp.json.species) || [];
    fillManagement(me.json.companion);
    renderCompanion(me.json.companion);
    loadDevices();
  }

  async function localAuth(kind) {
    const body = { username: el('u').value, password: el('p').value };
    if (kind === 'register' && el('invite').style.display !== 'none') body.invite = el('invite').value;
    const r = await api('/api/auth/' + kind, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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
      body: JSON.stringify({ name: el('cname').value, speciesId: selectedSpecies, color: selectedColor }),
    });
    if (r.json && r.json.ok) {
      el('savemsg').textContent = '✓ gespeichert — die Extension holt es sich beim Sync ab';
      fillManagement(r.json.companion);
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
      setTimeout(loadDevices, 4000);
    } else {
      el('pairmsg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
    }
  });

  // PWA: Service Worker registrieren (Offline-Shell des Dashboards)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  loadAuthMeta(); // SSO-Button / lokales Formular / Einladungsfeld je nach AUTH_MODE + registration_open
  load();
})();
