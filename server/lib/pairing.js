/*
 * pairing.js — One-time Pairing-Token (rein, Node-testbar).
 * Token: einmalig, 5 Min gültig, nur HTTPS (wird über Caddy erzwungen).
 */
'use strict';

const crypto = require('crypto');

const TTL_MS = 5 * 60 * 1000;

function createPairingToken(now) {
  const t = typeof now === 'number' ? now : Date.now();
  return {
    token: crypto.randomBytes(24).toString('hex'),
    expiresAt: t + TTL_MS,
    claimedAt: null,
    deliveredAt: null,
  };
}

function isClaimable(record, now) {
  const t = typeof now === 'number' ? now : Date.now();
  return !!record && record.claimedAt === null && record.expiresAt > t;
}

function claim(record, now) {
  const t = typeof now === 'number' ? now : Date.now();
  if (!isClaimable(record, t)) return null;
  record.claimedAt = t;
  return record;
}

function isDeliverable(record, now) {
  const t = typeof now === 'number' ? now : Date.now();
  return !!record && record.claimedAt !== null && record.deliveredAt === null && record.expiresAt > t;
}

function markDelivered(record, now) {
  const t = typeof now === 'number' ? now : Date.now();
  if (!isDeliverable(record, t)) return null;
  record.deliveredAt = t;
  return record;
}

module.exports = { TTL_MS, createPairingToken, isClaimable, claim, isDeliverable, markDelivered };
