/* social.js — Sozial-Seite: Bestenliste (global/Freunde), Freundschaften (Anfrage/Annehmen/
 * Entfernen), Nachrichten (Inbox + Gespräch), Companion-Besuche (Sprite via /vendor/render.js)
 * + Besucherliste. Alle Daten über /api/social/*. */
(function () {
  'use strict';

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = null;
    try { j = await r.json(); } catch (e) { /* leer */ }
    return { status: r.status, json: j };
  }
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtTs(ts) { try { return new Date(Number(ts)).toLocaleString(); } catch (e) { return String(ts); } }

  function drawSprite(canvas, speciesId, color, mood) {
    if (window.OfficeBuddyRender && speciesId) {
      window.OfficeBuddyRender.drawCompanion(canvas, { speciesId, color, mood: mood || 'happy', frame: 0 });
    }
  }

  function fillIcon(icon, value, label) {
    const v = Math.max(0, Math.min(100, Math.round(value || 0)));
    return '<span class="ficon" title="' + esc(label) + ': ' + v + '/100">' +
      '<span class="ficon-base">' + icon + '</span>' +
      '<span class="ficon-fill" style="clip-path:inset(' + (100 - v) + '% 0 0 0)">' + icon + '</span>' +
      '<span class="ficon-val">' + v + '</span></span>';
  }

  /* ---------- Bestenliste ---------- */

  async function loadLeaderboard(scope) {
    el('lb-global').classList.toggle('secondary', scope !== 'global');
    el('lb-friends').classList.toggle('secondary', scope !== 'friends');
    const r = await api('/api/social/leaderboard?scope=' + scope);
    const box = el('leaderboard');
    if (!r.json || !r.json.ok) { box.innerHTML = '<p class="muted">—</p>'; return; }
    const list = r.json.leaderboard || [];
    if (list.length === 0) { box.innerHTML = '<p class="muted">Noch keine Companions mit XP.</p>'; return; }
    let html = '';
    for (const e of list) {
      const medal = e.rank === 1 ? '🥇' : e.rank === 2 ? '🥈' : e.rank === 3 ? '🥉' : '#' + e.rank;
      const cv = document.createElement('canvas');
      // Sprite inline als data-URL? einfacher: Text — Sprite malt die Besuch-Seite. Hier: farbiger Punkt.
      html += '<div class="device-row"><div>' + medal + ' <b>' + esc(e.name || e.displayName) + '</b> ' +
        '<span class="dev-meta">' + esc(e.displayName) + (e.speciesId ? ' · ' + esc(e.speciesId) : '') + '</span></div>' +
        '<span class="dev-meta">Lv ' + e.level + ' · ' + e.xp + ' XP</span></div>';
    }
    box.innerHTML = html;
  }

  el('lb-global').addEventListener('click', () => loadLeaderboard('global'));
  el('lb-friends').addEventListener('click', () => loadLeaderboard('friends'));

  /* ---------- Freunde ---------- */

  async function loadFriends() {
    const [f, q] = await Promise.all([api('/api/social/friends'), api('/api/social/requests')]);
    const fbox = el('friends');
    if (f.json && f.json.ok && f.json.friends.length > 0) {
      fbox.innerHTML = '';
      for (const fr of f.json.friends) {
        const row = document.createElement('div');
        row.className = 'device-row';
        const left = document.createElement('div');
        left.style.display = 'flex';
        left.style.alignItems = 'center';
        left.style.gap = '8px';
        if (fr.companion && fr.companion.speciesId) {
          const cv = document.createElement('canvas');
          cv.width = 32; cv.height = 32;
          cv.style.cssText = 'image-rendering:pixelated;width:32px;height:32px';
          drawSprite(cv, fr.companion.speciesId, fr.companion.color, fr.companion.mood);
          left.appendChild(cv);
        }
        const meta = document.createElement('div');
        meta.innerHTML = '<b>' + esc(fr.companion && fr.companion.name ? fr.companion.name : fr.displayName || fr.username) + '</b> ' +
          '<span class="dev-meta">' + esc(fr.displayName || fr.username || '') +
          (fr.companion ? ' · Lv ' + (fr.companion.level || 1) + ' · ' + (fr.companion.xp || 0) + ' XP' : '') + '</span>';
        left.appendChild(meta);
        row.appendChild(left);
        const actions = document.createElement('div');
        actions.style.display = 'flex';
        actions.style.gap = '6px';
        const visit = document.createElement('button');
        visit.className = 'secondary';
        visit.textContent = '🐾 Besuchen';
        visit.addEventListener('click', () => visitFriend(fr.userId));
        const msg = document.createElement('button');
        msg.className = 'secondary';
        msg.textContent = '💬';
        msg.title = 'Nachricht schreiben';
        msg.addEventListener('click', () => openChat(fr.userId, fr.displayName || fr.username));
        const rm = document.createElement('button');
        rm.className = 'danger';
        rm.textContent = '✕';
        rm.title = 'Freundschaft entfernen';
        rm.addEventListener('click', async () => {
          await api('/api/social/friends/' + fr.userId, { method: 'DELETE' });
          loadFriends();
          loadInbox();
          loadLeaderboard('global');
        });
        actions.appendChild(visit); actions.appendChild(msg); actions.appendChild(rm);
        row.appendChild(actions);
        fbox.appendChild(row);
      }
    } else {
      fbox.innerHTML = '<p class="muted">Noch keine Freunde.</p>';
    }
    const qbox = el('requests');
    if (q.json && q.json.ok && q.json.requests.length > 0) {
      qbox.innerHTML = '';
      for (const q2 of q.json.requests) {
        const row = document.createElement('div');
        row.className = 'device-row';
        const meta = document.createElement('div');
        meta.innerHTML = '<b>' + esc(q2.from.displayName || q2.from.username) + '</b> <span class="dev-meta">' + fmtTs(q2.createdAt) + '</span>';
        row.appendChild(meta);
        const actions = document.createElement('div');
        actions.style.display = 'flex';
        actions.style.gap = '6px';
        const ok = document.createElement('button');
        ok.textContent = '✓';
        ok.title = 'Annehmen';
        ok.addEventListener('click', async () => { await api('/api/social/requests/' + q2.id + '/accept', { method: 'POST' }); loadFriends(); });
        const no = document.createElement('button');
        no.className = 'danger';
        no.textContent = '✕';
        no.title = 'Ablehnen';
        no.addEventListener('click', async () => { await api('/api/social/requests/' + q2.id + '/decline', { method: 'POST' }); loadFriends(); });
        actions.appendChild(ok); actions.appendChild(no);
        row.appendChild(actions);
        qbox.appendChild(row);
      }
    } else {
      qbox.innerHTML = '<p class="muted">Keine offenen Anfragen.</p>';
    }
  }

  el('friend-add').addEventListener('click', async () => {
    const r = await api('/api/social/requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: el('friend-name').value }),
    });
    el('friend-msg').textContent = r.json && r.json.ok
      ? (r.json.accepted ? '✓ Ihr habt euch gegenseitig angefragt — seid jetzt Freunde!' : '✓ Anfrage gesendet')
      : 'Fehler: ' + ((r.json && r.json.error) || r.status);
    if (r.json && r.json.ok) { el('friend-name').value = ''; loadFriends(); }
  });

  /* ---------- Nachrichten ---------- */

  let chatPartner = null;

  async function loadInbox() {
    const r = await api('/api/social/inbox');
    const box = el('inbox');
    if (!r.json || !r.json.ok) { box.innerHTML = '<p class="muted">—</p>'; return; }
    if (r.json.conversations.length === 0) { box.innerHTML = '<p class="muted">Keine Nachrichten.</p>'; return; }
    box.innerHTML = '';
    for (const c of r.json.conversations) {
      if (!c.partner) continue;
      const row = document.createElement('div');
      row.className = 'device-row';
      row.style.cursor = 'pointer';
      row.innerHTML = '<div><b>' + esc(c.partner.displayName || c.partner.username) + '</b> ' +
        (c.unread > 0 ? '<span class="badge ok">' + c.unread + ' neu</span> ' : '') +
        '<span class="dev-meta">' + esc(c.lastBody.slice(0, 40)) + ' · ' + fmtTs(c.lastAt) + '</span></div>';
      row.addEventListener('click', () => openChat(c.partner.userId, c.partner.displayName || c.partner.username));
      box.appendChild(row);
    }
  }

  async function openChat(userId, name) {
    chatPartner = userId;
    el('chat-with').textContent = name || ('#' + userId);
    el('inbox').style.display = 'none';
    el('chat').style.display = '';
    await loadChat();
  }

  async function loadChat() {
    if (!chatPartner) return;
    const r = await api('/api/social/messages?with=' + chatPartner);
    const log = el('chat-log');
    if (!r.json || !r.json.ok) { log.innerHTML = '<p class="muted">Fehler beim Laden.</p>'; return; }
    log.innerHTML = '';
    const me = await api('/api/me');
    const myId = me.json && me.json.user ? me.json.user.id : -1;
    for (const m of r.json.messages) {
      const mine = m.from === myId;
      const div = document.createElement('div');
      div.style.cssText = 'margin:6px 0;padding:6px 10px;border-radius:4px;max-width:80%;font-size:13px;' +
        (mine ? 'margin-left:auto;background:var(--accent);color:#10131c;border:2px solid var(--panel-edge)' : 'background:var(--panel);border:2px solid var(--panel-edge)');
      div.textContent = m.body;
      div.title = fmtTs(m.at) + (m.read && !mine ? ' · gelesen' : '');
      log.appendChild(div);
    }
    log.scrollTop = log.scrollHeight;
  }

  async function sendChat() {
    const text = el('chat-text').value;
    if (!chatPartner || !text.trim()) return;
    const r = await api('/api/social/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toUserId: chatPartner, body: text }),
    });
    if (r.json && r.json.ok) {
      el('chat-text').value = '';
      el('chat-msg').textContent = '';
      await loadChat();
      loadInbox();
    } else {
      el('chat-msg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
    }
  }

  el('chat-send').addEventListener('click', sendChat);
  el('chat-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
  el('chat-back').addEventListener('click', () => {
    el('chat').style.display = 'none';
    el('inbox').style.display = '';
    chatPartner = null;
    loadInbox();
  });

  /* ---------- Besuche ---------- */

  async function visitFriend(userId) {
    const r = await api('/api/social/visit/' + userId, { method: 'POST' });
    if (!r.json || !r.json.ok) { alert('Besuch nicht möglich: ' + ((r.json && r.json.error) || r.status)); return; }
    const panel = el('visit-panel');
    panel.style.display = '';
    const c = r.json.companion || {};
    drawSprite(el('visit-canvas'), c.speciesId, c.color, c.mood);
    el('visit-info').textContent =
      (c.name || (r.json.visited && r.json.visited.displayName) || 'Companion') +
      ' · Lv ' + (c.level || 1) + ' · ' + (c.xp || 0) + ' XP · Stimmung: ' + (c.mood || '—');
    const stats = c.stats || {};
    el('visit-stats').innerHTML = '<div class="stat-icons">' +
      '<span class="stat-cell">' + fillIcon('🥕', stats.hunger, 'Hunger') + '<span class="stat-label">Hunger</span></span>' +
      '<span class="stat-cell">' + fillIcon('❤️', stats.happiness, 'Glück') + '<span class="stat-label">Glück</span></span>' +
      '</div>';
    loadVisitors();
  }

  async function loadVisitors() {
    const r = await api('/api/social/visits');
    const box = el('visitors');
    if (!r.json || !r.json.ok) { box.innerHTML = '<p class="muted">—</p>'; return; }
    if (r.json.visitors.length === 0) { box.innerHTML = '<p class="muted">Noch keine Besucher.</p>'; return; }
    box.innerHTML = '';
    for (const v of r.json.visitors) {
      const row = document.createElement('div');
      row.className = 'device-row';
      row.innerHTML = '<div><b>' + esc(v.user ? (v.user.displayName || v.user.username) : '#' + v.userId) + '</b> ' +
        '<span class="dev-meta">' + v.count + '× besucht · zuletzt ' + fmtTs(v.lastAt) + '</span></div>';
      box.appendChild(row);
    }
  }

  /* ---------- Boot ---------- */

  (async () => {
    const me = await api('/api/me');
    if (me.status !== 200 || !me.json || !me.json.ok) { location.href = '/'; return; }
    loadLeaderboard('global');
    loadFriends();
    loadInbox();
    loadVisitors();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  })();
})();
