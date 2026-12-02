/* social.js — Sozial-Seite: Bestenliste, Freunde, E2E-Chat (online-only, WebCrypto via /e2e.js,
 * SSE-Presence/Relay via /api/chat/*), Companion-Besuche + Pinnwand (asynchron, /api/social/board).
 * Alle Daten über /api/social/* bzw. /api/chat/*. */
(function () {
  'use strict';

  async function api(path, opts) {
    const r = await fetch(path, opts);
    let j = null;
    try { j = await r.json(); } catch (e) { /* leer */ }
    return { status: r.status, json: j };
  }
  function apiSend(path, body) {
    return api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  }
  function apiPut(path, body) {
    return api(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  }
  function el(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtTs(ts) { try { return new Date(Number(ts)).toLocaleString(); } catch (e) { return String(ts); } }
  // Sticker-Post = nur Emoji (≤12 Zeichen) → wird groß gerendert (gleiches Kriterium wie server/lib/social.js)
  function isSticker(t) {
    t = String(t == null ? '' : t).trim();
    if (!t || t.length > 12) return false;
    return t.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}]/gu, '').length === 0;
  }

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

  let myId = -1;
  const onlineSet = new Set();          // friend userIds, die online sind
  const peerKeys = new Map();           // userId -> public JWK
  const chatHistory = new Map();        // userId -> [{mine, text, at}] (nur diese Sitzung)
  const chatUnread = new Map();         // userId -> Anzahl ungelesener E2E-Nachrichten
  let chatPartner = null;

  /* ---------- Web-Benachrichtigungen (Notification API, Prefs in localStorage) ---------- */

  const WN_KEY = 'ob-web-notif';
  function wnPrefs() {
    try { return Object.assign({ chat: true, board: true }, JSON.parse(localStorage.getItem(WN_KEY) || '{}')); }
    catch (e) { return { chat: true, board: true }; }
  }
  function wnSave(p) { try { localStorage.setItem(WN_KEY, JSON.stringify(p)); } catch (e) {} }
  function webNotify(title, body) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (!document.hidden) return; // nur im Hintergrund
    try { new Notification(title, { body: body || '', icon: '/icons/icon-192.png' }); } catch (e) {}
  }
  function initWebNotifPrefs() {
    const p = wnPrefs();
    const c = el('wn-chat'), b = el('wn-board'), perm = el('wn-perm');
    if (c) c.checked = p.chat;
    if (b) b.checked = p.board;
    if (c) c.addEventListener('change', () => { const q = wnPrefs(); q.chat = c.checked; wnSave(q); });
    if (b) b.addEventListener('change', () => { const q = wnPrefs(); q.board = b.checked; wnSave(q); });
    if (perm) {
      const refresh = () => {
        perm.style.display = (typeof Notification !== 'undefined' && Notification.permission === 'default') ? '' : 'none';
      };
      perm.addEventListener('click', async () => {
        if (typeof Notification !== 'undefined') { try { await Notification.requestPermission(); } catch (e) {} }
        refresh();
      });
      refresh();
    }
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
    renderFriends(f.json && f.json.friends || []);
    renderRequests(q.json && q.json.requests || []);
    renderChatPartners(f.json && f.json.friends || []);
  }

  function renderChatPartners(friends) {
    const box = el('chat-partners');
    if (friends.length === 0) { box.innerHTML = '<p class="muted">Noch keine Freunde — Chat geht nur mit Freunden.</p>'; return; }
    box.innerHTML = '';
    for (const fr of friends) {
      const row = document.createElement('div');
      row.className = 'device-row';
      row.style.cursor = 'pointer';
      const online = onlineSet.has(fr.userId);
      const unread = chatUnread.get(fr.userId) || 0;
      row.innerHTML = '<div><b>' + esc(fr.displayName || fr.username) + '</b> ' +
        '<span class="badge ' + (online ? 'ok' : 'off') + '">' + (online ? '● online' : '○ offline') + '</span>' +
        (unread > 0 ? ' <span class="badge ok">' + unread + ' neu</span>' : '') + '</div>' +
        '<span class="dev-meta">🔒 E2E</span>';
      row.addEventListener('click', () => openChat(fr));
      box.appendChild(row);
    }
  }

  function renderFriends(friends) {
    const fbox = el('friends');
    if (friends.length === 0) { fbox.innerHTML = '<p class="muted">Noch keine Freunde.</p>'; return; }
    fbox.innerHTML = '';
    for (const fr of friends) {
      const row = document.createElement('div');
      row.className = 'device-row';
      const left = document.createElement('div');
      left.style.display = 'flex'; left.style.alignItems = 'center'; left.style.gap = '8px';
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
      actions.style.display = 'flex'; actions.style.gap = '6px';
      const visit = document.createElement('button');
      visit.className = 'secondary'; visit.textContent = '🐾 Besuchen';
      visit.addEventListener('click', () => visitFriend(fr));
      const chatb = document.createElement('button');
      chatb.className = 'secondary'; chatb.textContent = '💬'; chatb.title = 'E2E-Chat (online-only)';
      chatb.addEventListener('click', () => openChat(fr));
      const rm = document.createElement('button');
      rm.className = 'danger'; rm.textContent = '✕'; rm.title = 'Freundschaft entfernen';
      rm.addEventListener('click', async () => {
        await api('/api/social/friends/' + fr.userId, { method: 'DELETE' });
        loadFriends(); loadLeaderboard('global');
      });
      actions.appendChild(visit); actions.appendChild(chatb); actions.appendChild(rm);
      row.appendChild(actions);
      fbox.appendChild(row);
    }
  }

  function renderRequests(requests) {
    const qbox = el('requests');
    if (requests.length === 0) { qbox.innerHTML = '<p class="muted">Keine offenen Anfragen.</p>'; return; }
    qbox.innerHTML = '';
    for (const q of requests) {
      const row = document.createElement('div');
      row.className = 'device-row';
      row.innerHTML = '<div><b>' + esc(q.from.displayName || q.from.username) + '</b> <span class="dev-meta">' + fmtTs(q.createdAt) + '</span></div>';
      const actions = document.createElement('div');
      actions.style.display = 'flex'; actions.style.gap = '6px';
      const ok = document.createElement('button'); ok.textContent = '✓'; ok.title = 'Annehmen';
      ok.addEventListener('click', async () => { await apiSend('/api/social/requests/' + q.id + '/accept'); loadFriends(); });
      const no = document.createElement('button'); no.className = 'danger'; no.textContent = '✕'; no.title = 'Ablehnen';
      no.addEventListener('click', async () => { await apiSend('/api/social/requests/' + q.id + '/decline'); loadFriends(); });
      actions.appendChild(ok); actions.appendChild(no);
      row.appendChild(actions);
      qbox.appendChild(row);
    }
  }

  el('friend-add').addEventListener('click', async () => {
    const r = await apiSend('/api/social/requests', { username: el('friend-name').value });
    el('friend-msg').textContent = r.json && r.json.ok
      ? (r.json.accepted ? '✓ Gegenanfrage — ihr seid jetzt Freunde!' : '✓ Anfrage gesendet')
      : 'Fehler: ' + ((r.json && r.json.error) || r.status);
    if (r.json && r.json.ok) { el('friend-name').value = ''; loadFriends(); }
  });

  /* ---------- E2E-Chat (online-only) ---------- */

  async function getPeerKey(userId) {
    if (peerKeys.has(userId)) return peerKeys.get(userId);
    const r = await api('/api/chat/keys?user=' + userId);
    if (!r.json || !r.json.ok) return null;
    peerKeys.set(userId, r.json.publicKey);
    return r.json.publicKey;
  }

  function chatStatus() {
    const s = el('chat-status');
    if (!chatPartner) { s.textContent = ''; return; }
    const online = onlineSet.has(chatPartner.userId);
    s.textContent = online ? '● online · 🔒 E2E' : '○ offline — Chat nur online möglich';
    el('chat-send').disabled = !online;
    el('chat-text').placeholder = online ? 'E2E-Nachricht…' : 'Freund ist offline — E2E-Chat nur online';
  }

  function appendChatMsg(partnerId, mine, text, at) {
    if (!chatHistory.has(partnerId)) chatHistory.set(partnerId, []);
    chatHistory.get(partnerId).push({ mine, text, at: at || Date.now() });
    if (chatPartner && chatPartner.userId === partnerId) renderChatLog();
  }

  function renderChatLog() {
    const log = el('chat-log');
    log.innerHTML = '';
    const msgs = chatHistory.get(chatPartner.userId) || [];
    for (const m of msgs) {
      const div = document.createElement('div');
      div.style.cssText = 'margin:6px 0;padding:6px 10px;border-radius:4px;max-width:80%;font-size:13px;' +
        (m.mine ? 'margin-left:auto;background:var(--accent);color:#10131c;border:2px solid var(--panel-edge)' : 'background:var(--panel);border:2px solid var(--panel-edge)');
      div.textContent = m.text;
      div.title = fmtTs(m.at);
      log.appendChild(div);
    }
    log.scrollTop = log.scrollHeight;
  }

  async function openChat(fr) {
    chatPartner = fr;
    chatUnread.delete(fr.userId);
    renderChatPartners(lastFriends);
    el('chat-with').textContent = fr.displayName || fr.username;
    el('chat-partners').style.display = 'none';
    el('chat').style.display = '';
    el('chat-msg').textContent = '';
    await getPeerKey(fr.userId);
    chatStatus();
    renderChatLog();
    if (!chatHistory.has(fr.userId)) {
      const log = el('chat-log');
      log.innerHTML = '<p class="muted" style="font-size:11px">🔒 E2E-Chat — Verlauf nur in dieser Sitzung, serverseitig wird nichts gespeichert.</p>';
    }
  }

  async function sendChat() {
    const text = el('chat-text').value;
    if (!chatPartner || !text.trim()) return;
    if (!onlineSet.has(chatPartner.userId)) {
      el('chat-msg').textContent = 'Freund ist offline — E2E-Chat funktioniert nur online.';
      return;
    }
    try {
      const jwk = await getPeerKey(chatPartner.userId);
      if (!jwk) { el('chat-msg').textContent = 'Kein E2E-Schlüssel des Freunds veröffentlicht.'; return; }
      const env = await window.OfficeBuddyE2E.encryptFor(chatPartner.userId, jwk, text.trim());
      const r = await apiSend('/api/chat/send', { to: chatPartner.userId, env });
      if (r.json && r.json.ok) {
        appendChatMsg(chatPartner.userId, true, text.trim());
        el('chat-text').value = '';
        el('chat-msg').textContent = '';
      } else if (r.status === 409) {
        el('chat-msg').textContent = 'Freund ist inzwischen offline (409).';
        refreshOnline();
      } else {
        el('chat-msg').textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
      }
    } catch (e) {
      el('chat-msg').textContent = 'E2E-Fehler: ' + e.message;
    }
  }

  el('chat-send').addEventListener('click', sendChat);
  el('chat-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendChat(); });
  el('chat-back').addEventListener('click', () => {
    el('chat').style.display = 'none';
    el('chat-partners').style.display = '';
    chatPartner = null;
  });

  async function refreshOnline() {
    const r = await api('/api/chat/online');
    if (r.json && r.json.ok) {
      onlineSet.clear();
      for (const id of r.json.online) onlineSet.add(Number(id));
      chatStatus();
      if (el('chat-partners').style.display !== 'none') loadFriends();
    }
  }

  // SSE: Presence + eingehende E2E-Messages
  function startStream() {
    const es = new EventSource('/api/chat/stream');
    es.addEventListener('hello', (ev) => {
      const d = JSON.parse(ev.data);
      onlineSet.clear();
      for (const id of d.online || []) onlineSet.add(Number(id));
      chatStatus();
      renderChatPartners(lastFriends);
    });
    es.addEventListener('msg', async (ev) => {
      const d = JSON.parse(ev.data);
      let text;
      try {
        const jwk = await getPeerKey(d.from);
        text = await window.OfficeBuddyE2E.decryptFrom(d.from, async () => jwk, d.env);
      } catch (e) {
        text = '🔒 [nicht entschlüsselbar: ' + e.message + ']';
      }
      appendChatMsg(d.from, false, text);
      const open = chatPartner && chatPartner.userId === d.from;
      if (!open) {
        chatUnread.set(d.from, (chatUnread.get(d.from) || 0) + 1);
        renderChatPartners(lastFriends);
      }
      // E2E: Notification nur mit Absender, nie Inhalt
      const p = wnPrefs();
      if (p.chat && !open) {
        const fr = (lastFriends || []).find((f) => f.userId === d.from);
        webNotify('🔒 Neue E2E-Nachricht', 'von ' + (fr ? (fr.displayName || fr.username) : '#' + d.from) + ' — in /social lesen');
      }
    });
    es.addEventListener('peer-offline', (ev) => {
      const d = JSON.parse(ev.data);
      onlineSet.delete(Number(d.userId));
      chatStatus();
      renderChatPartners(lastFriends);
    });
  }

  /* ---------- Pinnwand (Companion-Seite, asynchron) ---------- */

  async function loadBoard(ownerId, listEl, ownerNameEl) {
    const r = await api('/api/social/board?owner=' + ownerId);
    if (!r.json || !r.json.ok) { listEl.innerHTML = '<p class="muted">—</p>'; return; }
    if (ownerNameEl) ownerNameEl.textContent = '';
    if (r.json.posts.length === 0) { listEl.innerHTML = '<p class="muted">Noch keine Einträge.</p>'; return; }
    listEl.innerHTML = '';
    for (const p of r.json.posts) {
      const row = document.createElement('div');
      row.className = 'device-row';
      const canDelete = p.author.userId === myId || ownerId === myId;
      const sticker = isSticker(p.body);
      row.innerHTML = '<div><b>' + esc(p.author.displayName || p.author.username) + '</b> ' +
        '<span class="dev-meta">' + fmtTs(p.at) + '</span><div class="post-body' + (sticker ? ' sticker' : '') + '">' + esc(p.body) + '</div></div>';
      if (canDelete) {
        const del = document.createElement('button');
        del.className = 'danger'; del.textContent = '🗑'; del.title = 'Löschen';
        del.addEventListener('click', async () => {
          await api('/api/social/board/' + p.id, { method: 'DELETE' });
          loadBoard(ownerId, listEl);
          if (ownerId === myId) loadBoard(myId, el('own-board'));
        });
        row.appendChild(del);
      }
      listEl.appendChild(row);
    }
  }

  async function postBoard(ownerId, textEl, msgEl, listEl) {
    const body = textEl.value;
    if (!body.trim()) return;
    const r = await apiSend('/api/social/board', { ownerId, body });
    if (r.json && r.json.ok) {
      textEl.value = '';
      msgEl.textContent = '📌 gepostet';
      loadBoard(ownerId, listEl);
    } else {
      msgEl.textContent = 'Fehler: ' + ((r.json && r.json.error) || r.status);
    }
  }

  el('board-send').addEventListener('click', () => {
    if (visitTarget) postBoard(visitTarget.userId, el('board-text'), el('board-msg'), el('board-list'));
  });
  el('board-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && visitTarget) postBoard(visitTarget.userId, el('board-text'), el('board-msg'), el('board-list')); });
  el('own-board-send').addEventListener('click', () => postBoard(myId, el('own-board-text'), el('own-board-msg'), el('own-board')));
  el('own-board-text').addEventListener('keydown', (e) => { if (e.key === 'Enter') postBoard(myId, el('own-board-text'), el('own-board-msg'), el('own-board')); });

  // Emoji/Sticker-Picker: Klick hängt das Emoji an das jeweilige Eingabefeld an
  document.querySelectorAll('.emoji-row').forEach((row) => {
    const target = el(row.getAttribute('data-for'));
    row.querySelectorAll('button').forEach((b) => {
      b.addEventListener('click', () => {
        target.value = (target.value + b.textContent).slice(0, 2000);
        target.focus();
      });
    });
  });

  /* ---------- Besuche ---------- */

  let visitTarget = null;

  async function visitFriend(fr) {
    const r = await apiSend('/api/social/visit/' + fr.userId);
    if (!r.json || !r.json.ok) { alert('Besuch nicht möglich: ' + ((r.json && r.json.error) || r.status)); return; }
    visitTarget = fr;
    const panel = el('visit-panel');
    panel.style.display = '';
    const c = r.json.companion || {};
    drawSprite(el('visit-canvas'), c.speciesId, c.color, c.mood);
    el('visit-info').textContent =
      (c.name || fr.displayName || 'Companion') + ' · Lv ' + (c.level || 1) + ' · ' + (c.xp || 0) + ' XP · Stimmung: ' + (c.mood || '—');
    const stats = c.stats || {};
    el('visit-stats').innerHTML = '<div class="stat-icons">' +
      '<span class="stat-cell">' + fillIcon('🥕', stats.hunger, 'Hunger') + '<span class="stat-label">Hunger</span></span>' +
      '<span class="stat-cell">' + fillIcon('❤️', stats.happiness, 'Glück') + '<span class="stat-label">Glück</span></span></div>';
    el('board-owner-name').textContent = fr.displayName || fr.username || '';
    await loadBoard(fr.userId, el('board-list'));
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

  /* ---------- Pinnwand-Poll: Badge + Notification bei neuen Einträgen (eigene Board) ---------- */

  const lastBoardIds = new Set();
  async function pollOwnBoard() {
    const r = await api('/api/social/board?owner=me');
    if (!r.json || !r.json.ok) return;
    const posts = r.json.posts || [];
    const fresh = posts.filter((p) => !lastBoardIds.has(p.id));
    if (lastBoardIds.size > 0 && fresh.length > 0) {
      const badge = el('own-board-badge');
      if (badge) badge.innerHTML = ' <span class="badge ok">' + fresh.length + ' neu</span>';
      const p = wnPrefs();
      if (p.board && fresh.length > 0) {
        const newest = fresh[0];
        const author = newest.author ? (newest.author.displayName || newest.author.username) : '?';
        webNotify('📌 Neuer Pinnwand-Eintrag', author + ': ' + String(newest.body).slice(0, 60));
      }
    }
    for (const p of posts) lastBoardIds.add(p.id);
    if (el('own-board')) loadBoard(myId, el('own-board'));
  }

  /* ---------- Boot ---------- */

  let lastFriends = [];
  const origRenderFriends = renderFriends;
  renderFriends = function (friends) { lastFriends = friends; origRenderFriends(friends); };

  (async () => {
    const me = await api('/api/me');
    if (me.status !== 200 || !me.json || !me.json.ok) { location.href = '/'; return; }
    myId = me.json.user.id;
    initWebNotifPrefs();
    loadLeaderboard('global');
    await loadFriends();
    loadVisitors();
    await loadBoard(myId, el('own-board'));
    // erste Board-Antwort als gelesen markieren (Server setzt board_seen_at beim owner=me-Read)
    {
      const r = await api('/api/social/board?owner=me');
      if (r.json && r.json.ok) for (const p of r.json.posts) lastBoardIds.add(p.id);
    }
    setInterval(pollOwnBoard, 30000);
    // eigenen E2E-Schlüssel veröffentlichen + Presence/Relay starten
    try {
      await window.OfficeBuddyE2E.publishKey((jwk) => apiPut('/api/chat/keys', { publicKey: jwk }));
    } catch (e) { console.warn('E2E-Key konnte nicht veröffentlicht werden:', e); }
    startStream();
    await refreshOnline();
    setInterval(refreshOnline, 15000);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  })();
})();
