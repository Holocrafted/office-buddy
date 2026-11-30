/*
 * gamerun.js — Regeln fürs Minigame "Jump & Run" (rein, UMD, node-testbar).
 * Side-Scroller: Companion rennt, springt über Hindernisse. Level steigen mit der
 * Distanz, Schwierigkeit (Speed, Lücken, Hindernisse) ebenfalls.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.OfficeBuddyGameRun = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const LEVEL_DISTANCE = 400;   // px Distanz pro Level
  const BASE_SPEED = 4;         // px/Frame bei Level 1
  const SPEED_PER_LEVEL = 0.6;  // zusätzlicher Speed pro Level
  const GRAVITY = 0.55;
  const JUMP_VELOCITY = -11.5;
  const MAX_FALL = 14;
  const DOUBLE_JUMP_LEVEL = 4;  // ab diesem Level Doppelsprung

  function levelFor(distance) {
    return 1 + Math.floor(Math.max(0, distance) / LEVEL_DISTANCE);
  }

  function speedFor(level) {
    return BASE_SPEED + (Math.max(1, level) - 1) * SPEED_PER_LEVEL;
  }

  // Lücke bis zum nächsten Hindernis (px); wird mit Level enger, aber nie unter MIN_GAP.
  const MIN_GAP = 170;
  function gapFor(level, rand) {
    const r = typeof rand === 'function' ? rand() : 0.5;
    const base = 300 + r * 240;
    const shrink = Math.min((level - 1) * 14, 130);
    return Math.max(MIN_GAP, Math.round(base - shrink));
  }

  // Hindernis-Typ fürs Level: block (flach), spike (Spitze), tall (hoher Block ab L3), double (zwei ab L5)
  function obstacleFor(level, rand) {
    const r = typeof rand === 'function' ? rand() : 0.5;
    const tall = level >= 3 && r < 0.25;
    const dbl = level >= 5 && r > 0.8;
    if (dbl) return { type: 'double', w: 30, h: 34 };
    if (tall) return { type: 'tall', w: 26, h: 52 };
    if (r > 0.75) return { type: 'spike', w: 26, h: 24 };
    return { type: 'block', w: 30, h: 30 };
  }

  function canDoubleJump(level) {
    return level >= DOUBLE_JUMP_LEVEL;
  }

  // AABB-Kollision (Rechtecke {x,y,w,h})
  function hits(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  // XP fürs Run: Level-Bonus + Distanz
  function xpFor(distance, level) {
    return Math.max(1, level) * 8 + Math.floor(Math.max(0, distance) / 100);
  }

  return {
    LEVEL_DISTANCE, BASE_SPEED, SPEED_PER_LEVEL, GRAVITY, JUMP_VELOCITY, MAX_FALL,
    MIN_GAP, DOUBLE_JUMP_LEVEL,
    levelFor, speedFor, gapFor, obstacleFor, canDoubleJump, hits, xpFor,
  };
});
