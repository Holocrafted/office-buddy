/*
 * minigame.js — Reaktionsspiel "klick bei Grün" (rein, UMD).
 * 5 Runden, Score = Σ max(0, 1200 − ms), XP = round(Score / 100).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyMinigame = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const ROUNDS = 5;
  const WINDOW_MS = 1200;

  function scoreRound(reactionMs) {
    if (typeof reactionMs !== 'number' || isNaN(reactionMs)) return 0;
    return Math.max(0, WINDOW_MS - reactionMs);
  }

  function finalize(roundScores) {
    const scores = Array.isArray(roundScores) ? roundScores : [];
    const score = scores.reduce((sum, s) => sum + s, 0);
    return {
      rounds: scores.length,
      score: score,
      xp: Math.round(score / 100),
    };
  }

  return { ROUNDS, WINDOW_MS, scoreRound, finalize };
});
