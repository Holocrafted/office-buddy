/* jump.js — Side-Scroller "Jump & Run": der Companion rennt selbst (Sprite als Spielerfigur),
 * Hindernisse werden mit dem Level schneller/häufiger. XP + Best-Score ueber gameResult-Hub. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyGameRun, OfficeBuddyRender, chrome */

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const GROUND = H - 40;
  const PLAYER_X = 60;
  const PLAYER_SIZE = 44;

  let companion = null;
  let sprite = null;
  let running = false;
  let dead = false;
  let distance = 0;
  let level = 1;
  let speed = OfficeBuddyGameRun.BASE_SPEED;
  let player = { y: GROUND - PLAYER_SIZE, vy: 0, jumps: 0, onGround: true };
  let obstacles = [];
  let nextGap = 300;
  let frame = 0;
  let clouds = [{ x: 100, y: 40 }, { x: 300, y: 70 }, { x: 430, y: 30 }];

  function makeSprite() {
    const off = document.createElement('canvas');
    off.width = off.height = 64;
    OfficeBuddyRender.drawCompanion(off, {
      speciesId: companion.speciesId, color: companion.color, mood: companion.mood || 'happy', frame: 0,
    });
    return off;
  }

  function reset() {
    distance = 0; level = 1; speed = OfficeBuddyGameRun.speedFor(1);
    player = { y: GROUND - PLAYER_SIZE, vy: 0, jumps: 0, onGround: true };
    obstacles = [];
    nextGap = 300;
    dead = false;
    running = true;
    document.getElementById('gameover').style.display = 'none';
    document.getElementById('msg').textContent = '';
  }

  function jump() {
    if (!running || dead) return;
    const maxJumps = OfficeBuddyGameRun.canDoubleJump(level) ? 2 : 1;
    if (player.onGround || player.jumps < maxJumps) {
      player.vy = OfficeBuddyGameRun.JUMP_VELOCITY;
      player.onGround = false;
      player.jumps++;
    }
  }

  function spawnObstacle() {
    const ob = OfficeBuddyGameRun.obstacleFor(level, Math.random);
    obstacles.push({ x: W + 10, y: GROUND - ob.h, w: ob.w, h: ob.h, type: ob.type });
    nextGap = OfficeBuddyGameRun.gapFor(level, Math.random);
  }

  function step() {
    frame++;
    distance += speed;
    level = OfficeBuddyGameRun.levelFor(distance);
    speed = OfficeBuddyGameRun.speedFor(level);
    if (OfficeBuddyGameRun.canDoubleJump(level)) {
      const h = document.getElementById('dj-hint');
      if (h && !h.textContent) h.textContent = ' · ab Level 4 Doppelsprung';
    }
    // Physik
    player.vy = Math.min(player.vy + OfficeBuddyGameRun.GRAVITY, OfficeBuddyGameRun.MAX_FALL);
    player.y += player.vy;
    if (player.y >= GROUND - PLAYER_SIZE) {
      player.y = GROUND - PLAYER_SIZE;
      player.vy = 0;
      player.onGround = true;
      player.jumps = 0;
    }
    // Hindernisse
    if (nextGap <= 0) spawnObstacle();
    nextGap -= speed;
    for (const ob of obstacles) ob.x -= speed;
    obstacles = obstacles.filter((ob) => ob.x + ob.w > -10);
    // Kollision
    const box = { x: PLAYER_X + 6, y: player.y + 4, w: PLAYER_SIZE - 12, h: PLAYER_SIZE - 6 };
    for (const ob of obstacles) {
      if (OfficeBuddyGameRun.hits(box, ob)) return gameOver();
    }
    // Wolken-Parallax
    for (const c of clouds) { c.x -= speed * 0.2; if (c.x < -40) { c.x = W + 20; c.y = 20 + Math.random() * 60; } }
  }

  function draw() {
    ctx.imageSmoothingEnabled = false;
    // Himmel
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1c2233');
    sky.addColorStop(1, '#2c3350');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);
    // Wolken
    ctx.fillStyle = '#3a4260';
    for (const c of clouds) ctx.fillRect(c.x, c.y, 26, 8), ctx.fillRect(c.x + 6, c.y - 5, 14, 5);
    // Boden
    ctx.fillStyle = '#262a3a';
    ctx.fillRect(0, GROUND, W, H - GROUND);
    ctx.fillStyle = '#7fc96b';
    ctx.fillRect(0, GROUND, W, 3);
    // Hindernisse
    for (const ob of obstacles) {
      ctx.fillStyle = '#10131c';
      ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
      ctx.fillStyle = ob.type === 'spike' ? '#ff5f7a' : ob.type === 'tall' ? '#e0aa66' : '#9aa3b8';
      ctx.fillRect(ob.x + 2, ob.y + 2, ob.w - 4, ob.h - 4);
      if (ob.type === 'spike') {
        ctx.fillStyle = '#ff5f7a';
        ctx.beginPath();
        ctx.moveTo(ob.x + 2, ob.y + ob.h - 2);
        ctx.lineTo(ob.x + ob.w / 2, ob.y + 2);
        ctx.lineTo(ob.x + ob.w - 2, ob.y + ob.h - 2);
        ctx.fill();
      }
    }
    // Companion als Spielfigur (mit kleinem Bob)
    const bob = player.onGround ? Math.round(Math.sin(frame / 6) * 1.5) : 0;
    if (sprite) ctx.drawImage(sprite, PLAYER_X, player.y + bob, PLAYER_SIZE, PLAYER_SIZE);
    // HUD
    document.getElementById('hud').textContent =
      'Level ' + level + ' · Distanz ' + Math.floor(distance) + ' px · Speed ' + speed.toFixed(1);
  }

  let raf = 0;
  function loop() {
    if (!running) return;
    step();
    draw();
    if (!dead) raf = requestAnimationFrame(loop);
  }

  async function gameOver() {
    dead = true;
    running = false;
    const xp = OfficeBuddyGameRun.xpFor(distance, level);
    const score = Math.floor(distance);
    document.getElementById('go-text').textContent =
      'Game Over! Level ' + level + ' · ' + score + ' px · +' + xp + ' XP';
    document.getElementById('gameover').style.display = '';
    try {
      const res = await OfficeBuddyApi.gameResult('jump', xp, score);
      if (res && res.ok) document.getElementById('msg').textContent = 'Best: ' + res.best + ' px';
    } catch (e) {
      document.getElementById('msg').textContent = 'XP konnte nicht gesendet werden: ' + e.message;
    }
  }

  document.getElementById('start').addEventListener('click', () => { reset(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); });
  document.getElementById('retry').addEventListener('click', () => { reset(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); });
  document.getElementById('back').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/games.html') });
  });
  const press = (e) => { if (e.type === 'keydown' && e.code !== 'Space' && e.code !== 'ArrowUp') return; e.preventDefault(); jump(); };
  canvas.addEventListener('pointerdown', press);
  window.addEventListener('keydown', press);

  (async () => {
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) {
        companion = res.companion;
        sprite = makeSprite();
      }
    } catch (e) { /* ohne Companion: Blob als Spielfigur */ }
    if (!sprite) {
      const off = document.createElement('canvas');
      off.width = off.height = 64;
      OfficeBuddyRender.drawCompanion(off, { speciesId: 'schleim', color: '#5fd35f', mood: 'happy', frame: 0 });
      sprite = off;
    }
    draw();
  })();
})();
