/*
 * chat.js — reine Validierungs-/Rate-Limit-Helfer für den E2E-Chat (online-only).
 * Der Server speichert/relayed NUR das Envelope (v/iv/ct) — Validierung hier ist rein
 * strukturell (Größe/Format), nie inhaltlich. Unit-testbar, kein DB-Zugriff.
 */
'use strict';

const ENVELOPE_MAX_CT = 8192;   // Bytes Ciphertext pro Nachricht
const ENVELOPE_MAX_IV = 24;     // Bytes IV (AES-GCM: 12 typisch, 24 max)
const RATE_LIMIT = 30;          // Nachrichten...
const RATE_WINDOW_MS = 10000;   // ...pro 10 s pro User

function isBase64(s, maxBytes) {
  if (typeof s !== 'string' || s.length === 0) return false;
  if (!/^[A-Za-z0-9+/=_-]+$/.test(s)) return false;
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  try {
    return Buffer.from(b64, 'base64').length <= maxBytes && Buffer.from(b64, 'base64').toString('base64').replace(/=+$/, '') === b64.replace(/=+$/, '');
  } catch (e) {
    return false;
  }
}

// E2E-Envelope: { v: 1, iv: base64, ct: base64 } — Server sieht nur das, nie Klartext.
function validateEnvelope(env) {
  if (!env || typeof env !== 'object') return { ok: false, error: 'envelope required' };
  if (env.v !== 1) return { ok: false, error: 'unsupported envelope version' };
  if (!isBase64(env.iv, ENVELOPE_MAX_IV)) return { ok: false, error: 'invalid iv' };
  if (!isBase64(env.ct, ENVELOPE_MAX_CT)) return { ok: false, error: 'invalid or too large ct' };
  return { ok: true };
}

// öffentlicher ECDH-Schlüssel (JWK): EC / P-256 mit x,y
function validatePublicJwk(jwk) {
  if (!jwk || typeof jwk !== 'object') return { ok: false, error: 'jwk required' };
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') return { ok: false, error: 'only EC P-256 supported' };
  if (!isBase64(jwk.x, 64) || !isBase64(jwk.y, 64)) return { ok: false, error: 'invalid x/y' };
  return { ok: true };
}

// einfacher In-Memory-Rate-Limiter: { limit, windowMs } -> fn(userId, now) => { ok, retryAt }
function makeRateLimiter(opts) {
  const limit = (opts && opts.limit) || RATE_LIMIT;
  const windowMs = (opts && opts.windowMs) || RATE_WINDOW_MS;
  const hits = new Map();
  return function check(userId, now) {
    const key = String(userId);
    const t = typeof now === 'number' ? now : Date.now();
    let arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
    if (arr.length >= limit) {
      hits.set(key, arr);
      return { ok: false, retryAt: arr[0] + windowMs };
    }
    arr.push(t);
    hits.set(key, arr);
    return { ok: true };
  };
}

module.exports = {
  ENVELOPE_MAX_CT, ENVELOPE_MAX_IV, RATE_LIMIT, RATE_WINDOW_MS,
  validateEnvelope, validatePublicJwk, makeRateLimiter,
};
