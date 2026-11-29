/*
 * species.js — 4 Spezies + je 4 Farbvarianten + Decay-Modifikatoren (UMD).
 * Erste Spezies (Alpha-Default): Schleim — farbiger Quadrat-Slime mit lächelndem Gesicht.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddySpecies = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const SPECIES = {
    schleim: {
      id: 'schleim',
      name: 'Schleim',
      type: 'slime',
      colors: ['#5fd35f', '#3ecf8e', '#4fc3f7', '#b388ff'],
      decayModifier: 1.0,
    },
    spross: {
      id: 'spross',
      name: 'Spross',
      type: 'leaf',
      colors: ['#7fc96b', '#5fb85a', '#a3d977', '#4e9e4e'],
      decayModifier: 0.9,
    },
    kobold: {
      id: 'kobold',
      name: 'Kaffee-Kobold',
      type: 'gremlin',
      colors: ['#c98f4e', '#a86f36', '#e0aa66', '#8f5a2a'],
      decayModifier: 1.1,
    },
    wolke: {
      id: 'wolke',
      name: 'Wolke',
      type: 'cloud',
      colors: ['#bcd6f7', '#9cc0ee', '#d9e9fb', '#7fa8e0'],
      decayModifier: 1.0,
    },
  };

  function getSpecies(id) {
    return SPECIES[id] || null;
  }

  function listSpecies() {
    return Object.values(SPECIES);
  }

  function isValidColor(speciesId, color) {
    const sp = SPECIES[speciesId];
    return !!sp && sp.colors.indexOf(color) !== -1;
  }

  return { SPECIES, getSpecies, listSpecies, isValidColor };
});
