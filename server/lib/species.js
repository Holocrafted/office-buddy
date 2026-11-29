/*
 * species.js — serverseitige Spezies-Definition (Validierung + /api/species + Web-Setup).
 * ACHTUNG: fachliches Duplikat zu extension/lib/species.js — die Extension arbeitet
 * offline und kann keine Server-Dateien laden. Bei Aenderungen BEIDE pflegen
 * (siehe docs/HANDOVER.md).
 */
'use strict';

const SPECIES = {
  schleim: {
    id: 'schleim',
    name: 'Schleim',
    type: 'slime',
    colors: ['#5fd35f', '#3ecf8e', '#4fc3f7', '#b388ff'],
    decayModifier: 1.0,
  },
  fuchs: {
    id: 'fuchs',
    name: 'Fuchs',
    type: 'fox',
    colors: ['#e8833a', '#d96c2c', '#f2a65a', '#b85c24'],
    decayModifier: 1.1,
  },
  eevee: {
    id: 'eevee',
    name: 'Evee',
    type: 'eevee',
    colors: ['#e8c98f', '#c9a06a', '#f2e0c0', '#a87f4f'],
    decayModifier: 0.95,
  },
  katze: {
    id: 'katze',
    name: 'Katze',
    type: 'cat',
    colors: ['#9aa3b8', '#f2f2f2', '#e8833a', '#3f4756'],
    decayModifier: 1.05,
  },
};

function listSpecies() {
  return Object.values(SPECIES);
}

function getSpecies(id) {
  return SPECIES[id] || null;
}

// Profil-Validierung fuers Web-Setup: { name, speciesId, color } -> { ok, value | error }
function validateCompanionProfile(body) {
  const name = String((body && body.name) || '').trim();
  if (name.length < 1 || name.length > 24) return { ok: false, error: 'name: 1-24 Zeichen erforderlich' };
  const sp = getSpecies(body && body.speciesId);
  if (!sp) return { ok: false, error: 'unknown speciesId' };
  if (typeof body.color !== 'string' || sp.colors.indexOf(body.color) === -1) return { ok: false, error: 'unknown color' };
  return { ok: true, value: { name, speciesId: sp.id, color: body.color } };
}

module.exports = { SPECIES, listSpecies, getSpecies, validateCompanionProfile };
