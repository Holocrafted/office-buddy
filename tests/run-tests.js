/*
 * tests/run-tests.js — 21 Node-Tests (npm test → 21/21).
 * Bereiche: state (create/tick/care/level/clamp), species (Schleim/Fuchs/Evee/Katze),
 * render (mouthForMood, 32×32-Pixel-Sprites: Palette/Zellen/Masken/Fake-Canvas),
 * burn (classify, kein Text im Ergebnis, Source-Guard),
 * sync (Whitelist-Payload, applyServerData, Client push/pull mit fetch-Stub), minigame.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const State = require('../extension/lib/state.js');
const Species = require('../extension/lib/species.js');
const Render = require('../extension/ui/render.js');
const Minigame = require('../extension/lib/minigame.js');
const Burn = require('../extension/lib/burn.js');
const Sync = require('../extension/lib/sync.js');
const Reminders = require('../extension/lib/reminders.js');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function assert(cond, msg) {
  if (!cond) throw new Error('Assertion failed: ' + msg);
}
function assertEq(actual, expected, msg) {
  if (actual !== expected) {
    throw new Error('Assertion failed: ' + msg + ' (expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual) + ')');
  }
}

/* ---------- state ---------- */

test('state: create — Defaults (Stats 100, XP 0, Level 1, Mood happy)', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  assertEq(c.name, 'Momo', 'name');
  assertEq(c.xp, 0, 'xp');
  assertEq(c.level, 1, 'level');
  assertEq(c.mood, 'happy', 'mood');
  for (const s of State.STATS) assertEq(c.stats[s], 100, 'stat ' + s);
});

test('state: tick — Decay pro Tick (× Modifikator 1.0, clamp)', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  State.tick(c, Species.getSpecies('schleim'), 2000);
  assertEq(c.stats.hydration, 92, 'hydration 100-8');
  assertEq(c.stats.focus, 94, 'focus 100-6');
  assertEq(c.stats.energy, 96, 'energy 100-4');
  assertEq(c.stats.happiness, 97, 'happiness 100-3');
  assertEq(c.mood, 'happy', 'alle > 60 → happy');
});

test('state: care — drink/break/pet ändern Stat + XP', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  c.stats.hydration = 50;
  State.care(c, 'drink', 2000);
  assertEq(c.stats.hydration, 80, 'drink +30');
  assertEq(c.xp, 10, 'drink +10 XP');
  State.care(c, 'pet', 3000);
  assertEq(c.stats.happiness, 100, 'pet +15 (clamp auf 100)');
  assertEq(c.xp, 15, 'pet +5 XP');
  State.care(c, 'break', 4000);
  assertEq(c.stats.focus, 100, 'break +30 (clamp)');
  assertEq(c.xp, 25, 'break +10 XP');
});

test('state: level — XP-Schwellen [0,50,150,300,600,1000,1500,2500,4000]', () => {
  assertEq(State.levelForXp(0), 1, 'xp 0 → level 1');
  assertEq(State.levelForXp(49), 1, 'xp 49 → level 1');
  assertEq(State.levelForXp(50), 2, 'xp 50 → level 2');
  assertEq(State.levelForXp(150), 3, 'xp 150 → level 3');
  assertEq(State.levelForXp(4000), 9, 'xp 4000 → level 9');
  assertEq(State.levelForXp(99999), 9, 'xp ∞ → level 9 (max)');
});

test('state: clamp — Stats bleiben in 0–100', () => {
  const c = State.createCompanion('Momo', 'fuchs', '#e8833a', 1000);
  c.stats.hydration = 95;
  State.care(c, 'drink', 2000);
  assertEq(c.stats.hydration, 100, 'clamp oben');
  c.stats.hydration = 2;
  State.tick(c, { decayModifier: 5 }, 3000);
  assert(c.stats.hydration >= 0, 'clamp unten (>= 0), war ' + c.stats.hydration);
  assertEq(c.stats.hydration, 0, 'clamp unten exakt 0');
});

/* ---------- species (Alpha: Schleim) ---------- */

test('species: 4 Spezies (Schleim zuerst, dann Fuchs/Evee/Katze), je 4 Farben + gültige Farbauswahl', () => {
  const list = Species.listSpecies();
  assertEq(list.length, 4, 'insgesamt 4 Spezies');
  assertEq(list.map((s) => s.id).join(','), 'schleim,fuchs,eevee,katze', 'Spezies-Reihenfolge');
  assertEq(list[0].id, 'schleim', 'schleim ist erste Spezies (Alpha-Default)');
  for (const sp of list) assertEq(sp.colors.length, 4, sp.id + ': 4 Farben');
  const slime = Species.getSpecies('schleim');
  assertEq(slime.type, 'slime', 'type slime');
  assertEq(slime.colors.length, 4, '4 Farben');
  for (const c of slime.colors) assert(Species.isValidColor('schleim', c), 'Farbe gültig: ' + c);
  assert(!Species.isValidColor('schleim', '#ff0000'), 'fremde Farbe abgelehnt');
  assert(!Species.isValidColor('unbekannt', '#5fd35f'), 'unbekannte Spezies abgelehnt');
});

test('state: Schleim — create + tick mit decayModifier 1.0', () => {
  const c = State.createCompanion('Glibber', 'schleim', '#5fd35f', 1000);
  assertEq(c.speciesId, 'schleim', 'speciesId gespeichert');
  State.tick(c, Species.getSpecies('schleim'), 2000);
  assertEq(c.stats.hydration, 92, 'decay 8 × 1.0');
  assertEq(c.mood, 'happy', 'alle Stats > 60 → happy');
});

/* ---------- render (Schleim-Gesicht) ---------- */

test('render: mouthForMood — happy → Lächeln, negative → Stirnrunzeln, sonst flach', () => {
  assertEq(Render.mouthForMood('happy').kind, 'smile', 'happy → smile');
  assert(Render.mouthForMood('happy').depth > 0, 'smile hat Tiefe');
  assertEq(Render.mouthForMood('sad').kind, 'frown', 'sad → frown');
  assertEq(Render.mouthForMood('lonely').kind, 'frown', 'lonely → frown');
  assertEq(Render.mouthForMood('thirsty').kind, 'flat', 'thirsty → flat');
  assertEq(Render.mouthForMood('screen-tired').kind, 'flat', 'screen-tired → flat');
  assertEq(Render.mouthForMood('sleepy').kind, 'flat', 'sleepy → flat');
  assertEq(Render.mouthForMood('neutral').kind, 'flat', 'neutral → flat');
  assertEq(Render.mouthForMood(undefined).kind, 'flat', 'undefined → flat');
});

test('render: pixelPalette — Outline dunkler als Fill, Glanz heller, Ink fix', () => {
  const lum = (c) => {
    if (c.charAt(0) === '#') {
      const n = parseInt(c.slice(1), 16);
      return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
    }
    const m = c.match(/rgb\((\d+),(\d+),(\d+)\)/);
    return 0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3];
  };
  const pal = Render.pixelPalette('#5fd35f');
  assertEq(pal.fill, '#5fd35f', 'fill = Farbe');
  assert(lum(pal.outline) < lum(pal.fill), 'outline dunkler als fill');
  assert(lum(pal.highlight) > lum(pal.fill), 'highlight heller als fill');
  assertEq(pal.ink, '#1c1f2a', 'ink');
});

test('render: slimeCells — 32×32-Pixel-Sprite mit Body/Augen/Glanz/Mund je Mood, Blinzeln', () => {
  const happy = Render.slimeCells('happy', false);
  const types = {};
  for (const c of happy) {
    types[c.type] = true;
    assert(c.x >= 0 && c.x < Render.GRID && c.y >= 0 && c.y < Render.GRID, 'Zelle im ' + Render.GRID + '×' + Render.GRID + '-Gitter');
  }
  assert(types.fill && types.outline && types.eye && types.glint && types.highlight && types.blush && types.shade, 'fill/outline/eye/glint/highlight/blush/shade vorhanden');
  const mouthHappy = happy.filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).sort().join(' ');
  const mouthSad = Render.slimeCells('sad', false).filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).sort().join(' ');
  assert(mouthHappy.length > 0 && mouthSad.length > 0, 'Mund-Pixel vorhanden');
  assert(mouthHappy !== mouthSad, 'smile ≠ frown Pixel');
  const blink = Render.slimeCells('happy', true);
  assertEq(blink.filter((c) => c.type === 'eye').length, 0, 'blink: keine offenen Augen');
});

test('render: drawCompanion zeichnet harte Pixel (fillRect) mit Fake-Canvas, Smoothing aus', () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k === 'imageSmoothingEnabled' ? t[k] : (...a) => { calls.push(k); }),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const canvas = { width: 128, height: 128, getContext: () => ctx };
  Render.drawCompanion(canvas, { speciesId: 'schleim', color: '#5fd35f', mood: 'happy', frame: 2 });
  assert(calls.filter((c) => c === 'fillRect').length > 50, 'viele Pixel via fillRect, war: ' + calls.filter((c) => c === 'fillRect').length);
  assertEq(ctx.imageSmoothingEnabled, false, 'imageSmoothingEnabled=false');
  assert(calls.indexOf('clearRect') !== -1, 'clearRect aufgerufen');
});

test('render: Tier-Sprite-Masken (fuchs/eevee/katze) valide 32×32 mit Augen + Mood-Mund + Blinzeln', () => {
  for (const id of ['fuchs', 'eevee', 'katze']) {
    const cells = Render.spriteCells(id, 'happy', false);
    assert(cells && cells.length > 100, id + ': Zellen vorhanden');
    const types = {};
    for (const c of cells) {
      types[c.type] = true;
      assert(c.x >= 0 && c.x < Render.GRID && c.y >= 0 && c.y < Render.GRID, id + ': Zelle im Gitter');
    }
    assert(types.outline && types.fill && types.eye && types.mouth, id + ': outline/fill/eye/mouth vorhanden');
    assert(types.shade, id + ': shade (Boden) vorhanden');
    const mHappy = Render.spriteCells(id, 'happy', false).filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).sort().join(' ');
    const mSad = Render.spriteCells(id, 'sad', false).filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).sort().join(' ');
    assert(mHappy.length > 0 && mHappy !== mSad, id + ': smile ≠ frown');
    assertEq(Render.spriteCells(id, 'happy', true).filter((c) => c.type === 'eye').length, 0, id + ': blink schließt Augen');
    const w0 = Render.spriteCells(id, 'happy', false, 'walk', 0).filter((c) => c.leg).map((c) => c.x).join(',');
    const w2 = Render.spriteCells(id, 'happy', false, 'walk', 2).filter((c) => c.leg).map((c) => c.x).join(',');
    assert(w0 !== w2, id + ': walk-Animation versetzt Beine (frame 0 vs 2)');
  }
});

test('render: drawCompanion zeichnet Fuchs als Pixel-Sprite (Fake-Canvas)', () => {
  const calls = [];
  const ctx = new Proxy({}, {
    get: (t, k) => (k === 'imageSmoothingEnabled' ? t[k] : (...a) => { calls.push(k); }),
    set: (t, k, v) => { t[k] = v; return true; },
  });
  const canvas = { width: 128, height: 128, getContext: () => ctx };
  Render.drawCompanion(canvas, { speciesId: 'fuchs', color: '#e8833a', mood: 'happy', frame: 0 });
  assert(calls.filter((c) => c === 'fillRect').length > 100, 'viele Pixel, war: ' + calls.filter((c) => c === 'fillRect').length);
  assertEq(ctx.imageSmoothingEnabled, false, 'Smoothing aus');
});

/* ---------- reminders (Trinken/Pause-Erinnerungen) ---------- */

test('reminders: setupReminders legt drink(60min)/break(90min)-Alarme an; Alarm -> Notification; Klick -> Popup', () => {
  const created = [];
  const notifications = [];
  const clickListeners = [];
  let fired = null;
  const alarmsApi = {
    create: (name, opts) => created.push({ name, opts }),
    onAlarm: { addListener: (fn) => { fired = fn; } },
  };
  const notificationsApi = {
    create: (id, opts) => notifications.push({ id, opts }),
    onClicked: { addListener: (fn) => clickListeners.push(fn) },
  };
  let popupOpened = false;
  const actionApi = { openPopup: () => { popupOpened = true; } };
  Reminders.setupReminders(alarmsApi, notificationsApi, actionApi, undefined);
  assert(created.some((a) => a.name === 'reminder:drink' && a.opts.periodInMinutes === 60), 'drink-Alarm 60 min');
  assert(created.some((a) => a.name === 'reminder:break' && a.opts.periodInMinutes === 90), 'break-Alarm 90 min');
  fired({ name: 'reminder:drink' });
  assertEq(notifications.length, 1, 'eine Notification bei Alarm');
  assertEq(notifications[0].opts.title, 'Wasser trinken!', 'Titel deutsch');
  assert(clickListeners.length > 0, 'onClicked registriert');
  clickListeners[0]('x');
  assert(popupOpened, 'Klick auf Notification öffnet Popup');
  fired({ name: 'reminder:break' });
  assertEq(notifications[1].opts.title, 'Bildschirmpause!', 'break-Notification');
});

/* ---------- burn ---------- */

test('burn: classify — deutsche Keyword-Heuristik liefert Mood', () => {
  assertEq(Burn.classifyMood('Ich bin total gestresst wegen der Deadline morgen'), 'stressed', 'stressed');
  assertEq(Burn.classifyMood('Heute fühle ich mich traurig und einsam'), 'sad', 'sad');
  assertEq(Burn.classifyMood('Das ist doch alles Mist und ich bin so genervt'), 'angry', 'angry');
  assertEq(Burn.classifyMood('Ich habe solche Sorgen und Angst vor der Prüfung'), 'anxious', 'anxious');
  assertEq(Burn.classifyMood('Hallo Welt'), 'neutral', 'neutral default');
});

test('burn: Ergebnis enthält NIEMALS den Eingabetext', () => {
  const secret = 'geheimer text 987654321';
  const session = Burn.createBurnSession(secret + ' gestresst');
  const serialized = JSON.stringify(session);
  assert(serialized.indexOf(secret) === -1, 'Text darf nicht im Ergebnis vorkommen');
  assert(serialized.indexOf('987654321') === -1, 'Text-Teile dürfen nicht im Ergebnis vorkommen');
  assert(Burn.MOODS.indexOf(session.mood) !== -1, 'mood valide');
  assert(session.reaction && typeof session.reaction.anim === 'string', 'reaction.anim vorhanden');
  assert(typeof session.reaction.line === 'string', 'reaction.line vorhanden');
});

test('burn: Source-Guard — burn.js enthält keinen Storage-/Netzwerkzugriff', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'extension', 'lib', 'burn.js'), 'utf8');
  const forbidden = ['chrome.storage', 'localStorage', 'sessionStorage', 'fetch(', 'XMLHttpRequest', 'navigator.sendBeacon', 'WebSocket', 'indexedDB'];
  for (const f of forbidden) {
    assert(src.indexOf(f) === -1, 'burn.js darf "' + f + '" nicht enthalten');
  }
});

/* ---------- sync ---------- */

test('sync: buildSyncPayload — nur whitelistete Keys verlassen das Gerät', () => {
  const payload = {
    name: 'Momo', speciesId: 'fuchs', color: '#e8833a', level: 3, xp: 150,
    stats: { hydration: 80, focus: 90, energy: 70, happiness: 60 },
    mood: 'happy', moodLog: [{ mood: 'sad' }], burnText: 'VERBOTEN', ics: 'VERBOTEN', reminders: 'VERBOTEN',
  };
  const out = Sync.buildSyncPayload(payload);
  assertEq(Object.keys(out).sort().join(','), Sync.SYNC_WHITELIST.slice().sort().join(','), 'nur whitelistete Keys');
  assertEq(out.name, 'Momo', 'name durchgereicht');
  assert(out.mood === undefined && out.moodLog === undefined && out.burnText === undefined && out.ics === undefined, 'mood/moodLog/burn/ics geblockt');
});

test('sync: applyServerData adoptiert Web-Companion bzw. merged (Server authoritative)', () => {
  const adopted = Sync.applyServerData(null, { name: 'WebBuddy', speciesId: 'katze', color: '#9aa3b8', level: 3, xp: 150, stats: { hydration: 80, focus: 90, energy: 70, happiness: 60 } }, 1000);
  assertEq(adopted.name, 'WebBuddy', 'adoptierter Name');
  assertEq(adopted.speciesId, 'katze', 'speciesId');
  assertEq(adopted.stats.hydration, 80, 'Stats übernommen');
  assertEq(adopted.createdAt, 1000, 'createdAt gesetzt');
  const local = { name: 'Alt', speciesId: 'schleim', color: '#5fd35f', xp: 0, level: 1, stats: { hydration: 100, focus: 100, energy: 100, happiness: 100 }, mood: 'happy', createdAt: 1, updatedAt: 1 };
  const merged = Sync.applyServerData(local, { name: 'Neu', xp: 10 }, 2000);
  assertEq(merged.name, 'Neu', 'Server gewinnt bei Name');
  assertEq(merged.xp, 10, 'xp gemerged');
  assertEq(merged.color, '#5fd35f', 'unberührte Felder bleiben lokal');
  assertEq(merged.updatedAt, 2000, 'updatedAt aktualisiert');
  assertEq(Sync.applyServerData(null, null, 1), null, 'null data -> null');
});

test('sync: Client push/pull mit fetch-Stub (Bearer, Whitelist-Body, since-Param, trailing slash)', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url: String(url), opts });
    if (opts && opts.method === 'POST') return { ok: true, status: 200, json: async () => ({ ok: true, updatedAt: 42 }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, changed: true, updatedAt: 42, data: { name: 'X' } }) };
  };
  const client = Sync.createSyncClient({ serverUrl: 'https://ob.example.com/', getDeviceToken: async () => 'tok123', fetchImpl });
  const p = await client.push({ name: 'Momo', speciesId: 'fuchs', color: '#e8833a', mood: 'happy', burnText: 'x' });
  assertEq(p.ok, true, 'push ok');
  assertEq(p.updatedAt, 42, 'updatedAt vom Server');
  assertEq(calls[0].url, 'https://ob.example.com/api/sync', 'URL ohne trailing slash');
  assertEq(calls[0].opts.headers.Authorization, 'Bearer tok123', 'Bearer-Header');
  assert(JSON.parse(calls[0].opts.body).mood === undefined, 'mood nicht im Body');
  const g = await client.pull(7);
  assertEq(g.changed, true, 'pull changed');
  assertEq(g.data.name, 'X', 'Daten vom Server');
  assert(calls[1].url.indexOf('/api/sync?since=7') !== -1, 'since-Param');
  const noCfg = Sync.createSyncClient({ serverUrl: '', getDeviceToken: async () => 't', fetchImpl });
  const r = await noCfg.push({ name: 'x' });
  assertEq(r.ok, false, 'ohne serverUrl kein Push');
  assertEq(r.reason, 'not configured', 'Grund');
});

/* ---------- minigame ---------- */

test('minigame: Scoring — Σ max(0, 1200 − ms), XP = round(Score/100)', () => {
  assertEq(Minigame.scoreRound(200), 1000, '200 ms → 1000 Punkte');
  assertEq(Minigame.scoreRound(1200), 0, '1200 ms → 0 Punkte');
  assertEq(Minigame.scoreRound(2000), 0, '2000 ms → clamp 0');
  const res = Minigame.finalize([1000, 1000, 1000, 1000, 1000]);
  assertEq(res.rounds, 5, '5 Runden');
  assertEq(res.score, 5000, 'Score 5000');
  assertEq(res.xp, 50, 'XP = round(5000/100) = 50');
});

/* ---------- Runner ---------- */

(async () => {
  let passed = 0;
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log('  ✓ ' + t.name);
    } catch (e) {
      failures.push({ name: t.name, error: e.message });
      console.log('  ✗ ' + t.name + ' — ' + e.message);
    }
  }
  console.log('');
  console.log(passed + '/' + tests.length + ' Tests bestanden');
  if (failures.length > 0) process.exit(1);
})();
