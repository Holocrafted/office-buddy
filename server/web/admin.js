/* admin.js — Admin-Panel: Übersicht, Registrierung (open/invite-only), Einladungen,
 * Benutzer-Verwaltung, Sprite-Debug (iframe). Alle APIs unter /api/admin/* verlangen is_admin. */
(function () {
  'use strict';

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = null;
    try { j = await r.json(); } catch (e) { /* leer */ }
    return { status: r.status, json: j };
  }
  function el(id) { return document.getElementById(id); }
  function fmtTs(ts) { try { return ts ? new Date(Number(ts)).toLocaleString() : '—'; } catch (e) { return String(ts); } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------- Übersicht ---------- */

  async function loadOverview() {
    const r = await api('/api/admin/overview');
    if (r.status === 403 || r.status === 401) return false;
    const o = r.json;
    el('overview').innerHTML =
      '<div class="stat-icons">' +
      statCell('👥', o.users, 'Benutzer') +
      statCell('💻', o.devicesActive, 'Geräte aktiv') +
      statCell('🐾', o.companions, 'Companions') +
      statCell('🎟', o.invitations.active + '/' + o.invitations.total, 'Einladungen aktiv') +
      '</div>' +
      '<p class="muted" style="margin:6px 0 0">Auth-Modus: <code>' + esc(o.authMode) + '</code> · Registrierung: <b>' +
      (o.registrationOpen ? 'offen' : 'invite only') + '</b>' +
      (o.adminUsernamesEnv ? ' · Admins via ENV <code>ADMIN_USERNAMES</code>' : ' · Admins via Admin-API') + '</p>';
    return true;
  }

  function statCell(icon, val, label) {
    return '<span class="stat-cell"><span class="ficon">' + icon + '</span>' +
      '<span class="stat-label">' + esc(val) + ' ' + esc(label) + '</span></span>';
  }

  /* ---------- Einstellungen ---------- */

  async function loadSettings() {
    const r = await api('/api/admin/settings');
    if (r.json && r.json.ok) el('reg-open').checked = !!r.json.registrationOpen;
  }

  el('save-settings').addEventListener('click', async () => {
    const r = await api('/api/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registrationOpen: el('reg-open').checked }),
    });
    el('settings-msg').textContent = r.json && r.json.ok
      ? '✓ gespeichert — Registrierung ist jetzt ' + (r.json.registrationOpen ? 'offen' : 'invite only')
      : 'Fehler: ' + ((r.json && r.json.error) || r.status);
    loadOverview();
  });

  /* ---------- Einladungen ---------- */

  el('inv-create').addEventListener('click', async () => {
    const ttl = el('inv-ttl').value === '' ? null : Number(el('inv-ttl').value);
    const r = await api('/api/admin/invitations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttlHours: ttl, maxUses: Number(el('inv-uses').value) || 1 }),
    });
    if (r.json && r.json.ok) {
      el('inv-created').style.display = '';
      el('inv-code').textContent = r.json.code;
      el('inv-msg').textContent = '✓ Einladung erstellt (Code wird nur hier angezeigt — Hash in der DB)';
      loadInvitations();
      loadOverview();
    } else {
      el('inv-msg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
    }
  });

  el('inv-copy').addEventListener('click', async () => {
    const code = el('inv-code').textContent;
    try { await navigator.clipboard.writeText(code); el('inv-msg').textContent = '✓ kopiert'; }
    catch (e) { el('inv-msg').textContent = 'Code: ' + code; }
  });

  async function loadInvitations() {
    const r = await api('/api/admin/invitations');
    const box = el('inv-list');
    if (!r.json || !r.json.ok) { box.innerHTML = '<p class="muted">—</p>'; return; }
    const list = r.json.invitations || [];
    if (list.length === 0) { box.innerHTML = '<p class="muted">Noch keine Einladungen.</p>'; return; }
    box.innerHTML = '';
    for (const inv of list) {
      const row = document.createElement('div');
      row.className = 'device-row';
      const meta = document.createElement('div');
      meta.innerHTML =
        '<span class="badge ' + (inv.revoked ? 'off' : inv.usable ? 'ok' : 'off') + '">' + (inv.revoked ? 'widerrufen' : inv.usable ? 'aktiv' : 'abgelaufen/leer') + '</span> ' +
        '<span class="dev-meta">#' + inv.id + ' · ' + inv.usedCount + '/' + inv.maxUses + ' genutzt · bis ' + fmtTs(inv.expiresAt) +
        (inv.createdBy ? ' · von ' + esc(inv.createdBy) : '') + '</span>';
      row.appendChild(meta);
      if (!inv.revoked) {
        const btn = document.createElement('button');
        btn.className = 'danger';
        btn.textContent = 'Widerrufen';
        btn.addEventListener('click', async () => {
          await api('/api/admin/invitations/' + inv.id + '/revoke', { method: 'POST' });
          loadInvitations();
          loadOverview();
        });
        row.appendChild(btn);
      }
      box.appendChild(row);
    }
  }

  /* ---------- Benutzer ---------- */

  async function loadUsers() {
    const r = await api('/api/admin/users');
    const box = el('user-list');
    if (!r.json || !r.json.ok) { box.innerHTML = '<p class="muted">—</p>'; return; }
    const me = await api('/api/me');
    const myId = me.json && me.json.user ? me.json.user.id : -1;
    const list = r.json.users || [];
    box.innerHTML = '';
    for (const u of list) {
      const row = document.createElement('div');
      row.className = 'device-row';
      const meta = document.createElement('div');
      meta.innerHTML =
        (u.isAdmin ? '<span class="badge ok">admin</span> ' : '') +
        '<b>' + esc(u.username || u.displayName || ('#' + u.id)) + '</b> ' +
        '<span class="dev-meta">seit ' + fmtTs(u.createdAt) + ' · ' + u.devices + ' Geräte' +
        (u.companionName ? ' · Companion „' + esc(u.companionName) + '“' : '') + '</span>';
      row.appendChild(meta);
      const actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '6px';
      if (u.id !== myId) {
        const adm = document.createElement('button');
        adm.className = 'secondary';
        adm.textContent = u.isAdmin ? 'Admin entziehen' : 'Zum Admin machen';
        adm.addEventListener('click', async () => {
          await api('/api/admin/users/' + u.id + '/toggle-admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ isAdmin: !u.isAdmin }),
          });
          loadUsers();
        });
        actions.appendChild(adm);
        const del = document.createElement('button');
        del.className = 'danger';
        del.textContent = 'Löschen';
        del.addEventListener('click', async () => {
          if (!confirm('Account „' + (u.username || u.displayName) + '“ wirklich löschen? Alle serverseitigen Daten (Companion, Geräte, Sync) werden entfernt.')) return;
          const r2 = await api('/api/admin/users/' + u.id, { method: 'DELETE' });
          if (r2.json && r2.json.ok) loadUsers();
          else alert('Fehler: ' + ((r2.json && r2.json.error) || r2.status));
          loadOverview();
        });
        actions.appendChild(del);
      } else {
        const self = document.createElement('span');
        self.className = 'muted';
        self.style.fontSize = '11px';
        self.textContent = '(du)';
        actions.appendChild(self);
      }
      row.appendChild(actions);
      box.appendChild(row);
    }
  }

  /* ---------- Boot ---------- */

  (async () => {
    const ok = await loadOverview();
    if (!ok) {
      el('no-access').style.display = '';
      return;
    }
    el('admin-view').style.display = '';
    await loadSettings();
    await loadInvitations();
    await loadUsers();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  })();
})();
