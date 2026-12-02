/* jump.js — Jump & Run (Geometry-Dash-Style Auto-Runner). 3 feste, deterministische Level
 * (Seed pro Level — für alle Spieler identisch, siehe lib/gamerun.js). Companion rennt selbst
 * (Sprite als Spielfigur), Tap/Klick/Space = springen (Doppelsprung ab L2). Coins ab L2,
 * bewegte Hindernisse ab L3. Best-Liste pro Level (games.jump.levels) + XP via gameResult. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyStorage, OfficeBuddyGameRun, OfficeBuddyRender */

  const G = OfficeBuddyGameRun;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const GROUND = H - G.GROUND_OFFSET;

  let companion = null;
  let sprite = null;
  let levelDef = null;
  let level = null;         // generateLevel(levelDef)
  let running = false;
  let dead = false;
  let dist = 0;
  let frame = 0;
  let player = { h: 0, vy: 0, jumps: 0, onGround: true };
  let coinsCollected = 0;
  let best = 0;
  let clouds = [{ x: 100, y: 40 }, { x: 300, y: 70 }, { x: 430, y: 30 }];

  function makeSprite() {
    const off = document.createElement('canvas');
    off.width = off.height = 64;
    const c = companion || { speciesId: 'schleim', color: '#5fd35f', mood: 'happy' };
    OfficeBuddyRender.drawCompanion(off, { speciesId: c.speciesId, color: c.color, mood: c.mood || 'happy', frame: 0 });
    return off;
  }

  /* ---------- Levelwahl (Best-Liste pro Level) ---------- */

  async function renderLevelSelect() {
    const games = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games)) || {};
    const list = document.getElementById('level-list');
    list.innerHTML = '';
    for (const def of G.LEVELS) {
      const bestLv = G.bestForLevel(games, def.id);
      const card = document.createElement('div');
      card.className = 'game-card';
      const feats = [];
      if (def.features.doubleJump) feats.push('⬆️ Doppelsprung');
      if (def.features.coins) feats.push('🪙 Coins');
      if (def.features.moving) feats.push('🌊 bewegte Hindernisse');
      card.innerHTML =
        '<div class="game-icon">🏃</div>' +
        '<div class="game-name">Level ' + def.id + ' — ' + def.name + '</div>' +
        '<div class="game-desc">' + '⭐'.repeat(def.stars) + '<br>' + (feats.join(' · ') || 'nur Springen') +
        '<br>Speed ' + def.speed.toFixed(1) + ' · ' + Math.round(def.length / def.speed / 60 * 10) / 10 + ' s</div>' +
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
    dist = 0; frame = 0; coinsCollected = 0;
    player = { h: 0, vy: 0, jumps: 0, onGround: true };
    dead = false; running = true;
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

  function jump() {
    if (!running || dead || !levelDef) return;
    const maxJumps = levelDef.features.doubleJump ? 2 : 1;
    if (player.onGround || player.jumps < maxJumps) {
      player.vy = G.JUMP_V; // h-up; Canvas zeichnet negiert
      player.onGround = false;
      player.jumps++;
    }
  }

  function obstacleTop(ob) {
    // bewegte Hindernisse schwingen vertikal (konservativ: volle Höhe möglich)
    if (!ob.moving) return ob.h;
    return ob.h + Math.max(0, Math.sin(frame * ob.moving.speed + ob.moving.phase) * ob.moving.amp);
  }

  function step() {
    frame++;
    dist += levelDef.speed;
    // Physik (h-up)
    player.vy = Math.max(player.vy - G.GRAVITY, -G.MAX_FALL);
    player.h += player.vy;
    if (player.h <= 0) { player.h = 0; player.vy = 0; player.onGround = true; player.jumps = 0; }
    // Kollision: Canvas-y = GROUND - h; Box wie im alten UI
    const box = { x: G.PLAYER_X + 6, y: GROUND - player.h - (G.PLAYER_SIZE - 4), w: G.PLAYER_SIZE - 12, h: G.PLAYER_SIZE - 6 };
    for (const ob of level.obstacles) {
      const worldX = ob.x - dist;
      if (worldX > W || worldX + ob.w < 0) continue;
      const top = obstacleTop(ob);
      const obb = { x: worldX, y: GROUND - top, w: ob.w, h: top };
      if (G.hits(box, obb)) return gameOver(false);
    }
    // Coins
    for (const c of level.coins) {
      if (c.collected) continue;
      const wx = c.x - dist;
      if (wx < -20 || wx > W + 20) continue;
      const cy = GROUND - c.h;
      const pcy = GROUND - player.h - G.PLAYER_SIZE / 2;
      if (Math.abs(wx - (G.PLAYER_X + G.PLAYER_SIZE / 2)) < 24 && Math.abs(cy - pcy) < 30) {
        c.collected = true;
        coinsCollected++;
      }
    }
    // Level-Ende
    if (dist >= levelDef.length) return gameOver(true);
    // Wolken
    for (const c of clouds) { c.x -= levelDef.speed * 0.2; if (c.x < -40) { c.x = W + 20; c.y = 20 + Math.random() * 60; } }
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
    // Boden
    ctx.fillStyle = '#262a3a';
    ctx.fillRect(0, GROUND, W, H - GROUND);
    ctx.fillStyle = '#7fc96b';
    ctx.fillRect(0, GROUND, W, 3);
    // Best-Marker (vertikale Linie an der Best-Distanz)
    if (best > 0) {
      const bx = best - dist + G.PLAYER_X;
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
    // Hindernisse
    for (const ob of level.obstacles) {
      const x = ob.x - dist;
      if (x > W || x + ob.w < 0) continue;
      const top = obstacleTop(ob);
      ctx.fillStyle = '#10131c';
      ctx.fillRect(x, GROUND - top, ob.w, top);
      ctx.fillStyle = ob.type === 'spike' ? '#ff5f7a' : ob.type === 'tall' ? '#e0aa66' : ob.moving ? '#c58aff' : '#9aa3b8';
      ctx.fillRect(x + 2, GROUND - top + 2, ob.w - 4, top - 4);
      if (ob.type === 'spike') {
        ctx.fillStyle = '#ff5f7a';
        ctx.beginPath();
        ctx.moveTo(x + 2, GROUND - 2);
        ctx.lineTo(x + ob.w / 2, GROUND - top + 2);
        ctx.lineTo(x + ob.w - 2, GROUND - 2);
        ctx.fill();
      }
    }
    // Coins
    for (const c of level.coins) {
      if (c.collected) continue;
      const x = c.x - dist;
      if (x < -20 || x > W + 20) continue;
      ctx.fillStyle = '#ffd54a';
      ctx.beginPath();
      ctx.arc(x, GROUND - c.h, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b8860b';
      ctx.font = '9px monospace';
      ctx.fillText('$', x - 3, GROUND - c.h + 3);
    }
    // Companion als Spielfigur
    const bob = player.onGround ? Math.round(Math.sin(frame / 6) * 1.5) : 0;
    const py = GROUND - player.h - G.PLAYER_SIZE + bob;
    if (sprite) ctx.drawImage(sprite, G.PLAYER_X, py, G.PLAYER_SIZE, G.PLAYER_SIZE);
    // HUD
    const prog = Math.min(1, dist / levelDef.length);
    document.getElementById('progress').style.width = Math.round(prog * 100) + '%';
    document.getElementById('hud').textContent =
      'Level ' + levelDef.id + ' — ' + levelDef.name +
      ' · ' + Math.floor(Math.min(dist, levelDef.length)) + '/' + levelDef.length + ' px' +
      (levelDef.features.coins ? ' · 🪙 ' + coinsCollected : '') +
      (best > 0 ? ' · 🏆 Best ' + best : '');
  }

  let raf = 0;
  function loop() {
    if (!running) return;
    step();
    draw();
    if (!dead) raf = requestAnimationFrame(loop);
  }

  async function gameOver(completed) {
    dead = true;
    running = false;
    draw();
    const result = { dist: Math.min(dist, levelDef.length), coinsCollected, completed };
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
      text.textContent = '💥 Game Over bei ' + Math.floor(dist) + ' px · Score ' + s.score + (isNewBest ? ' — neuer Best! 🏆' : ' · Best ' + Math.max(best, 0));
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
  const press = (e) => {
    if (e.type === 'keydown' && e.code !== 'Space' && e.code !== 'ArrowUp') return;
    e.preventDefault();
    jump();
  };
  canvas.addEventListener('pointerdown', press);
  window.addEventListener('keydown', press);

  (async () => {
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) companion = res.companion;
    } catch (e) { /* Fallback-Sprite */ }
    sprite = makeSprite();
    await renderLevelSelect();
  })();
})();
