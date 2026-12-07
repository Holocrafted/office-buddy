/* jump.js — Jump & Run v3 (Geometry-Dash-Style Auto-Runner). 6 feste, deterministische Level
 * (Seed pro Level — identisch für alle Spieler, siehe lib/gamerun.js), 45–120 s lang.
 * Companion rennt selbst; Leertaste/Pfeil hoch/Klick = springen (Doppelsprung ab L3),
 * in 🚀-Zonen Leertaste HALTEN = fliegen, 🌀-Orbs drehen die Gravitation (Deckenlauf).
 * Blöcke/Plattformen: drauf springen und von Block zu Block. Best-Liste pro Level
 * (games.jump.levels) + XP via gameResult. Physik läuft komplett in gamerun.js (G.step). */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyStorage, OfficeBuddyGameRun, OfficeBuddyRender */

  const G = OfficeBuddyGameRun;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const GROUND = H - G.GROUND_OFFSET;
  const CEIL_Y = GROUND - G.CEILING_H;

  let companion = null;
  let sprite = null;
  let levelDef = null;
  let level = null;         // generateLevel(levelDef)
  let player = null;        // G.newState()
  let running = false;
  let dead = false;
  let jumpQueued = false;
  let flyHeld = false;
  let coinsCollected = 0;
  let best = 0;
  let clouds = [{ x: 100, y: 40 }, { x: 300, y: 70 }, { x: 430, y: 30 }];

  /* ---------- Pixel-Art-Props (Büro-Gegenstände als Hindernisse) ----------
   * Jedes Prop ist eine Pixel-Map (Strings, ein Char = ein Pixel); '.' = transparent.
   * Wird 1:1 auf die Hindernis-Box skaliert (imageSmoothing aus → crisp). */
  const PAL = {
    k: '#141824', w: '#e8ecf4', g: '#9aa3b8', d: '#5a6274', o: '#2a2f42',
    b: '#5f8fff', r: '#ff5f7a', y: '#ffd54a', n: '#8a5a3a', p: '#6fcf6f', c: '#5fd3ff',
  };
  const PROPS = {
    crate: [
      '.kkkkkkkkkkkk.',
      '.knnnnnnnnnnk.',
      '.knknnnnnnknk.',
      '.knnnnnnnnnnk.',
      '.knnnnnnnnnnk.',
      '.knknnnnnnknk.',
      '.knnnnnnnnnnk.',
      '.kkkkkkkkkkkk.',
    ],
    printer: [
      '................',
      '.kkkkkkkkkkkkkk.',
      '.kwwwwwwwwwwwwk.',
      '.kwbbbbbbbbbbwk.',
      '.kddddddddddddk.',
      '.kddkwwwwkddddk.',
      '.kddkyrbkdddddk.',
      '.kddddddddddddk.',
      '.kwwwwwwwwwwwwk.',
      '.kddddddddddddk.',
      '.kkkkkkkkkkkkkk.',
      '................',
    ],
    desk: [
      '.kkkkkkkkkkkkkk.',
      '.kddddddddddddk.',
      '.knnnnnnnnnnnnk.',
      '.kddddddddddddk.',
      '.kddkkkkddddddk.',
      '.kddkwwkddddddk.',
      '.kddkkkkddddddk.',
      '..kk........kk..',
      '..kk........kk..',
      '..kk........kk..',
      '.kkkk......kkkk.',
      '................',
    ],
    chair: [
      '.kkkkkk.....',
      '.kddddk.....',
      '.kddddk.....',
      '.kddddk.....',
      '.kddddkkkkk.',
      '.kddddddddk.',
      '..kddddddk..',
      '..kkddkk....',
      '..kk..kk....',
      '.kook..kook.',
      '.kkkk..kkkk.',
      '............',
    ],
    plant: [
      '...pppp.....',
      '..pppppp....',
      '.pppppppp...',
      '.ppkppkpp...',
      '..pppppp....',
      '...kkkk.....',
      '..kddddk....',
      '.kddddddk...',
      '.knnnnnnnk..',
      '.kddddddk...',
      '..kddddk....',
      '...kkkk.....',
    ],
    server: [
      '.kkkkkkkkkkkk.',
      '.kddddddddddk.',
      '.kbygrkgrykbk.',
      '.kddddddddddk.',
      '.krkgybkgrkdk.',
      '.kddddddddddk.',
      '.kgybkrygkryb.',
      '.kddddddddddk.',
      '.krykgrkbygrk.',
      '.kddddddddddk.',
      '.kbgrkrykgybk.',
      '.kddddddddddk.',
      '.krkgybkgrykb.',
      '.kddddddddddk.',
      '.kkkkkkkkkkkk.',
      '..............',
    ],
  };

  function drawProp(name, x, y, w, h) {
    const map = PROPS[name];
    if (!map) return;
    const cw = w / map[0].length, ch = h / map.length;
    for (let r = 0; r < map.length; r++) {
      const row = map[r];
      for (let c = 0; c < row.length; c++) {
        const col = PAL[row[c]];
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(Math.round(x + c * cw), Math.round(y + r * ch), Math.ceil(cw), Math.ceil(ch));
      }
    }
  }

  function makeSprite() {
    const off = document.createElement('canvas');
    off.width = off.height = 64;
    const c = companion || { speciesId: 'schleim', color: '#5fd35f', mood: 'happy' };
    OfficeBuddyRender.drawCompanion(off, { speciesId: c.speciesId, color: c.color, mood: c.mood || 'happy', frame: 0 });
    return off;
  }

  /* ---------- Levelwahl (Best-Liste pro Level) ---------- */

  const FEATURE_LABELS = [
    ['platforms', '🧱 Blöcke & Lücken'],
    ['doubleJump', '⬆️ Doppelsprung'],
    ['coins', '🪙 Coins'],
    ['moving', '🌊 bewegte Hindernisse'],
    ['gravity', '🌀 Gravitation'],
    ['fly', '🚀 Flug-Zonen'],
  ];

  async function renderLevelSelect() {
    const games = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games)) || {};
    const list = document.getElementById('level-list');
    list.innerHTML = '';
    for (const def of G.LEVELS) {
      const bestLv = G.bestForLevel(games, def.id);
      const card = document.createElement('div');
      card.className = 'game-card';
      const feats = FEATURE_LABELS.filter(([k]) => def.features[k]).map(([, label]) => label);
      const dur = Math.round(def.length / def.speed / 60);
      card.innerHTML =
        '<div class="game-icon">🏃</div>' +
        '<div class="game-name">Level ' + def.id + ' — ' + def.name + '</div>' +
        '<div class="game-desc">' + '★'.repeat(def.stars) + '<br>' + (feats.join(' · ') || 'nur Springen') +
        '<br>Speed ' + def.speed.toFixed(1) + ' · ~' + dur + ' s</div>' +
        '<div class="game-best">' + (bestLv > 0 ? '🏆 Best: ' + bestLv : 'noch nicht gespielt') + '</div>';
      const btn = document.createElement('button');
      btn.className = 'block';
      btn.textContent = '▶ Level ' + def.id;
      btn.addEventListener('click', () => startLevel(def));
      card.appendChild(btn);
      list.appendChild(card);
    }
  }

  /* ---------- Spiel ---------- */

  function startLevel(def) {
    levelDef = def;
    level = G.generateLevel(def);
    player = G.newState();
    coinsCollected = 0;
    dead = false; running = true;
    jumpQueued = false; flyHeld = false;
    OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games).then((games) => {
      best = G.bestForLevel(games, def.id);
      draw();
    });
    document.getElementById('level-select').style.display = 'none';
    document.getElementById('game-view').style.display = '';
    document.getElementById('overlay').style.display = 'none';
    document.getElementById('msg').textContent = '';
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  function loop() {
    if (!running) return;
    for (const c of clouds) { c.x -= levelDef.speed * 0.2; if (c.x < -40) { c.x = W + 20; c.y = 20 + Math.random() * 60; } }
    const ev = G.step(player, level, { jump: jumpQueued, fly: flyHeld });
    jumpQueued = false;
    if (ev !== null) { draw(); return gameOver(ev === 'completed'); }
    coinsCollected = level.coins.filter((c) => c.collected).length;
    draw();
    raf = requestAnimationFrame(loop);
  }

  function draw() {
    ctx.imageSmoothingEnabled = false;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1c2233');
    sky.addColorStop(1, '#2c3350');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#3a4260';
    for (const c of clouds) { ctx.fillRect(c.x, c.y, 26, 8); ctx.fillRect(c.x + 6, c.y - 5, 14, 5); }
    // Decke (nur bei Gravitations-Level sichtbar markiert)
    if (levelDef.features.gravity) {
      ctx.fillStyle = '#262a3a';
      ctx.fillRect(0, 0, W, CEIL_Y);
      ctx.fillStyle = '#7fc96b';
      ctx.fillRect(0, CEIL_Y, W, 3);
    }
    // Boden-Segmente
    ctx.fillStyle = '#262a3a';
    for (const g of level.grounds) {
      const x = g.x - player.dist;
      if (x > W || x + g.w < 0) continue;
      ctx.fillRect(x, GROUND, g.w, H - GROUND);
      ctx.fillStyle = '#7fc96b';
      ctx.fillRect(x, GROUND, g.w, 3);
      ctx.fillStyle = '#262a3a';
    }
    // Best-Marker (vertikale Linie an der Best-Distanz)
    if (best > 0) {
      const bx = best - player.dist + G.PLAYER_X;
      if (bx > 0 && bx < W) {
        ctx.strokeStyle = '#ffe066';
        ctx.setLineDash([4, 4]);
        ctx.strokeRect(bx - 2, 10, 4, GROUND - 10);
        ctx.setLineDash([]);
        ctx.fillStyle = '#ffe066';
        ctx.font = '10px monospace';
        ctx.fillText('BEST', bx - 10, 20);
      }
    }
    // Blöcke/Plattformen (solide Rechtecke, Oberseite p.y)
    for (const p of level.platforms) {
      const x = p.x - player.dist;
      if (x > W || x + p.w < 0) continue;
      const y = GROUND - p.y, h = p.h;
      ctx.fillStyle = '#10131c';
      ctx.fillRect(x, y, p.w, h);
      ctx.fillStyle = '#8a94ad';
      ctx.fillRect(x + 2, y + 2, p.w - 4, h - 4);
      ctx.fillStyle = '#aab4cc';
      ctx.fillRect(x + 2, y + 2, p.w - 4, 3);
    }
    // Hindernisse: Props als Pixel-Art, Spitzen als Dreiecke
    for (const ob of level.obstacles) {
      const x = ob.x - player.dist;
      if (x > W || x + ob.w < 0) continue;
      const s = G.obstacleSpan(ob, player.frame);
      const yTop = GROUND - s.y1, hgt = s.y1 - s.y0;
      if (ob.prop) {
        if (ob.moving) { // bewegte Props: lila Glow als Rahmen
          ctx.strokeStyle = '#c58aff';
          ctx.strokeRect(x - 2, yTop - 2, ob.w + 4, hgt + 4);
        }
        drawProp(ob.prop, x, yTop, ob.w, hgt);
      } else {
        ctx.fillStyle = '#10131c';
        ctx.fillRect(x, yTop, ob.w, hgt);
        ctx.fillStyle = '#ff5f7a';
        const n = ob.type === 'double' ? 2 : 1;
        for (let i = 0; i < n; i++) {
          const sx = x + 2 + (i * ob.w) / n;
          const sw = ob.w / n;
          ctx.beginPath();
          if (ob.hang) { // hängt an der Decke: Spitze nach unten
            ctx.moveTo(sx, yTop + hgt - 2);
            ctx.lineTo(sx + sw / 2, yTop + 2);
            ctx.lineTo(sx + sw - 2, yTop + hgt - 2);
          } else {
            ctx.moveTo(sx, yTop + hgt - 2);
            ctx.lineTo(sx + sw / 2, yTop + 2);
            ctx.lineTo(sx + sw - 2, yTop + hgt - 2);
          }
          ctx.fill();
        }
      }
    }
    // Orbs
    for (const orb of level.orbs) {
      if (orb.used) continue;
      const x = orb.x - player.dist;
      if (x < -20 || x > W + 20) continue;
      const y = GROUND - 40;
      ctx.fillStyle = orb.kind === 'gravity' ? '#c58aff' : '#5fd3ff';
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#10131c';
      ctx.font = 'bold 11px monospace';
      ctx.fillText(orb.kind === 'gravity' ? '⇅' : '▶', x - 5, y + 4);
    }
    // Coins
    for (const c of level.coins) {
      if (c.collected) continue;
      const x = c.x - player.dist;
      if (x < -20 || x > W + 20) continue;
      ctx.fillStyle = '#ffd54a';
      ctx.beginPath();
      ctx.arc(x, GROUND - c.h, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b8860b';
      ctx.font = '9px monospace';
      ctx.fillText('$', x - 3, GROUND - c.h + 3);
    }
    // Companion als Spielfigur (bei Gravitations-Modus gespiegelt an der Decke)
    const bob = player.onGround ? Math.round(Math.sin(player.frame / 6) * 1.5) : 0;
    const py = GROUND - player.h - G.PLAYER_SIZE + bob;
    ctx.save();
    if (player.dir < 0) {
      ctx.translate(G.PLAYER_X + G.PLAYER_SIZE, py);
      ctx.scale(1, -1);
      ctx.drawImage(sprite, -G.PLAYER_SIZE, 0, G.PLAYER_SIZE, G.PLAYER_SIZE);
    } else {
      ctx.drawImage(sprite, G.PLAYER_X, py, G.PLAYER_SIZE, G.PLAYER_SIZE);
    }
    ctx.restore();
    // Flug-Schweif
    if (player.flyFrames > 0) {
      ctx.fillStyle = 'rgba(95,211,255,0.7)';
      for (let i = 1; i <= 3; i++) {
        ctx.fillRect(G.PLAYER_X - i * 8, py + G.PLAYER_SIZE / 2 + (i % 2) * 6 - 3, 5, 5);
      }
    }
    // HUD
    const prog = Math.min(1, player.dist / levelDef.length);
    document.getElementById('progress').style.width = Math.round(prog * 100) + '%';
    const mode = player.flyFrames > 0 ? ' 🚀' : player.dir < 0 ? ' 🌀' : '';
    document.getElementById('hud').textContent =
      'Level ' + levelDef.id + ' — ' + levelDef.name + mode +
      ' · ' + Math.floor(Math.min(player.dist, levelDef.length)) + '/' + levelDef.length + ' px' +
      (levelDef.features.coins ? ' · 🪙 ' + coinsCollected : '') +
      (best > 0 ? ' · 🏆 Best ' + best : '');
  }

  let raf = 0;

  async function gameOver(completed) {
    dead = true;
    running = false;
    draw();
    const result = { dist: Math.min(player.dist, levelDef.length), coinsCollected, completed };
    const s = G.scoreFor(levelDef, result);
    const overlay = document.getElementById('overlay');
    const text = document.getElementById('overlay-text');
    const btns = document.getElementById('overlay-buttons');
    btns.innerHTML = '';
    overlay.style.display = '';
    const isNewBest = s.score > best;
    if (completed) {
      text.textContent = '🏁 Level ' + levelDef.id + ' geschafft! Score ' + s.score + ' (+' + s.xp + ' XP)' + (isNewBest ? ' — neuer Best! 🏆' : ' · Best ' + best);
    } else {
      text.textContent = '💥 Game Over bei ' + Math.floor(player.dist) + ' px · Score ' + s.score + (isNewBest ? ' — neuer Best! 🏆' : ' · Best ' + Math.max(best, 0));
    }
    try {
      const res = await OfficeBuddyApi.gameResult('jump', s.xp, s.score, { level: levelDef.id, score: s.score });
      if (res && res.ok) document.getElementById('msg').textContent = 'Best gesamt: ' + res.best;
    } catch (e) {
      document.getElementById('msg').textContent = 'XP konnte nicht gesendet werden: ' + e.message;
    }
    const mkBtn = (label, fn, secondary) => {
      const b = document.createElement('button');
      b.textContent = label;
      if (secondary) b.className = 'secondary';
      b.addEventListener('click', fn);
      btns.appendChild(b);
    };
    mkBtn('↻ Nochmal', () => startLevel(levelDef));
    if (completed) {
      const next = G.LEVELS.find((l) => l.id === levelDef.id + 1);
      if (next) mkBtn('▶ Level ' + next.id, () => startLevel(next));
    }
    mkBtn('← Levelwahl', () => { document.getElementById('game-view').style.display = 'none'; document.getElementById('level-select').style.display = ''; renderLevelSelect(); }, true);
  }

  document.getElementById('back').addEventListener('click', () => { location.href = 'games.html'; });
  document.getElementById('btn-levels').addEventListener('click', () => {
    running = false; dead = true;
    document.getElementById('game-view').style.display = 'none';
    document.getElementById('level-select').style.display = '';
    renderLevelSelect();
  });
  document.getElementById('btn-abort').addEventListener('click', () => gameOver(false));

  // Steuerung: Leertaste/Pfeil hoch/Klick = springen; Leertaste halten = fliegen (🚀-Zonen)
  const down = (e) => {
    if (e.type === 'keydown' && e.code !== 'Space' && e.code !== 'ArrowUp') return;
    e.preventDefault();
    if (e.type === 'keydown' && e.repeat) { flyHeld = true; return; }
    jumpQueued = true;
    flyHeld = true;
  };
  const up = (e) => {
    if (e.type === 'keyup' && e.code !== 'Space' && e.code !== 'ArrowUp') return;
    flyHeld = false;
  };
  canvas.addEventListener('pointerdown', down);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);

  (async () => {
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) companion = res.companion;
    } catch (e) { /* Fallback-Sprite */ }
    sprite = makeSprite();
    await renderLevelSelect();
  })();
})();
