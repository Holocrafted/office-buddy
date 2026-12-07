/*
 * invitations.js — Einladungsmodell: Registrierung kann auf „invite only“ gestellt werden.
 * Codes haben das Format OB-XXXX-XXXX-XXXX (ohne I/O/0/1, tippfreundlich) und werden nur als
 * SHA-256-Hash in der DB gespeichert; der Klartext-Code wird genau einmal bei der Erstellung
 * zurückgegeben. Reine Funktionen, unit-testbar (kein DB-Zugriff).
 */
'use strict';

const crypto = require('crypto');

// normalisierte Form (ohne Bindestriche): OB + 12 Zeichen
const CODE_RE = /^OB[A-Z0-9]{12}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashCode(code) {
  return crypto.createHash('sha256').update(normalizeCode(code)).digest('hex');
}

function generateCode() {
  const seg = () => Array.from(crypto.randomBytes(4)).map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return 'OB-' + seg() + '-' + seg() + '-' + seg();
}

// createInvitation(now, { ttlMs, maxUses }) -> { code, codeHash, expiresAt, maxUses }
// ttlMs null/<=0 -> expiresAt null (unbegrenzt).
function createInvitation(now, opts) {
  const o = opts || {};
  const code = generateCode();
  const ttlMs = Number(o.ttlMs);
  const maxUses = Math.max(1, Math.floor(Number(o.maxUses) || 1));
  return {
    code,
    codeHash: hashCode(code),
    expiresAt: !isFinite(ttlMs) || ttlMs <= 0 ? null : now + ttlMs,
    maxUses,
  };
}

// record: DB-Zeile { expires_at, max_uses, used_count, revoked } (snake_case)
function isUsable(record, now) {
  if (!record) return false;
  if (Number(record.revoked) === 1) return false;
  if (record.expires_at !== null && Number(record.expires_at) < now) return false;
  return Number(record.used_count) < Number(record.max_uses);
}

module.exports = { CODE_RE, normalizeCode, hashCode, generateCode, createInvitation, isUsable };
