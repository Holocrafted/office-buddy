/*
 * password.js — Passwort-Hashing für die interne Benutzerverwaltung (Phase 2, AUTH_MODE=local|both).
 * Primär Argon2id (@node-rs/argon2, prebuilt). Fallback scrypt (node:crypto), falls das
 * native Modul nicht installiert ist — nur für lokale Dev-Tests ohne npm install.
 */
'use strict';

const crypto = require('crypto');

let argon2 = null;
try {
  argon2 = require('@node-rs/argon2');
} catch (e) {
  argon2 = null;
}

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < 8) {
    throw new Error('password must be at least 8 characters');
  }
  if (argon2) return argon2.hash(password);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return 'scrypt$' + salt + '$' + hash;
}

async function verifyPassword(stored, password) {
  if (typeof stored !== 'string' || typeof password !== 'string') return false;
  if (stored.indexOf('$argon2') === 0) {
    if (!argon2) return false;
    try {
      return await argon2.verify(stored, password);
    } catch (e) {
      return false;
    }
  }
  if (stored.indexOf('scrypt$') === 0) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const test = crypto.scryptSync(password, parts[1], 64);
    return crypto.timingSafeEqual(Buffer.from(parts[2], 'hex'), test);
  }
  return false;
}

module.exports = { hashPassword, verifyPassword };
