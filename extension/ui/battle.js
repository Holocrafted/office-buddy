/* battle.js — Wave-Battle "Companion VS Tickets & Staub": Companion (links, Sprite) saugt
 * automatisch die næchste Bedrohung; Spieler klickt Gegner (Vakuum-Flächenschaden) und
 * platziert 🧹-Türme auf freien Slots (Punkte pro Kill). Office-Gegner: 📄 🌫️ 📋(Boss).
 * XP + Best ueber gameResult-Hub. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyBattle, OfficeBuddyRender, chrome */

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const GROUND = H - 30;
  const COMP_X = 30;
  const COMP_SIZE = 56;
  const SLOT_X = [130, 210, 290, 170, 250, 330];
  const SLOT_Y = [GROUND - 90, GROUND - 40, GROUND - 90, GROUND - 140, GROUND - 140, GROUND - 40];

  let companion = null;
  let sprite = null;
  let running = false, dead = false;
  let wave = 0, kills = 0, points = OfficeBuddyBattle.START_POINTS;
  let hp = OfficeBuddyBattle.COMPANION_HP;
  let enemies = [];
  let turrets = new Array(OfficeBuddyBattle.TURRET_SLOTS).fill(false);
  let lastVacuumAt = 0, lastAutoAt = 0, lastTurretAt = new Array(OfficeBuddyBattle.TURRET_SLOTS).fill(0);
  let beam = null; // {x1,y1,x2,y2,until}
  let vacuumFx = null; // {x,y,until}
  let spawnQueue = [];
  let frame = 0;

  function makeSprite() {
    const off = document.createElement('canvas');
    off.width = off.height = 64;
    OfficeBuddyRender.drawCompanion(off, {
      speciesId: companion.speciesId, color: companion.color, mood: companion.mood || 'happy', frame: 0,
    });
    return off;
  }

  function startWave() {
    wave++;
    spawnQueue = OfficeBuddyBattle.enemiesForWave(wave, Math.random).map((e, i) => ({
      e, at: performance.now() + i * 700,
    }));
    document.getElementById('start').textContent = '▶ Welle ' + (wave + 1) + ' starten';
  }

  function reset() {
    wave = 0; kills = 0; points = OfficeBuddyBattle.START_POINTS;
    hp = OfficeBuddyBattle.COMPANION_HP;
    enemies = []; turrets = new Array(OfficeBuddyBattle.TURRET_SLOTS).fill(false);
    spawnQueue = []; beam = null; vacuumFx = null;
    dead = false; running = true;
    document.getElementById('gameover').style.display = 'none';
    document.getElementById('msg').textContent = '';
    startWave();
  }

  function slotAt(x, y) {
    for (let i = 0; i < OfficeBuddyBattle.TURRET_SLOTS; i++) {
      if (Math.abs(x - SLOT_X[i]) < 26 && Math.abs(y - SLOT_Y[i]) < 26) return i;
    }
    return -1;
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!running || dead) return;
    const r = canvas.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * W;
    const y = ((ev.clientY - r.top) / r.height) * H;
    // Turm-Slot?
    const slot = slotAt(x, y);
    if (slot >= 0) {
      const chk = OfficeBuddyBattle.canPlaceTurret(turrets, slot, points);
      if (chk.ok) {
        turrets[slot] = true;
        points -= OfficeBuddyBattle.TURRET_COST;
      } else {
        flash('Kein Turm: ' + chk.reason);
      }
      return;
    }
    // Vakuum auf Gegner
    const now = performance.now();
    const v = OfficeBuddyBattle.vacuumHit(enemies, x, y, now, lastVacuumAt);
    if (!v.ok) { flash('Saugen: ' + Math.max(0, Math.ceil((v.retryAt - now) / 100)) / 10 + 's'); return; }
    lastVacuumAt = now;
    vacuumFx = { x, y, until: now + 250 };
    for (const e of v.hit) {
      e.hp -= v.dmg;
      if (e.hp <= 0) kill(e);
    }
  });

  function kill(e) {
    kills++;
    points += OfficeBuddyBattle.KILL_POINTS;
    enemies = enemies.filter((x) => x !== e);
  }

  let hudMsg = '', hudUntil = 0;
  function flash(t) { hudMsg = t; hudUntil = performance.now() + 1500; }

  function step(now) {
    frame++;
    // Spawn
    for (const s of spawnQueue) {
      if (now >= s.at) {
        enemies.push(Object.assign({}, s.e, { x: W + 20, y: GROUND - 20 }));
      }
    }
    spawnQueue = spawnQueue.filter((s) => now < s.at);
    // Gegner bewegen
    for (const e of enemies) e.x -= e.speed;
    // Companion saugt selbst (nächster in Reichweite)
    if (now - lastAutoAt >= OfficeBuddyBattle.AUTO_DPS_INTERVAL) {
      lastAutoAt = now;
      let nearest = null, nd = 1e9;
      for (const e of enemies) {
        const d = e.x - COMP_X;
        if (d >= 0 && d < OfficeBuddyBattle.AUTO_RANGE && d < nd) { nd = d; nearest = e; }
      }
      if (nearest) {
        nearest.hp -= OfficeBuddyBattle.AUTO_DMG;
        beam = { x1: COMP_X + COMP_SIZE, y1: GROUND - 40, x2: nearest.x, y2: nearest.y, until: now + 120 };
        if (nearest.hp <= 0) kill(nearest);
      }
    }
    // Türme
    for (let i = 0; i < turrets.length; i++) {
      if (!turrets[i]) continue;
      if (now - lastTurretAt[i] < OfficeBuddyBattle.TURRET_DPS_INTERVAL) continue;
      let nearest = null, nd = 1e9;
      for (const e of enemies) {
        const d = e.x - SLOT_X[i];
        if (d >= 0 && d < nd) { nd = d; nearest = e; }
      }
      if (nearest) {
        lastTurretAt[i] = now;
        nearest.hp -= OfficeBuddyBattle.TURRET_DMG;
        beam = { x1: SLOT_X[i], y1: SLOT_Y[i], x2: nearest.x, y2: nearest.y, until: now + 100 };
        if (nearest.hp <= 0) kill(nearest);
      }
    }
    // Gegner erreichen den Companion
    for (const e of enemies) {
      if (e.x <= COMP_X + COMP_SIZE - 6) {
        enemies = enemies.filter((x) => x !== e);
        hp -= 1;
        flash('Aua! Ein ' + e.icon + ' ist durchgekommen');
        if (hp <= 0) return gameOver();
      }
    }
    // Welle geschafft?
    if (enemies.length === 0 && spawnQueue.length === 0 && running && !dead) {
      running = false;
      setTimeout(() => { if (!dead) { running = true; startWave(); } }, 1200);
      flash('Welle ' + wave + ' geschafft! +' + OfficeBuddyBattle.waveXp(wave, 0) + ' XP läuft…');
    }
  }

  function draw(now) {
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#1c2233';
    ctx.fillRect(0, 0, W, H);
    // Büro-Boden
    ctx.fillStyle = '#262a3a';
    ctx.fillRect(0, GROUND, W, H - GROUND);
    ctx.fillStyle = '#7fc96b';
    ctx.fillRect(0, GROUND, W, 3);
    // Turm-Slots
    for (let i = 0; i < OfficeBuddyBattle.TURRET_SLOTS; i++) {
      ctx.strokeStyle = turrets[i] ? '#7fc96b' : '#3a4260';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(SLOT_X[i] - 18, SLOT_Y[i] - 18, 36, 36);
      ctx.setLineDash([]);
      if (turrets[i]) {
        ctx.font = '22px sans-serif';
        ctx.fillText('🧹', SLOT_X[i] - 11, SLOT_Y[i] + 8);
      }
    }
    // Companion
    const bob = Math.round(Math.sin(frame / 6) * 2);
    if (sprite) ctx.drawImage(sprite, COMP_X, GROUND - COMP_SIZE + bob, COMP_SIZE, COMP_SIZE);
    // Strahl (Saugen)
    if (beam && now < beam.until) {
      ctx.strokeStyle = '#4fc3f7';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    // Gegner
    for (const e of enemies) {
      ctx.font = e.size + 'px sans-serif';
      ctx.fillText(e.icon, e.x, e.y + e.size / 2);
      // HP-Balken
      ctx.fillStyle = '#10131c';
      ctx.fillRect(e.x, e.y - 8, e.size, 4);
      ctx.fillStyle = e.hp < e.maxHp ? '#ff5f7a' : '#7fc96b';
      ctx.fillRect(e.x, e.y - 8, e.size * Math.max(0, e.hp / e.maxHp), 4);
    }
    // Vakuum-FX
    if (vacuumFx && now < vacuumFx.until) {
      ctx.font = '30px sans-serif';
      ctx.fillText('🌀', vacuumFx.x - 15, vacuumFx.y + 10);
    }
    // HUD
    const hearts = '❤️'.repeat(Math.max(0, hp)) + '🖤'.repeat(Math.max(0, OfficeBuddyBattle.COMPANION_HP - hp));
    document.getElementById('hud').textContent =
      'Welle ' + Math.max(1, wave) + ' · ' + hearts + ' · 🧹-Punkte: ' + points + ' · Kills: ' + kills +
      (hudMsg && now < hudUntil ? ' · ' + hudMsg : '');
  }

  let raf = 0;
  function loop() {
    const now = performance.now();
    if (running && !dead) step(now);
    draw(now);
    if (!dead) raf = requestAnimationFrame(loop);
  }

  async function gameOver() {
    dead = true;
    running = false;
    const xp = OfficeBuddyBattle.waveXp(wave, kills);
    const score = wave * 100 + kills;
    document.getElementById('go-text').textContent =
      'Game Over in Welle ' + wave + '! Kills: ' + kills + ' · +' + xp + ' XP';
    document.getElementById('gameover').style.display = '';
    try {
      const res = await OfficeBuddyApi.gameResult('battle', xp, score);
      if (res && res.ok) document.getElementById('msg').textContent = 'Best: Welle ' + Math.floor(res.best / 100);
    } catch (e) {
      document.getElementById('msg').textContent = 'XP konnte nicht gesendet werden: ' + e.message;
    }
  }

  document.getElementById('start').addEventListener('click', () => { if (!running && !dead) { cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); startWave(); } });
  document.getElementById('retry').addEventListener('click', () => { reset(); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); });
  document.getElementById('back').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('ui/games.html') });
  });

  (async () => {
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) { companion = res.companion; sprite = makeSprite(); }
    } catch (e) { /* Fallback-Sprite unten */ }
    if (!sprite) {
      const off = document.createElement('canvas');
      off.width = off.height = 64;
      OfficeBuddyRender.drawCompanion(off, { speciesId: 'schleim', color: '#5fd35f', mood: 'happy', frame: 0 });
      sprite = off;
    }
    draw(performance.now());
    raf = requestAnimationFrame(loop);
  })();
})();
