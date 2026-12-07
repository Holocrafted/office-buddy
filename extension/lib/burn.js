/*
 * burn.js — Burn-after-writing (RAM-only).
 *
 * Technisch erzwungen (per Source-Guard-Test geprüft): Diese Datei enthält KEINEN
 * Storage- und KEINEN Netzwerkzugriff jeglicher Art.
 * Der Eingabetext verlässt diese Datei nie — createBurnSession liefert niemals den Text zurück.
 * Nur recordMood(mood) liefert einen persistierbaren, aggregierten Stimmungs-Tag
 * (Persistenz selbst geschieht außerhalb, lokal, max 200 Einträge).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyBurn = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MOODS = ['stressed', 'sad', 'angry', 'anxious', 'neutral'];

  // Deutsche Keyword-Heuristik.
  const KEYWORDS = {
    stressed: ['stress', 'stressig', 'deadline', 'überfordert', 'druck', 'hetze', 'zu viel', 'alles gleichzeitig', 'burnout'],
    sad: ['traurig', 'verloren', 'einsam', 'weinen', 'grau', 'niedergeschlagen', 'leer'],
    angry: ['wut', 'ärger', 'genervt', 'mist', 'scheiße', 'verdammt', 'hasse', 'mies'],
    anxious: ['angst', 'sorge', 'sorgen', 'panik', 'unsicher', 'lampenfieber', 'beunruhigt', 'unruhig'],
  };

  // Reaktions-Pool je Mood: anim ∈ hug / pat / listen / calm.
  const REACTIONS = {
    stressed: [
      { anim: 'hug', line: 'Komm her. Atme mit mir — eins, zwei, drei.' },
      { anim: 'calm', line: 'Lass uns kurz durchatmen. Es ist nicht alles auf einmal.' },
      { anim: 'listen', line: 'Ich höre dir zu. Erzähl mir, was gerade drückt.' },
    ],
    sad: [
      { anim: 'hug', line: 'Ich bin da. Du bist nicht allein.' },
      { anim: 'pat', line: 'Kopf hoch — das geht vorbei.' },
      { anim: 'listen', line: 'Magst du mir erzählen, was los ist?' },
    ],
    angry: [
      { anim: 'calm', line: 'Der Ärger ist berechtigt. Lass ihn raus — hier ist er sicher.' },
      { anim: 'listen', line: 'Ich höre dich. Was ist passiert?' },
      { anim: 'pat', line: 'Ganz ruhig. Wir schauen uns das an.' },
    ],
    anxious: [
      { anim: 'calm', line: 'Alles wird gut. Eins nach dem anderen.' },
      { anim: 'hug', line: 'Ich halte dich fest, bis es sich legen lässt.' },
      { anim: 'listen', line: 'Was genau macht dir Sorgen?' },
    ],
    neutral: [
      { anim: 'pat', line: 'Danke, dass du es aufgeschrieben hast. Das tut gut.' },
      { anim: 'listen', line: 'Verstanden. Ich bin da, wenn du reden magst.' },
    ],
  };

  function classifyMood(text) {
    const t = String(text || '').toLowerCase();
    let best = 'neutral';
    let bestHits = 0;
    for (const mood of Object.keys(KEYWORDS)) {
      let hits = 0;
      for (const kw of KEYWORDS[mood]) {
        if (t.indexOf(kw) !== -1) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        best = mood;
      }
    }
    return best;
  }

  // Liefert NIEMALS den Text zurück — nur Mood + Reaktion.
  function createBurnSession(text, rng) {
    const mood = classifyMood(text);
    const pool = REACTIONS[mood] || REACTIONS.neutral;
    const pick = typeof rng === 'function' ? Math.floor(rng() * pool.length) : 0;
    const reaction = pool[pick % pool.length];
    return {
      mood: mood,
      reaction: { anim: reaction.anim, line: reaction.line },
      burnedAt: Date.now(),
    };
  }

  // Aggregierter Stimmungs-Tag — reines Array-In/Array-Out, max 200 Einträge.
  function recordMood(mood, log, now) {
    const entry = { mood: MOODS.indexOf(mood) !== -1 ? mood : 'neutral', at: typeof now === 'number' ? now : Date.now() };
    const next = (Array.isArray(log) ? log.slice() : []).concat([entry]);
    return next.slice(-200);
  }

  return { MOODS, KEYWORDS, REACTIONS, classifyMood, createBurnSession, recordMood };
});
