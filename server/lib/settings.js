/*
 * settings.js — serverseitige Einstellungen (settings-Tabelle, Key/Value).
 * Aktuell: registration_open ('true' | 'false'). Seed beim Boot via ENV REGISTRATION_OPEN.
 * Reine Funktionen, unit-testbar (kein DB-Zugriff).
 */
'use strict';

const DEFAULTS = { registration_open: 'true' };

// ENV-Seed: REGISTRATION_OPEN=false -> 'false', sonst null (Default greift).
function envSeed() {
  const v = process.env.REGISTRATION_OPEN;
  if (v === undefined || v === '') return null;
  return String(v).trim().toLowerCase() === 'false' ? 'false' : 'true';
}

function isRegistrationOpen(value) {
  // null/undefined -> Default (offen)
  return (value === null || value === undefined ? DEFAULTS.registration_open : value) !== 'false';
}

function normalizeRegistrationOpen(bool) {
  return bool ? 'true' : 'false';
}

module.exports = { DEFAULTS, envSeed, isRegistrationOpen, normalizeRegistrationOpen };
