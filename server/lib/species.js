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
  },
  spross: {
    id: 'spross',
    name: 'Spross',
    type: 'leaf',
    colors: ['#7fc96b', '#5fb85a', '#a3d977', '#4e9e4e'],
  },
  kobold: {
    id: 'kobold',
    name: 'Kaffee-Kobold',
    type: 'gremlin',
    colors: ['#c98f4e', '#a86f36', '#e0aa66', '#8f5a2a'],
  },
  wolke: {
    id: 'wolke',
    name: 'Wolke',
    type: 'cloud',
    colors: ['#bcd6f7', '#9cc0ee', '#d9e9fb', '#7fa8e0'],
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
