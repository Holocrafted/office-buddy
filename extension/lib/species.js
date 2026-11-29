/*
 * species.js — 4 Spezies (Schleim, Fuchs, Evee, Katze) + je 4 Farbvarianten + Decay-Modifikatoren (UMD).
 * Erste Spezies (Alpha-Default): Schleim — 32×32-Pixel-Sprite mit lächelndem Gesicht.
 * ACHTUNG: fachliches Duplikat zu server/lib/species.js — bei Änderungen BEIDE pflegen.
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
