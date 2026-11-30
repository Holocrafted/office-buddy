/*
 * social.js — reine Hilfsfunktionen fürs Social-Feature (Freunde, Nachrichten, Besuche,
 * Bestenliste). Kein DB-Zugriff — unit-testbar. DB-Schema siehe db.js (friendships,
 * messages, visits; Freundschaft kanonisch als (min,max) in user_a/user_b).
 */
'use strict';

const MESSAGE_MAX = 2000;
const LEADERBOARD_DEFAULT_LIMIT = 20;
const LEADERBOARD_MAX_LIMIT = 100;

// Kanonisches Paar (a < b), damit (x,y) und (y,x) dieselbe Freundschaft sind.
function pair(a, b) {
  const x = Number(a), y = Number(b);
  return x <= y ? [x, y] : [y, x];
}

// andere Seite der Freundschaft-Zeile für mich
function otherUser(row, myId) {
  return Number(row.user_a) === Number(myId) ? Number(row.user_b) : Number(row.user_a);
}

function isPendingIncoming(row, myId) {
  return row.status === 'pending' && Number(row.requested_by) !== Number(myId);
}

// Nachricht validieren: 1..2000 Zeichen (getrimmt)
function validateMessage(body) {
  const text = String(body == null ? '' : body).trim();
  if (text.length === 0) return { ok: false, error: 'empty message' };
  if (text.length > MESSAGE_MAX) return { ok: false, error: 'message too long (max ' + MESSAGE_MAX + ')' };
  return { ok: true, value: text };
}

// Bestenliste: Eintraege [{userId, displayName, name, speciesId, color, level, xp, mood}]
// sortieren nach XP absteigend, dann Level, dann Name; limit default 20, max 100.
function leaderboard(entries, limit) {
  const lim = Math.max(1, Math.min(LEADERBOARD_MAX_LIMIT, Math.floor(Number(limit) || LEADERBOARD_DEFAULT_LIMIT)));
  return (Array.isArray(entries) ? entries : [])
    .slice()
    .sort((a, b) =>
      (Number(b.xp) - Number(a.xp)) ||
      (Number(b.level) - Number(a.level)) ||
      String(a.name || a.displayName || '').localeCompare(String(b.name || b.displayName || ''))
    )
    .slice(0, lim)
    .map((e, i) => Object.assign({ rank: i + 1 }, e));
}

// Inbox aus rohen message-Zeilen für myId: eine Zeile pro Gesprächspartner.
// rows: [{id, from_user, to_user, body, created_at, read_at}]
function inbox(rows, myId) {
  const map = new Map();
  for (const r of rows || []) {
    const partner = Number(r.from_user) === Number(myId) ? Number(r.to_user) : Number(r.from_user);
    const cur = map.get(partner);
    const unread = Number(r.to_user) === Number(myId) && r.read_at === null ? 1 : 0;
    if (!cur || Number(r.created_at) > Number(cur.last.created_at)) {
      map.set(partner, { partnerId: partner, last: r, unread: (cur ? cur.unread : 0) + unread });
    } else {
      cur.unread += unread;
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(b.last.created_at) - Number(a.last.created_at));
}

// Besucher-Aggregation für ownerId: [{userId, count, lastAt}]
function visitStats(rows, ownerId) {
  const map = new Map();
  for (const r of rows || []) {
    if (Number(r.owner) !== Number(ownerId)) continue;
    const v = Number(r.visitor);
    const cur = map.get(v);
    if (!cur) map.set(v, { userId: v, count: 1, lastAt: Number(r.created_at) });
    else { cur.count += 1; cur.lastAt = Math.max(cur.lastAt, Number(r.created_at)); }
  }
  return Array.from(map.values()).sort((a, b) => b.lastAt - a.lastAt);
}

module.exports = {
  MESSAGE_MAX,
  pair,
  otherUser,
  isPendingIncoming,
  validateMessage,
  leaderboard,
  inbox,
  visitStats,
};
