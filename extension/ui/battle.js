/* battle.js — Wave-Battle v2: 3 Office-Maps (deterministisch), Wellen spawnen von selbst,
 * Gegner 🌫️/📄-Gruppen/📅-Meeting-Boss, Companion saugt auto, Spieler-Vakuum per Tap,
 * 3 Turmtypen (🧹/🖨️/🗑️) mit ⚡-Kosten und Upgrade bis L3. Best pro Map + XP via gameResult. */
(function () {
  'use strict';

  /* global OfficeBuddyApi, OfficeBuddyStorage, OfficeBuddyBattle, OfficeBuddyRender */

  const B = OfficeBuddyBattle;
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const W = B.FIELD_W, H = B.FIELD_H;
  const GROUND = B.GROUND;

  let companion = null;
  let sprite = null;
  let mapDef = null;
  let slots = [];
  let running = false;
  let dead = false;
  let wave = 0;
  let hp = 3;
  let energy = 0;
  let kills = 0;
  let enemies = [];
  let spawnQueue = [];
  let towers = [];            // pro Slot: { type, level, lastAt } | null
  let selectedTower = 'vacuum';
  let lastVacAt = 0;
  let beam = null;
  let vacuumFx = null;
  let waveBannerUntil = 0;
  let frame = 0;
  let best = 0;
  let raf = 0;

  const THEMES = { 1: ['#1c2233', '#262a3a'], 2: ['#232031', '#33294a'], 3: ['#2a1f1f', '#4a3030'] };

  function makeSprite() {
    const off = document.createElement('canvas');
    off.width = off.height = 64;
    const c = companion || { speciesId: 'schleim', color: '#5fd35f', mood: 'happy' };
    OfficeBuddyRender.drawCompanion(off, { speciesId: c.speciesId, color: c.color, mood: c.mood || 'happy', frame: 0 });
    return off;
  }

  /* ---------- Kartenwahl ---------- */

  async function renderMapSelect() {
    const games = (await OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games)) || {};
    const list = document.getElementById('map-list');
    list.innerHTML = '';
    for (const def of B.MAPS) {
      const bestM = B.bestForMap(games, def.id);
      const card = document.createElement('div');
      card.className = 'game-card';
      card.innerHTML =
        '<div class="game-icon">' + (def.id === 1 ? '🛋️' : def.id === 2 ? '🏢' : '👔') + '</div>' +
        '<div class="game-name">Karte ' + def.id + ' — ' + def.name + '</div>' +
        '<div class="game-desc">' + '⭐'.repeat(def.stars) + '<br>' + def.waves + ' Wellen · ' + def.companionHp + ' ❤️<br>🌫️ 📄 📅</div>' +
        '<div class="game-best">' + (bestM > 0 ? '🏆 Best: ' + bestM : 'noch nicht gespielt') + '</div>';
      const btn = document.createElement('button');
      btn.className = 'block';
      btn.textContent = '▶ Karte ' + def.id;
      btn.addEventListener('click', () => startMap(def));
      card.appendChild(btn);
      list.appendChild(card);
    }
  }

  function renderTowerBar() {
    const bar = document.getElementById('tower-bar');
    bar.innerHTML = '';
    for (const key of B.TOWER_ORDER) {
      const t = B.TOWERS[key];
      const b = document.createElement('button');
      b.className = 'secondary' + (selectedTower === key ? ' selected' : '');
      b.style.cssText = 'min-height:44px;padding:4px 10px;font-size:13px;border-color:' + (selectedTower === key ? 'var(--accent)' : '') ;
      b.textContent = t.icon + ' ' + t.name + ' · ' + t.cost + '⚡';
      b.title = 'Reichweite ' + t.range + ' · Schaden ' + t.dmg + (t.slow ? ' · verlangsamt' : '') + ' · max L' + t.maxLevel;
      b.addEventListener('click', () => { selectedTower = selectedTower === key ? null : key; renderTowerBar(); });
      bar.appendChild(b);
    }
  }

  /* ---------- Spiel ---------- */

  function startMap(def) {
    mapDef = def;
    slots = B.slotsFor(def);
    towers = new Array(slots.length).fill(null);
    wave = 0; hp = def.companionHp; energy = def.startEnergy; kills = 0;
    enemies = []; spawnQueue = [];
    dead = false;
    running = true; // WICHTIG: ohne das startet die alte Version nie (Bug)
    OfficeBuddyStorage.get(OfficeBuddyStorage.KEYS.games).then((games) => { best = B.bestForMap(games, def.id); });
    document.getElementById('map-select').style.display = 'none';
    document.getElementById('game-view').style.display = '';
    document.getElementById('overlay').style.display = 'none';
    document.getElementById('msg').textContent = '';
    renderTowerBar();
    nextWave();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  function nextWave() {
    wave++;
    const list = B.waveFor(mapDef, wave);
    spawnQueue = list.map((e, i) => ({ e, at: performance.now() + 800 + i * 600 }));
    waveBannerUntil = performance.now() + 1500;
  }

  function slotAt(x, y) {
    for (let i = 0; i < slots.length; i++) {
      if (Math.hypot(x - slots[i].x, y - slots[i].y) < 30) return i;
    }
    return -1;
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!running || dead) return;
    const r = canvas.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * W;
    const y = ((ev.clientY - r.top) / r.height) * H;
    const slot = slotAt(x, y);
    if (slot >= 0) {
      if (towers[slot]) {
        // Turm upgraden
        const t = towers[slot];
        const cost = B.upgradeCost(t.type, t.level);
        if (cost !== null && energy >= cost) {
          towers[slot].level++;
          energy -= cost;
        }
      } else if (selectedTower) {
        const chk = B.canPlace(slots, towers, slot, selectedTower, energy);
        if (chk.ok) {
          towers[slot] = { type: selectedTower, level: 1, lastAt: 0 };
          energy -= chk.cost;
        }
      }
      return;
    }
    // Vakuumstoß an dieser Stelle
    const now = performance.now();
    if (now - lastVacAt < B.VACUUM_COOLDOWN) return;
    lastVacAt = now;
    vacuumFx = { x, y, until: now + 250 };
    for (const e of enemies.slice()) {
      const dx = (e.x + e.size / 2) - x, dy = (e.y || GROUND - 20) - y;
      if (dx * dx + dy * dy <= B.VACUUM_RADIUS * B.VACUUM_RADIUS) {
        e.hp -= B.VACUUM_DMG;
        if (e.hp <= 0) kill(e);
      }
    }
  });

  function kill(e) {
    const i = enemies.indexOf(e);
    if (i !== -1) enemies.splice(i, 1);
    kills++;
    energy += e.energy || 1;
  }

  function step(now) {
    frame++;
    for (const s of spawnQueue) {
      if (now >= s.at) enemies.push(Object.assign({}, s.e, { x: W + 30 + s.e.dx, y: GROUND - 18, maxHp: s.e.hp }));
    }
    spawnQueue = spawnQueue.filter((s) => now < s.at);
    for (const e of enemies) e.x -= e.speed;
    // Companion auto-saugt
    if (!step.lastComp || now - step.lastComp >= B.COMP_INTERVAL) {
      step.lastComp = now;
      let nearest = null, nd = 1e9;
      for (const e of enemies) { const d = e.x - B.COMP_X; if (d >= 0 && d < B.COMP_RANGE && d < nd) { nd = d; nearest = e; } }
      if (nearest) {
        nearest.hp -= B.COMP_DMG;
        beam = { x1: B.COMP_X + B.COMP_SIZE, y1: GROUND - 40, x2: nearest.x, y2: nearest.y, until: now + 120 };
        if (nearest.hp <= 0) kill(nearest);
      }
    }
    // Türme feuern
    for (let i = 0; i < towers.length; i++) {
      const t = towers[i];
      if (!t) continue;
      const st = B.towerStats(t.type, t.level);
      if (now - (t.lastAt || 0) < st.interval) continue;
      let nearest = null, nd = 1e9;
      for (const e of enemies) { const d = e.x - slots[i].x; if (d >= -20 && d < st.range && d < nd) { nd = d; nearest = e; } }
      if (nearest) {
        t.lastAt = now;
        nearest.hp -= st.dmg;
        if (st.slow) nearest.slowUntil = now + 1500;
        beam = { x1: slots[i].x, y1: slots[i].y, x2: nearest.x, y2: nearest.y, until: now + 100 };
        if (nearest.hp <= 0) kill(nearest);
      }
    }
    // Gegner erreichen den Companion
    for (const e of enemies.slice()) {
      if (e.x <= B.COMP_X + B.COMP_SIZE - 6) {
        enemies.splice(enemies.indexOf(e), 1);
        hp -= 1;
        if (hp <= 0) return gameOver(false);
      }
    }
    // Welle geschafft → Bonus + nächste Welle automatisch
    if (enemies.length === 0 && spawnQueue.length === 0 && wave < mapDef.waves) {
      energy += 2 + wave;
      setTimeout(() => { if (!dead && running) nextWave(); }, 1000);
      waveBannerUntil = performance.now() + 1000;
      // verhindert Doppel-Trigger im selben Frame-Cluster
      spawnQueue = [{ e: null, at: Infinity }];
    } else if (enemies.length === 0 && spawnQueue.length === 0 && wave >= mapDef.waves && !dead) {
      return gameOver(true);
    }
  }

  function draw(now) {
    ctx.imageSmoothingEnabled = false;
    const theme = THEMES[mapDef ? mapDef.id : 1] || THEMES[1];
    ctx.fillStyle = theme[0];
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = theme[1];
    ctx.fillRect(0, GROUND, W, H - GROUND);
    ctx.fillStyle = '#7fc96b';
    ctx.fillRect(0, GROUND, W, 3);
    // Slots
    for (let i = 0; i < slots.length; i++) {
      ctx.strokeStyle = towers[i] ? '#7fc96b' : '#3a4260';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(slots[i].x - 20, slots[i].y - 20, 40, 40);
      ctx.setLineDash([]);
      if (towers[i]) {
        const t = towers[i];
        ctx.font = '24px sans-serif';
        ctx.fillText(B.TOWERS[t.type].icon, slots[i].x - 12, slots[i].y + 8);
        // Level-Pips
        ctx.fillStyle = '#ffe066';
        for (let l = 0; l < t.level; l++) ctx.fillRect(slots[i].x - 12 + l * 8, slots[i].y + 16, 6, 4);
      }
    }
    // Companion
    const bob = Math.round(Math.sin(frame / 6) * 2);
    if (sprite) ctx.drawImage(sprite, B.COMP_X, GROUND - B.COMP_SIZE + bob, B.COMP_SIZE, B.COMP_SIZE);
    // Strahl
    if (beam && now < beam.until) {
      ctx.strokeStyle = '#4fc3f7';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(beam.x1, beam.y1); ctx.lineTo(beam.x2, beam.y2); ctx.stroke();
      ctx.lineWidth = 1;
    }
    // Gegner
    for (const e of enemies) {
      ctx.font = e.size + 'px sans-serif';
      ctx.fillText(e.icon, e.x, e.y + e.size / 2);
      ctx.fillStyle = '#10131c';
      ctx.fillRect(e.x, e.y - 8, e.size, 4);
      ctx.fillStyle = e.hp < e.maxHp ? '#ff5f7a' : '#7fc96b';
      ctx.fillRect(e.x, e.y - 8, e.size * Math.max(0, e.hp / e.maxHp), 4);
    }
    if (vacuumFx && now < vacuumFx.until) {
      ctx.font = '30px sans-serif';
      ctx.fillText('🌀', vacuumFx.x - 15, vacuumFx.y + 10);
    }
    // Wave-Banner
    if (now < waveBannerUntil && wave > 0) {
      ctx.fillStyle = '#ffe066';
      ctx.font = 'bold 16px monospace';
      ctx.fillText('WELLE ' + wave + '/' + mapDef.waves, W / 2 - 50, 30);
    }
    // HUD
    const hearts = '❤️'.repeat(Math.max(0, hp)) + '🖤'.repeat(Math.max(0, (mapDef ? mapDef.companionHp : 3) - hp));
    document.getElementById('hud').textContent =
      'Karte ' + (mapDef ? mapDef.id : '?') + ' ' + (mapDef ? mapDef.name : '') + ' · Welle ' + Math.max(1, wave) + '/' + (mapDef ? mapDef.waves : '?') +
      ' · ' + hearts + ' · ⚡' + energy + ' · Kills ' + kills + (best > 0 ? ' · 🏆 Best ' + best : '');
  }

  function loop() {
    const now = performance.now();
    if (running && !dead) step(now);
    draw(now);
    if (!dead) raf = requestAnimationFrame(loop);
  }

  async function gameOver(cleared) {
    dead = true;
    running = false;
    draw(performance.now());
    const s = B.scoreFor(mapDef, { wave, kills, cleared });
    const overlay = document.getElementById('overlay');
    const text = document.getElementById('overlay-text');
    const btns = document.getElementById('overlay-buttons');
    btns.innerHTML = '';
    overlay.style.display = '';
    const isNewBest = s.score > best;
    text.textContent = cleared
      ? '🏆 Karte ' + mapDef.id + ' geschafft! Welle ' + wave + '/' + mapDef.waves + ' · ' + kills + ' Kills · Score ' + s.score + ' (+' + s.xp + ' XP)' + (isNewBest ? ' — neuer Best! 🏆' : ' · Best ' + best)
      : '💥 Game Over in Welle ' + wave + '/' + mapDef.waves + ' · Score ' + s.score + (isNewBest ? ' — neuer Best! 🏆' : ' · Best ' + best);
    try {
      const res = await OfficeBuddyApi.gameResult('battle', s.xp, s.score, { level: mapDef.id, score: s.score });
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
    mkBtn('↻ Nochmal', () => startMap(mapDef));
    if (cleared) {
      const next = B.MAPS.find((m) => m.id === mapDef.id + 1);
      if (next) mkBtn('▶ Karte ' + next.id, () => startMap(next));
    }
    mkBtn('← Kartenwahl', () => { document.getElementById('game-view').style.display = 'none'; document.getElementById('map-select').style.display = ''; renderMapSelect(); }, true);
  }

  document.getElementById('back').addEventListener('click', () => { location.href = 'games.html'; });
  document.getElementById('btn-maps').addEventListener('click', () => {
    running = false; dead = true;
    document.getElementById('game-view').style.display = 'none';
    document.getElementById('map-select').style.display = '';
    renderMapSelect();
  });
  document.getElementById('btn-abort').addEventListener('click', () => { if (!dead) gameOver(false); });

  (async () => {
    try {
      const res = await OfficeBuddyApi.getState();
      if (res && res.companion) companion = res.companion;
    } catch (e) { /* Fallback-Sprite */ }
    sprite = makeSprite();
    await renderMapSelect();
  })();
})();
