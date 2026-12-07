/*
 * tests/run-tests.js — Node-Tests (npm test).
 * Bereiche: state v2 (create/tick/care/canCare/careUser/level/levelTitle/animFor/clamp),
 * species (Schleim/Fuchs/Evee/Katze), render v3 (mouthForMood, Palette, 32×32-Sprites,
 * Animationszustände idle/happy/sleep/sit/eat/pet/walk, Fake-Canvas), calendar (ICS-Parser,
 * manuelle Termine, upcoming), burn (classify, kein Text im Ergebnis, Source-Guard),
 * sync (Whitelist-Payload 7 Keys, applyServerData, Client push/pull mit fetch-Stub), minigame.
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
const Calendar = require('../extension/lib/calendar.js');
const GameRun = require('../extension/lib/gamerun.js');
const Battle = require('../extension/lib/battle.js');
const Farm = require('../extension/lib/farm.js');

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

test('state: create — Defaults (Companion-Stats 100, XP 0, Level 1, Mood happy) + User-Stats getrennt', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  assertEq(c.name, 'Momo', 'name');
  assertEq(c.xp, 0, 'xp');
  assertEq(c.level, 1, 'level');
  assertEq(c.mood, 'happy', 'mood');
  for (const s of State.STATS_COMPANION) assertEq(c.stats[s], 100, 'stat ' + s);
  assertEq(c.stats.hydration, undefined, 'User-Stats NICHT im Companion');
  const us = State.createUserStats(1000);
  for (const s of State.STATS_USER) assertEq(us[s], 100, 'userStat ' + s);
  assertEq(us.updatedAt, 1000, 'userStats.updatedAt');
});

test('state: tick — Companion-Decay pro Tick (× Modifikator 1.0, clamp); tickUser für User-Stats', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  State.tick(c, Species.getSpecies('schleim'), 2000);
  assertEq(c.stats.hunger, 95, 'hunger 100-5');
  assertEq(c.stats.happiness, 97, 'happiness 100-3');
  assertEq(c.mood, 'happy', 'alle > 60 → happy');
  const us = State.createUserStats(2000);
  State.tickUser(us, 3000);
  assertEq(us.hydration, 94, 'hydration 100-6');
  assertEq(us.focus, 96, 'focus 100-4');
});

test('state: care — feed/pet (Companion) ändern Stat + XP + lastCare(anim); careUser — drink/break (User-Stats)', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  const us = State.createUserStats(1000);
  c.stats.hunger = 50;
  State.care(c, 'feed', 2000);
  assertEq(c.stats.hunger, 80, 'feed +30');
  assertEq(c.xp, 10, 'feed +10 XP');
  assertEq(c.lastCare.anim, 'eat', 'lastCare.anim = eat');
  assertEq(c.lastCare.at, 2000, 'lastCare.at');
  State.care(c, 'pet', 3000);
  assertEq(c.stats.happiness, 100, 'pet +15 (clamp auf 100)');
  assertEq(c.xp, 15, 'pet +5 XP');
  assertEq(c.lastCare.anim, 'pet', 'lastCare.anim = pet');
  State.careUser(us, c, 'drink', 4000);
  assertEq(us.hydration, 100, 'drink clamp 100 (start 100)');
  assertEq(c.xp, 20, 'drink gibt Companion +5 XP');
  us.hydration = 40;
  State.careUser(us, c, 'drink', 5000);
  assertEq(us.hydration, 70, 'drink +30 auf User-Stat');
  State.careUser(us, c, 'break', 6000);
  assertEq(us.focus, 100, 'break +30 clamp');
  assertEq(c.xp, 30, 'break +5 XP');
});

test('state: canCare — Stat voll blockiert, Cooldown greift, danach wieder ok', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  assertEq(State.canCare(c, 'feed', 2000).ok, false, 'hunger 100 → full');
  assertEq(State.canCare(c, 'feed', 2000).reason, 'full', 'Grund full');
  c.stats.hunger = 50;
  assertEq(State.canCare(c, 'feed', 2000).ok, true, 'hunger 50 → ok');
  c.stats.happiness = 50; // sonst greift zuerst "full" (pet-Stat)
  State.care(c, 'pet', 2000);
  const cd = State.canCare(c, 'pet', 3000);
  assertEq(cd.ok, false, 'pet innerhalb 5 s → cooldown');
  assertEq(cd.reason, 'cooldown', 'Grund cooldown');
  assert(cd.retryAt === 7000, 'retryAt = 2000+5000');
  assertEq(State.canCare(c, 'pet', 7000).ok, true, 'nach Cooldown ok');
  assertEq(State.canCare(c, 'kuscheln', 2000).ok, false, 'unbekannte Aktion abgelehnt');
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
  c.stats.hunger = 95;
  State.care(c, 'feed', 2000);
  assertEq(c.stats.hunger, 100, 'clamp oben');
  c.stats.hunger = 2;
  State.tick(c, { decayModifier: 5 }, 3000);
  assert(c.stats.hunger >= 0, 'clamp unten (>= 0), war ' + c.stats.hunger);
  assertEq(c.stats.hunger, 0, 'clamp unten exakt 0');
});

test('state: levelTitle — sinnvolle Namen pro Level, geclampt', () => {
  assertEq(State.levelTitle(1), 'Frischling', 'Level 1');
  assertEq(State.levelTitle(3), 'Kuschelprofi', 'Level 3');
  assertEq(State.levelTitle(9), 'Unsterblich', 'Level 9');
  assertEq(State.levelTitle(99), 'Unsterblich', 'Level > 9 geclampt');
  assertEq(State.levelTitle(0), 'Frischling', 'Level 0 geclampt');
});

test('state: animFor — Care-Anim kurz nach Aktion, nachts sleep, happy → happy, niedrig → sit, sonst idle', () => {
  const c = State.createCompanion('Momo', 'schleim', '#5fd35f', 1000);
  const day = new Date(2026, 0, 15, 12, 0, 0).getTime(); // 12:00 lokal
  const night = new Date(2026, 0, 15, 23, 30, 0).getTime(); // 23:30 lokal
  assertEq(State.animFor(c, day), 'happy', 'mood happy → happy');
  assertEq(State.animFor(c, night), 'sleep', '23:30 → sleep');
  State.care(c, 'feed', day);
  assertEq(State.animFor(c, day + 1000), 'eat', 'kurz nach feed → eat');
  assertEq(State.animFor(c, day + State.CARE_ANIM_MS), 'happy', 'nach Care-Anim wieder normal');
  c.lastCare = null; // Care-Anim abgelaufen
  c.mood = 'hungry';
  c.stats.hunger = 20;
  assertEq(State.animFor(c, day), 'sit', 'niedriger Stat → sit');
  c.stats.hunger = 80;
  assertEq(State.animFor(c, day), 'idle', 'sonst idle');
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
  assertEq(c.stats.hunger, 95, 'decay 5 × 1.0');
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
  assertEq(pal.eye, '#1c1f2a', 'eye = ink (sichtbar!)');
  assertEq(pal.mouth, '#1c1f2a', 'mouth = ink');
  assertEq(pal.heart, '#ff5f7a', 'heart');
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

test('render: Animationszustände — sleep (Augen zu), pet (Herzchen + rote Backen), eat (offener Mund, Kauen), sit (Squash)', () => {
  for (const id of ['fuchs', 'eevee', 'katze']) {
    const sleep = Render.spriteCells(id, 'happy', false, 'sleep', 0);
    assertEq(sleep.filter((c) => c.type === 'eye').length, 0, id + ': sleep schließt Augen');
    const pet = Render.spriteCells(id, 'happy', false, 'pet', 0);
    assert(pet.some((c) => c.type === 'heart'), id + ': pet zeigt Herzchen');
    assert(pet.some((c) => c.type === 'blush') === false, id + ': pet färbt Backen rot (kein blush mehr)');
    const petLift = Render.spriteCells(id, 'happy', false, 'pet', 4);
    const sum = (cells) => cells.filter((c) => c.type === 'heart').reduce((s, c) => s + c.y, 0);
    assert(sum(petLift) < sum(pet), id + ': Herzchen schwebt hoch (frame 0 vs 4)');
    const eat0 = Render.spriteCells(id, 'happy', false, 'eat', 0);
    const eat4 = Render.spriteCells(id, 'happy', false, 'eat', 4);
    const m0 = eat0.filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).sort().join(' ');
    const m4 = eat4.filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).sort().join(' ');
    assert(m0.length > 0 && m0 !== m4, id + ': eat kaut (Mund frame 0 ≠ frame 4, offen = Kreis)');
    const idle = Render.spriteCells(id, 'happy', false, 'idle', 0);
    const sat = Render.squashCells(idle);
    const maxYIdle = Math.max.apply(null, idle.map((c) => c.y));
    const minYSat = Math.min.apply(null, sat.map((c) => c.y));
    const minYIdle = Math.min.apply(null, idle.map((c) => c.y));
    assertEq(Math.max.apply(null, sat.map((c) => c.y)), maxYIdle, id + ': sit behält Boden');
    assert(minYSat > minYIdle, id + ': sit squasht nach unten (minY ' + minYIdle + ' → ' + minYSat + ')');
  }
  // Schleim unterstützt dieselben Zustände
  const slSleep = Render.slimeCells('happy', false, 'sleep', 0);
  assertEq(slSleep.filter((c) => c.type === 'eye').length, 0, 'schleim: sleep schließt Augen');
  const slPet = Render.slimeCells('happy', false, 'pet', 0);
  assert(slPet.some((c) => c.type === 'heart'), 'schleim: pet zeigt Herzchen');
  const slEat0 = Render.slimeCells('happy', false, 'eat', 0).filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).join(' ');
  const slEat4 = Render.slimeCells('happy', false, 'eat', 4).filter((c) => c.type === 'mouth').map((c) => c.x + ',' + c.y).join(' ');
  assert(slEat0 !== slEat4, 'schleim: eat kaut (frame 0 ≠ 4)');
  assertEq(Render.ANIMS.join(','), 'idle,happy,sleep,sit,eat,pet,walk', 'ANIMS exportiert');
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
  // onClicked wird NICHT mehr pro setup registriert (einmalig global in background.js)
  assertEq(clickListeners.length, 0, 'kein onClicked mehr in setupReminders (global in background)');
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

test('sync: buildSyncPayload — nur whitelistete Keys (7 inkl. userStats) verlassen das Gerät', () => {
  const payload = {
    name: 'Momo', speciesId: 'fuchs', color: '#e8833a', level: 3, xp: 150,
    stats: { hunger: 80, happiness: 60 },
    userStats: { hydration: 90, focus: 70 },
    mood: 'happy', moodLog: [{ mood: 'sad' }], burnText: 'VERBOTEN', ics: 'VERBOTEN', calendar: 'VERBOTEN', reminders: 'VERBOTEN',
  };
  const out = Sync.buildSyncPayload(payload);
  assertEq(Sync.SYNC_WHITELIST.length, 7, 'Whitelist hat 7 Keys');
  assertEq(Object.keys(out).sort().join(','), Sync.SYNC_WHITELIST.slice().sort().join(','), 'nur whitelistete Keys');
  assertEq(out.name, 'Momo', 'name durchgereicht');
  assertEq(out.userStats.hydration, 90, 'userStats durchgereicht');
  assert(out.mood === undefined && out.moodLog === undefined && out.burnText === undefined && out.ics === undefined && out.calendar === undefined, 'mood/moodLog/burn/ics/calendar geblockt');
});

test('sync: applyServerData adoptiert Web-Companion (Stats v2) bzw. merged (Server authoritative)', () => {
  const adopted = Sync.applyServerData(null, { name: 'WebBuddy', speciesId: 'katze', color: '#9aa3b8', level: 3, xp: 150, stats: { hunger: 80, happiness: 60 }, userStats: { hydration: 50, focus: 40 } }, 1000);
  assertEq(adopted.name, 'WebBuddy', 'adoptierter Name');
  assertEq(adopted.speciesId, 'katze', 'speciesId');
  assertEq(adopted.stats.hunger, 80, 'Stats v2 übernommen');
  assertEq(adopted.userStats.hydration, 50, 'userStats übernommen');
  assertEq(adopted.createdAt, 1000, 'createdAt gesetzt');
  const local = { name: 'Alt', speciesId: 'schleim', color: '#5fd35f', xp: 0, level: 1, stats: { hunger: 100, happiness: 100 }, mood: 'happy', createdAt: 1, updatedAt: 1 };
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

/* ---------- calendar (lokaler Kalender, ICS-Parser) ---------- */

test('calendar: parseICS — VEVENTs mit UTC/floating/DATE, Entfalten, Unescape, CANCELLED übersprungen', () => {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:meeting-1@example.com',
    'SUMMARY:Team-Meeting\\, weekly',
    'DTSTART:20260131T140000Z',
    'DTEND:20260131T150000Z',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:lokal-2@example.com',
    'SUMMARY:Zahnarzt',
    'DTSTART;TZID=Europe/Berlin:20260201T090000',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:ganztag-3@example.com',
    'SUMMARY:Urlaub',
    'DTSTART;VALUE=DATE:20260205',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:abgesagt-4@example.com',
    'SUMMARY:Entfällt',
    'STATUS:CANCELLED',
    'DTSTART:20260206T100000Z',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:gefaltet-5@example.com',
    'SUMMARY:Langer Titel der sich über zwei',
    '  Zeilen faltet',
    'DTSTART:20260207T100000Z',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const events = Calendar.parseICS(ics, 'remote');
  assertEq(events.length, 4, '4 Events (CANCELLED übersprungen), war ' + events.length);
  const m = events.find((e) => e.uid === 'meeting-1@example.com');
  assertEq(m.summary, 'Team-Meeting, weekly', 'Unescape \\,');
  assertEq(m.start, Date.UTC(2026, 0, 31, 14, 0, 0), 'UTC-Datum');
  assertEq(m.end, Date.UTC(2026, 0, 31, 15, 0, 0), 'DTEND');
  const l = events.find((e) => e.uid === 'lokal-2@example.com');
  assertEq(l.start, new Date(2026, 1, 1, 9, 0, 0).getTime(), 'floating → lokal');
  const g = events.find((e) => e.uid === 'ganztag-3@example.com');
  assertEq(g.allDay, true, 'VALUE=DATE → allDay');
  assertEq(g.start, new Date(2026, 1, 5).getTime(), 'Datum-only → lokaler Mitternacht');
  const f = events.find((e) => e.uid === 'gefaltet-5@example.com');
  assertEq(f.summary, 'Langer Titel der sich über zwei Zeilen faltet', 'Zeilenentfaltung');
  assert(events.every((e) => e.source === 'remote'), 'source gesetzt');
});

test('calendar: addManual/removeManual + upcoming (Horizon, laufende Events) + todayEvents + mergeEvents (Duplikate weg)', () => {
  const now = new Date(2026, 0, 15, 12, 0, 0).getTime();
  let manual = Calendar.addManual([], { summary: 'Meeting', start: now + 10 * 60000, end: now + 40 * 60000 }, now);
  assertEq(manual.length, 1, 'hinzugefügt');
  assertEq(manual[0].source, 'manual', 'source manual');
  manual = Calendar.addManual(manual, { summary: 'Ohne Start' }, now);
  assertEq(manual.length, 1, 'ohne gültigen Start wird nichts hinzugefügt');
  const soon = manual[0];
  const past = { uid: 'past', summary: 'Vergangen', start: now - 3600000, end: now - 1800000, source: 'manual' };
  const running = { uid: 'run', summary: 'Läuft', start: now - 600000, end: now + 600000, source: 'manual' };
  const far = { uid: 'far', summary: 'Morgen', start: now + 26 * 3600000, source: 'manual' };
  const up = Calendar.upcoming([past, running, soon, far], now, 30 * 60000);
  assertEq(up.length, 2, 'upcoming(30min): nur laufend + bald, nicht past/far');
  assertEq(up.map((e) => e.uid).join(','), 'run,' + soon.uid, 'sortiert nach start');
  const today = Calendar.todayEvents([past, running, soon, far], now);
  assertEq(today.map((e) => e.uid).join(','), 'past,run,' + soon.uid, 'today: alle heutigen (far ist morgen)');
  const merged = Calendar.mergeEvents([soon], [Object.assign({}, soon)], [running]);
  assertEq(merged.length, 2, 'mergeEvents dedupliziert nach uid');
  const removed = Calendar.removeManual(manual, soon.uid);
  assertEq(removed.length, 0, 'removeManual entfernt');
  assertEq(Calendar.fmtTime(now), '12:00', 'fmtTime');
});

/* ---------- UI: Mobile/Viewport-Guard ---------- */

test('ui: alle Extension-Seiten (ui/*.html) haben viewport + theme-color (Mobile/Popup)', () => {
  const dir = path.join(__dirname, '..', 'extension', 'ui');
  const pages = fs.readdirSync(dir).filter((f) => f.endsWith('.html'));
  assert(pages.length >= 6, 'mindestens 6 UI-Seiten, gefunden: ' + pages.join(','));
  assert(pages.indexOf('sprites.html') === -1, 'sprites.html wurde ins Admin-Panel verschoben (server/web/admin/sprites.html)');
  for (const f of pages) {
    const html = fs.readFileSync(path.join(dir, f), 'utf8');
    assert(/<meta name="viewport" content="width=device-width/.test(html), f + ': viewport-Meta fehlt');
    assert(/<meta name="theme-color"/.test(html), f + ': theme-color fehlt');
  }
});

test('ui: Admin-Panel + Sozial-Seite (server/web) haben viewport + theme-color', () => {
  const web = path.join(__dirname, '..', 'server', 'web');
  for (const f of ['admin.html', path.join('admin', 'sprites.html'), 'social.html']) {
    const html = fs.readFileSync(path.join(web, f), 'utf8');
    assert(/<meta name="viewport" content="width=device-width/.test(html), f + ': viewport-Meta fehlt');
    assert(/<meta name="theme-color"/.test(html), f + ': theme-color fehlt');
  }
  const adminJs = fs.readFileSync(path.join(web, 'admin.js'), 'utf8');
  assert(adminJs.indexOf('/api/admin/overview') !== -1, 'admin.js spricht /api/admin/overview an');
  assert(adminJs.indexOf('/api/admin/invitations') !== -1, 'admin.js verwaltet Einladungen');
  const adminHtml = fs.readFileSync(path.join(web, 'admin.html'), 'utf8');
  assert(adminHtml.indexOf('/admin/sprites.html') !== -1, 'admin.html einbettet die Sprite-Debug-Seite');
});

test('ui: Web-Dashboard (server/web) ist PWA/mobile-ready (viewport, manifest, sw, icons)', () => {
  const web = path.join(__dirname, '..', 'server', 'web');
  for (const f of ['index.html', 'verbinden.html']) {
    const html = fs.readFileSync(path.join(web, f), 'utf8');
    assert(/<meta name="viewport" content="width=device-width/.test(html), f + ': viewport-Meta fehlt');
    assert(/<meta name="theme-color"/.test(html), f + ': theme-color fehlt');
  }
  const index = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  assert(/rel="manifest"/.test(index), 'index.html: manifest-Link fehlt');
  const man = JSON.parse(fs.readFileSync(path.join(web, 'manifest.webmanifest'), 'utf8'));
  assertEq(man.display, 'standalone', 'manifest: display standalone');
  assertEq(man.theme_color, '#14161f', 'manifest: theme_color');
  for (const icon of man.icons) {
    assert(fs.existsSync(path.join(web, icon.src.replace(/^\//, ''))), 'icon fehlt: ' + icon.src);
  }
  assert(fs.existsSync(path.join(web, 'sw.js')), 'sw.js fehlt');
  const sw = fs.readFileSync(path.join(web, 'sw.js'), 'utf8');
  assert(sw.indexOf('/api/') !== -1, 'sw.js: API-Pfade müssen network-only sein');
});

test('ui: E2E-Chat + Pinnwand verdrahtet (e2e.js geladen, Chat-/Board-Routen im Server)', () => {
  const web = path.join(__dirname, '..', 'server', 'web');
  assert(fs.existsSync(path.join(web, 'e2e.js')), 'server/web/e2e.js fehlt');
  const e2e = fs.readFileSync(path.join(web, 'e2e.js'), 'utf8');
  assert(e2e.indexOf('ECDH') !== -1 && e2e.indexOf('AES-GCM') !== -1, 'e2e.js: ECDH + AES-GCM fehlen');
  const social = fs.readFileSync(path.join(web, 'social.html'), 'utf8');
  assert(social.indexOf('/e2e.js') !== -1, 'social.html lädt /e2e.js nicht');
  const idx = fs.readFileSync(path.join(__dirname, '..', 'server', 'index.js'), 'utf8');
  assert(idx.indexOf('/api/chat/send') !== -1 && idx.indexOf('/api/chat/stream') !== -1, 'Chat-Routen fehlen');
  assert(idx.indexOf('/api/chat/keys') !== -1, 'Key-Routen fehlen');
  assert(idx.indexOf('/api/social/board') !== -1, 'Board-Routen fehlen');
  assert(idx.indexOf('peer offline') !== -1, 'offline → 409 fehlt');
});

test('ui: sw.js hat versionierten Cache (VERSION -> Cache-Name) + network-first für die Shell', () => {
  // sonst serviert ein aktiver alter SW ewig die alten Assets (Cache-Name ändert sich nie)
  const sw = fs.readFileSync(path.join(__dirname, '..', 'server', 'web', 'sw.js'), 'utf8');
  assert(/const VERSION = '\d+\.\d+\.\d+'/.test(sw), 'sw.js: const VERSION = x.y.z fehlt');
  assert(sw.indexOf("'office-buddy-' + VERSION") !== -1, 'sw.js: Cache-Name muss aus VERSION gebaut werden');
  assert(sw.indexOf('function networkFirst') !== -1, 'sw.js: networkFirst-Strategie für die Shell fehlt');
  assert(/SHELL_SET[\s\S]*networkFirst/.test(sw), 'sw.js: Shell-Assets (.html/.css/.js) müssen network-first sein');
});

/* ---------- minigames: gamerun v3 (6 deterministische GD-Level, Blöcke/Gravitation/Flug, Fairness, Playability) ---------- */

test('gamerun v3: 6 Level, aufsteigend (Speed/Länge/Sterne/Dauer 45-120s/Features)', () => {
  assertEq(GameRun.LEVELS.length, 6, 'genau 6 Level');
  const L = GameRun.LEVELS;
  for (let i = 1; i < L.length; i++) {
    assert(L[i - 1].speed < L[i].speed, 'Speed steigt (L' + L[i].id + ')');
    assert(L[i - 1].length < L[i].length, 'Länge steigt (L' + L[i].id + ')');
    assertEq(L[i].stars, i + 1, 'Sterne steigen');
  }
  for (const def of L) {
    const dur = def.length / def.speed / 60;
    assert(dur >= 40 && dur <= 125, 'L' + def.id + ' Dauer im Rahmen 45-120s (' + dur.toFixed(0) + 's)');
  }
  assert(L[4].length / L[4].speed / 60 >= 95, 'L5 ~100s');
  assert(L[5].length / L[5].speed / 60 >= 115, 'L6 ~120s (2 Minuten)');
  assert(!L[0].features.platforms && !L[0].features.doubleJump, 'L1 pur');
  assert(L[1].features.platforms && !L[1].features.doubleJump, 'L2 +Blöcke/Lücken');
  assert(L[2].features.doubleJump && L[2].features.coins && !L[2].features.moving, 'L3 +Doppelsprung +Coins');
  assert(L[3].features.moving && !L[3].features.gravity && !L[3].features.fly, 'L4 +bewegt');
  assert(L[4].features.gravity && !L[4].features.fly, 'L5 +Gravitation');
  assert(L[5].features.gravity && L[5].features.fly, 'L6 +Flug');
  assert(new Set(L.map((l) => l.seed)).size === 6, 'eigene Seeds pro Level');
});

test('gamerun v3: Level sind deterministisch — gleicher Seed = identisches Layout, anderer Seed !=', () => {
  for (const def of GameRun.LEVELS) {
    const a = JSON.stringify(GameRun.generateLevel(def));
    const b = JSON.stringify(GameRun.generateLevel(def));
    assertEq(a, b, 'L' + def.id + ' deterministisch');
    const other = JSON.stringify(GameRun.generateLevel(Object.assign({}, def, { seed: def.seed + 1 })));
    assert(a !== other, 'L' + def.id + ' anderer Seed -> anderes Layout');
  }
});

test('gamerun v3: Level-Inhalt — Blöcke, Lücken, Orbs je nach Feature', () => {
  for (const def of GameRun.LEVELS) {
    const lvl = GameRun.generateLevel(def);
    assert(lvl.obstacles.length >= 5, 'L' + def.id + ' hat genug Hindernisse (' + lvl.obstacles.length + ')');
    if (def.features.platforms) assert(lvl.platforms.length >= 3, 'L' + def.id + ' hat Blöcke (' + lvl.platforms.length + ')');
    if (def.features.gravity) assert(lvl.orbs.filter((o) => o.kind === 'gravity').length >= 2, 'L' + def.id + ' hat Gravitations-Orbs');
    if (def.features.fly) assert(lvl.orbs.some((o) => o.kind === 'fly'), 'L' + def.id + ' hat Flug-Orb');
  }
});

test('gamerun v3: FAIRNESS — checkLevel + jedes Hindernis per isPassable schaffbar', () => {
  for (const def of GameRun.LEVELS) {
    const lvl = GameRun.generateLevel(def);
    const chk = GameRun.checkLevel(lvl, def);
    assert(chk.ok, 'L' + def.id + ' checkLevel fair: ' + (chk.reason || ''));
    let prev = null;
    for (const ob of lvl.obstacles) {
      const c = GameRun.isPassable(prev, ob, def);
      assert(c.ok, 'L' + def.id + ' Hindernis ' + ob.type + ' @' + Math.round(ob.x) + ' fair: ' + (c.reason || ''));
      prev = ob;
    }
  }
});

test('gamerun v3: PLAYABILITY — Auto-Player-simulate() schafft alle 6 Level ohne Kollision', () => {
  for (const def of GameRun.LEVELS) {
    const sim = GameRun.simulate(def);
    assertEq(sim.collisions, 0, 'L' + def.id + ' keine Kollision');
    assert(sim.completed, 'L' + def.id + ' completed (frames=' + sim.frames + ')');
    if (def.features.coins) assert(sim.coinsCollected > 0, 'L' + def.id + ' Coins einsammelbar (' + sim.coinsCollected + ')');
  }
});

test('gamerun v3: step() — Gravitations-Orb dreht dir, Flug-Orb setzt flyFrames', () => {
  const def = GameRun.LEVELS[4]; // L5 hat gravity
  const lvl = GameRun.generateLevel(def);
  const orb = lvl.orbs.find((o) => o.kind === 'gravity');
  const st = GameRun.newState();
  while (st.dist + GameRun.PLAYER_X + 38 < orb.x && st.frame < 60 * 400) {
    if (GameRun.step(st, lvl, GameRun.autoInput(st, lvl)) === 'died') break;
  }
  GameRun.step(st, lvl, GameRun.autoInput(st, lvl));
  assertEq(st.dir, -1, 'Gravitation gedreht');
  const def6 = GameRun.LEVELS[5]; // L6 hat fly
  const lvl6 = GameRun.generateLevel(def6);
  const forb = lvl6.orbs.find((o) => o.kind === 'fly');
  const st6 = GameRun.newState();
  while (st6.dist + GameRun.PLAYER_X + 38 < forb.x && st6.frame < 60 * 400) {
    if (GameRun.step(st6, lvl6, GameRun.autoInput(st6, lvl6)) === 'died') break;
  }
  GameRun.step(st6, lvl6, GameRun.autoInput(st6, lvl6));
  assert(st6.flyFrames > 0, 'Flug-Modus aktiv');
});

test('gamerun v3: scoreFor + bestForLevel', () => {
  const def = GameRun.LEVELS[0];
  const s1 = GameRun.scoreFor(def, { dist: 1000, coinsCollected: 0, completed: false });
  assertEq(s1.score, 1000, 'score = dist');
  assertEq(s1.xp, 10, 'xp = score/100');
  const s2 = GameRun.scoreFor(def, { dist: def.length, coinsCollected: 5, completed: true });
  assertEq(s2.score, def.length + 250 + 500, 'dist + coins*50 + completion 500');
  assertEq(s2.xp, Math.floor(s2.score / 100) + 10, 'xp + Level-Bonus bei completed');
  assertEq(GameRun.bestForLevel(null, 1), 0, 'kein games-Objekt -> 0');
  assertEq(GameRun.bestForLevel({ jump: { levels: { 2: 4550 } } }, 2), 4550, 'Best pro Level gelesen');
  assertEq(GameRun.bestForLevel({ jump: { levels: { 2: 4550 } } }, 1), 0, 'anderes Level -> 0');
});

/* ---------- minigames: battle v2 (Office-Maps, Waves, Türme, Balance-Simulation) ---------- */

test('battle: 3 Office-Maps, aufsteigend (Waves/HP/Seed)', () => {
  assertEq(Battle.MAPS.length, 3, '3 Maps');
  const [m1, m2, m3] = Battle.MAPS;
  assert(m1.waves < m2.waves && m2.waves < m3.waves, 'Wellen steigen');
  assert(m1.stars === 1 && m3.stars === 3, 'Sterne');
  assert(m3.companionHp >= m1.companionHp, 'spätere Maps mehr HP');
  assert(new Set(Battle.MAPS.map((m) => m.seed)).size === 3, 'eigene Seeds');
});

test('battle: Waves deterministisch pro (Map, Welle); Gegner office-typisch; Meeting-Boss', () => {
  for (const m of Battle.MAPS) {
    assertEq(JSON.stringify(Battle.waveFor(m, 3)), JSON.stringify(Battle.waveFor(m, 3)), 'M' + m.id + ' W3 deterministisch');
    const w1 = Battle.waveFor(m, 1);
    assert(w1.length >= 4, 'M' + m.id + ' W1 hat Gegner');
    assert(w1.every((e) => ['dust', 'ticket', 'meeting'].includes(e.type)), 'nur office Gegner');
    const bossWave = Battle.waveFor(m, m.id === 3 ? 3 : 5);
    assert(bossWave.some((e) => e.type === 'meeting' && e.icon === '📅'), 'M' + m.id + ' hat Meeting-Boss 📅');
    const wLast = Battle.waveFor(m, m.waves);
    assert(wLast.length >= w1.length, 'Wellen werden dichter');
  }
  // Ticket-Gruppen: dx-Versatz innerhalb einer Welle
  const m1w = Battle.waveFor(Battle.MAPS[0], 2);
  const dxs = m1w.filter((e) => e.type === 'ticket').map((e) => e.dx);
  assert(new Set(dxs).size > 1 || dxs.length > 1, 'Ticket-Gruppen versetzt');
});

test('battle: Türme — 3 Typen mit eigenen Kosten, canPlace/upgradeCost/towerStats', () => {
  assertEq(Battle.TOWER_ORDER.join(','), 'vacuum,printer,trash', '3 Typen');
  assert(Battle.TOWERS.vacuum.cost < Battle.TOWERS.printer.cost && Battle.TOWERS.printer.cost < Battle.TOWERS.trash.cost, 'Kosten steigen');
  const slots = Battle.slotsFor(Battle.MAPS[0]);
  assertEq(slots.length, 6, '6 Slots');
  const towers = new Array(6).fill(null);
  assert(Battle.canPlace(slots, towers, 0, 'vacuum', 3).ok, 'platzierbar mit 3⚡');
  assertEq(Battle.canPlace(slots, towers, 0, 'vacuum', 2).reason, 'not enough energy', 'zu wenig ⚡');
  towers[0] = { type: 'vacuum', level: 1 };
  assertEq(Battle.canPlace(slots, towers, 0, 'printer', 99).reason, 'occupied', 'belegt');
  assertEq(Battle.canPlace(slots, towers, 99, 'vacuum', 99).reason, 'invalid slot', 'ungültiger Slot');
  assertEq(Battle.upgradeCost('vacuum', 1), 3, 'L1->2 = cost');
  assertEq(Battle.upgradeCost('vacuum', 2), 6, 'L2->3 = 2*cost');
  assertEq(Battle.upgradeCost('vacuum', 3), null, 'max Level erreicht');
  const s3 = Battle.towerStats('printer', 3);
  assertEq(s3.dmg, 4, 'L3 dmg 2+2');
  assert(s3.range > Battle.TOWERS.printer.range, 'L3 mehr Reichweite');
  assert(Battle.towerStats('trash', 2).slow > 0, 'Papierkorb verlangsamt');
});

test('battle: BALANCE — simulate(): Greedy-Strategie schafft alle Maps; ohne Türme/Vakuum nicht', () => {
  for (const m of Battle.MAPS) {
    const full = Battle.simulate(m);
    assert(full.ok, 'M' + m.id + ' mit Türmen+Vakuum schaffbar (hpLeft=' + full.hpLeft + ')');
    assertEq(full.wavesCleared, m.waves, 'M' + m.id + ' alle Wellen');
    const nothing = Battle.simulate(m, { buyTowers: false, playerVacuum: false });
    assert(!nothing.ok, 'M' + m.id + ' ohne Spieler-Eingriff NICHT schaffbar (wave ' + nothing.wave + ')');
  }
  // auf der härtesten Map sind Türme nötig (Vakuum allein reicht nicht)
  const hard = Battle.simulate(Battle.MAPS[2], { buyTowers: false });
  assert(!hard.ok, 'M3 ohne Türme failt — Türme sind relevant');
});

test('battle: scoreFor + bestForMap', () => {
  const m = Battle.MAPS[0];
  const s = Battle.scoreFor(m, { wave: 3, kills: 20, cleared: false });
  assertEq(s.score, 300 + 200, 'wave*100 + kills*10');
  assertEq(s.xp, Math.floor(s.score / 50), 'xp = score/50');
  const s2 = Battle.scoreFor(m, { wave: m.waves, kills: 46, cleared: true });
  assert(s2.score > s.score && s2.xp > s.xp, 'cleared Bonus');
  assertEq(Battle.bestForMap({ battle: { levels: { 2: 1234 } } }, 2), 1234, 'best pro Map');
  assertEq(Battle.bestForMap(null, 1), 0, 'default 0');
});

/* ---------- minigames: farm v3 (Idle: Währung/Shop, persistenter Boden, Prestige am aktuellen Level) ---------- */

test('farm v3: 8 Kulturen mit sell/seedCost, Start-Saatgut für ALLE Kulturen, Unlock staffelt über Level', () => {
  assertEq(Object.keys(Farm.CROPS).length, 8, '8 Crops');
  const ids = Object.values(Farm.CROPS);
  assert(ids.every((c) => c.growMs >= 30000 && c.sell > 0 && c.seedCost > c.sell), 'alle Crops: growMs, sell, seedCost > sell');
  assertEq(Farm.unlockedCrops(1).map((c) => c.id).join(','), 'carrot', 'L1 nur Karotte');
  assert(Farm.unlockedCrops(12).some((c) => c.id === 'dragon'), 'L12 Drachenfrucht');
  assert(Farm.FARM_XP_THRESHOLDS.length === 15, '15 Level');
  const s = Farm.defaultState();
  for (const c of ids) assert((s.seeds[c.id] || 0) > 0, 'Start-Saatgut für ' + c.id);
  assertEq(s.coins, Farm.START_COINS, 'Start-Coins');
  assert(s.soil.length === 12 && s.soil.every((x) => x === 1), 'Soil-Array 12× Stufe 1');
  assert(s.inventory && Object.keys(s.inventory).length === 0, 'Inventar leer');
  assertEq(s.upgrades.can, 0, 'Gießkanne L0');
});

test('farm v3: Wasser-Boost skaliert mit Gießkanne (upgradeCan), Wachstum rein aus Zeitstempeln (offline)', () => {
  const s = Farm.defaultState();
  const now = 1e9;
  assert(Farm.plant(s, 0, 'carrot', now).ok, 'pflanzen');
  assertEq(Farm.growth(s.plots[0], now + 15000, 0, 1), 0.5, '15s = 50%');
  const w = Farm.water(s, 0, now + 16000);
  assert(w.ok && w.until === now + 16000 + Farm.WATER_BOOST_MS && w.mult === 3, 'Boost 3× 60 s');
  assert(Farm.growth(s.plots[0], now + 20000, 0, 1) > 0.5 + 0.25 + 0.1, 'Instant-Bonus + 3× Speed greifen');
  assertEq(Farm.water(s, 0, now + 17000).ok, false, 'während Boost kein erneutes Gießen');
  assert(Farm.isGrown(s.plots[0], now + 30000, 0, 1), 'mit Boost rechtzeitig reif');
  // Gießkanne: +1 Stufe → 4× für 80 s, +30% sofort; Kosten 40 🪙
  const s2 = Farm.defaultState();
  s2.coins = 40;
  const cu = Farm.upgradeCan(s2);
  assert(cu.ok && cu.can === 1 && cu.cost === 40 && s2.coins === 0, 'Kanne L1 für 40 Coins');
  assertEq(Farm.upgradeCan(s2).ok, false, 'zu wenig Coins');
  const wp = Farm.waterParams(s2);
  assertEq(wp.mult, 4, 'Kanne L1: 4×');
  assertEq(wp.ms, 80000, 'Kanne L1: 80 s');
  // offline: plantedAt weit zurück -> reif ohne Zutun
  const s3 = Farm.defaultState();
  Farm.plant(s3, 0, 'carrot', now - 10 * 60 * 60 * 1000);
  assert(Farm.isGrown(s3.plots[0], now, 0, 1), 'offline 10h -> reif');
});

test('farm v3: Boden pro FELD persistent (Coins), bleibt beim Neupflanzen, beschleunigt Wachstum & erhöht Ertrag', () => {
  const s = Farm.defaultState();
  const now = 1e9;
  s.coins = 100;
  const up = Farm.upgradeSoil(s, 0);
  assert(up.ok && up.soil === 2 && up.cost === 10, 'Boden 1→2 für 10 🪙 (leeres Feld ok)');
  assertEq(s.coins, 90, 'Coins abgezogen');
  assertEq(Farm.upgradeSoil(s, 99).ok, false, 'ungültiger Slot');
  Farm.plant(s, 0, 'carrot', now);
  assert(Farm.growth(s.plots[0], now + 15000, 0, Farm.soilAt(s, 0)) > 0.6, 'Boden2 schneller (62.5%)');
  // Ernte räumt Feld, Boden bleibt — Neupflanzen erbt Stufe 2
  Farm.water(s, 0, now);
  const h = Farm.harvest(s, 0, now + 60000, () => 0);
  assertEq(h.xp, 6, '5 XP × 1.2 (Boden2) = 6');
  assertEq(h.products, 1, '1 Produkt (r=0, ×1.2 gerundet)');
  assertEq(s.plots[0], null, 'Feld geleert');
  assertEq(Farm.soilAt(s, 0), 2, 'Boden bleibt am Feld');
  assert(Farm.plant(s, 0, 'carrot', now).ok, 'Neupflanzen auf Stufe 2');
  assert(Farm.growth(s.plots[0], now + 15000, 0, Farm.soilAt(s, 0)) > 0.6, 'Neupflanze wächst mit Boden2');
  s.coins = 5;
  const poor = Farm.upgradeSoil(s, 1);
  assertEq(poor.ok, false, 'zu wenig Coins');
});

test('farm v3: Ernten → Inventar, Verkaufen → Coins, Saatgut kaufen (nur unlocked)', () => {
  const s = Farm.defaultState();
  const now = 1e9;
  Farm.plant(s, 0, 'carrot', now);
  const h = Farm.harvest(s, 0, now + 31000, () => 0.99);
  assert(h.ok && h.products >= 2, 'Ernte: Produkte ins Inventar');
  assertEq(s.inventory.carrot, h.products, 'Inventar gefüllt');
  assertEq(s.seeds.carrot, Farm.START_SEEDS.carrot - 1, 'kein Saatgut mehr direkt von der Ernte');
  const sell = Farm.sell(s, 'carrot');
  assert(sell.ok && sell.coins === h.products * Farm.CROPS.carrot.sell, 'Verkauf: Produkte × sell = Coins');
  assertEq(s.inventory.carrot, 0, 'Inventar geleert');
  assertEq(Farm.sell(s, 'carrot').ok, false, 'nichts mehr zu verkaufen');
  // Saatgut kaufen
  s.coins = 8;
  const b = Farm.buySeed(s, 'carrot');
  assert(b.ok && b.cost === 8 && s.seeds.carrot === Farm.START_SEEDS.carrot, 'Karotten-Saatgut für 8 🪙');
  assertEq(Farm.buySeed(s, 'dragon').ok, false, 'Drachenfrucht locked auf L1');
  s.bestLevel = 12; s.coins = 4000;
  assert(Farm.buySeed(s, 'dragon').ok, 'Drachenfrucht-Saatgut kaufbar ab L12');
  // sellAll
  s.inventory = { carrot: 2, tomato: 1 };
  const sa = Farm.sellAll(s);
  assert(sa.ok && sa.coins === 2 * 3 + 1 * 6, 'sellAll summiert');
});

test('farm v3: Prestige braucht AKTUELLEN L5 (kein Spam), komplettes Reset — nur Feldgröße + Bonus bleiben', () => {
  const s = Farm.defaultState();
  assertEq(Farm.plotCount(0), 12, 'Start 4×3');
  Farm.addFarmXp(s, 50);
  assertEq(Farm.canPrestige(s), false, 'L2 noch nicht prestigierbar');
  Farm.addFarmXp(s, 550); // -> L5 (600 XP)
  assert(Farm.canPrestige(s), 'ab aktuellem L5 yes');
  s.coins = 500; s.inventory = { carrot: 3 }; s.seeds.tomato = 9; s.upgrades.can = 2;
  Farm.upgradeSoil(s, 0);
  const p = Farm.prestige(s);
  assert(p.ok && p.prestige === 1, 'Prestige 1');
  assertEq(p.plots, 16, '4×4 = 16 Felder (bigger field)');
  assertEq(s.level, 1, 'Level reset');
  assertEq(s.bestLevel, 1, 'bestLevel reset (Unlocks müssen neu erspielt werden)');
  assertEq(s.xp, 0, 'XP reset');
  assertEq(s.coins, Farm.START_COINS, 'Coins reset');
  assertEq(s.seeds.tomato, Farm.START_SEEDS.tomato, 'Saatgut auf Start zurück');
  assertEq(Object.keys(s.inventory).length, 0, 'Inventar reset');
  assertEq(s.upgrades.can, 0, 'Upgrades reset');
  assert(s.soil.every((x) => x === 1) && s.plots.every((x) => x === null), 'Boden/Felder reset');
  assertEq(Farm.canPrestige(s), false, 'nach Prestige wieder L1 → kein Spam mehr');
  assertEq(Farm.prestige(s).ok, false, 'erneuter Prestige-Versuch blockiert');
  assert(Farm.prestigeGrowthMult(1) === 1.25, '+25% Wachstum permanent');
  Farm.addFarmXp(s, 600); // wieder L5
  const p2 = Farm.prestige(s);
  assert(p2.ok && p2.plots === 20, 'Prestige 2 nach echtem Fortschritt → 4×5 = 20');
  Farm.addFarmXp(s, 40000);
  Farm.prestige(s); Farm.addFarmXp(s, 40000); Farm.prestige(s); Farm.addFarmXp(s, 40000);
  assertEq(Farm.plotCount(s.prestige), 24, 'gedeckelt auf 4×6 = 24');
});

test('farm v3: plant/harvest State-Machine + sanitize v1/v2-Migration + Best encode/decode + offlineSummary', () => {
  const s = Farm.defaultState();
  const now = 1e9;
  assertEq(Farm.plant(s, 0, 'dragon', now).ok, false, 'Drachenfrucht locked auf L1');
  assertEq(Farm.plant(s, 0, 'carrot', now).ok, true, 'pflanzen ok');
  assertEq(Farm.plant(s, 0, 'carrot', now).ok, false, 'belegt');
  assertEq(Farm.plant(s, 99, 'carrot', now).ok, false, 'ungültiger Slot');
  assertEq(Farm.harvest(s, 0, now + 1000).ok, false, 'nicht reif');
  const h = Farm.harvest(s, 0, now + 31000, () => 0.99);
  assert(h.ok && s.plots[0] === null && h.products >= 1, 'Ernte räumt Feld, Produkte ins Inventar');
  // v1-Migration
  const v1 = { xp: 120, seeds: { carrot: 2, hack: 9 }, plots: [{ crop: 'carrot', plantedAt: now - 40000 }, 'muell', null] };
  const m = Farm.sanitizeFarm(v1);
  assertEq(m.xp, 120, 'XP übernommen');
  assertEq(m.seeds.carrot, 2, 'Seeds übernommen');
  assertEq(m.seeds.hack, undefined, 'unbekannter Crop verworfen');
  assert(m.plots[0] && m.plots[0].crop === 'carrot', 'bekannter Plot übernommen');
  assertEq(m.plots.length, 12, 'auf 12 gepadded');
  assertEq(m.soil[0], 1, 'v1: Boden default 1');
  assertEq(m.v, 3, 'Version auf v3');
  // v2-Migration: Soil hing an der Pflanze → wird ins Feld-Level übernommen
  const v2 = { v: 2, xp: 120, prestige: 1, coins: 99, inventory: { tomato: 2 }, upgrades: { can: 2 }, seeds: { carrot: 2 }, plots: [{ crop: 'carrot', plantedAt: now - 40000, soil: 3 }] };
  const m2 = Farm.sanitizeFarm(v2);
  assertEq(m2.prestige, 1, 'Prestige übernommen');
  assertEq(m2.plots.length, 16, '4×4 nach Prestige');
  assertEq(m2.soil[0], 3, 'v2-Pflanzen-Soil → Feld-Soil');
  assertEq(m2.coins, 99, 'Coins übernommen');
  assertEq(m2.inventory.tomato, 2, 'Inventar übernommen');
  assertEq(m2.upgrades.can, 2, 'Kanne übernommen');
  // Best
  const sc = Farm.encodeFarmScore({ prestige: 2, level: 7, xp: 42 });
  assertEq(sc, 20742, 'encode');
  assertEq(JSON.stringify(Farm.decodeFarmScore(sc)), JSON.stringify({ prestige: 2, level: 7, xp: 42 }), 'decode');
  // offlineSummary
  const m3 = Farm.sanitizeFarm({ xp: 0, seeds: { carrot: 1 }, plots: [{ crop: 'carrot', plantedAt: now - 40000 }] });
  const sum = Farm.offlineSummary(m3, now, now - 60000);
  assertEq(sum.ready, 1, '1 reif geworden');
});

/* ---------- Runner ---------- *//* ---------- Runner ---------- */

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
