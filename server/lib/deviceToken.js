/*
 * deviceToken.js — scoped Device-Token (JWT, HS256) für die Extension.
 * Rein, Node-testbar. Widerruf über JTI-Sperrliste in der DB.
 */
'use strict';

const crypto = require('crypto');

const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 Tage

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlJson(obj) {
  return b64url(JSON.stringify(obj));
}
function sign(data, secret) {
  return b64url(crypto.createHmac('sha256', secret).update(data).digest());
}

function issueToken(userId, secret, now, ttlSeconds) {
  const t = typeof now === 'number' ? now : Date.now();
  const ttl = typeof ttlSeconds === 'number' ? ttlSeconds : DEFAULT_TTL_SECONDS;
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    sub: String(userId),
    scope: 'sync',
    iat: Math.floor(t / 1000),
    exp: Math.floor(t / 1000) + ttl,
    jti: crypto.randomBytes(16).toString('hex'),
  };
  const data = b64urlJson(header) + '.' + b64urlJson(payload);
  return { token: data + '.' + sign(data, secret), jti: payload.jti, exp: payload.exp };
}

function verifyToken(token, secret, now, revokedJtis) {
  const t = typeof now === 'number' ? now : Date.now();
  if (typeof token !== 'string') return { ok: false, error: 'missing token' };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, error: 'malformed token' };
  const data = parts[0] + '.' + parts[1];
  const expected = sign(data, secret);
  const a = Buffer.from(parts[2]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, error: 'bad signature' };
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf8'));
  } catch (e) {
    return { ok: false, error: 'bad payload' };
  }
  if (payload.scope !== 'sync') return { ok: false, error: 'bad scope' };
  if (payload.exp * 1000 <= t) return { ok: false, error: 'token expired' };
  if (revokedJtis && revokedJtis.indexOf(payload.jti) !== -1) return { ok: false, error: 'token revoked' };
  return { ok: true, userId: payload.sub, jti: payload.jti, exp: payload.exp };
}

module.exports = { DEFAULT_TTL_SECONDS, issueToken, verifyToken };
