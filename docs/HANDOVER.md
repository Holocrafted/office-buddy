# Office Buddy — Handover / Konzept-Dokument

Stand: Grundkonzept abgeschlossen. Phase 1 (Extension-Scaffold) und Phase 2 (Server-Grundgerüst + Web-Dashboard) sind gebaut und getestet (npm test 47/47, npm run test:background 21/21, npm run test:server 20/20, npm run test:integration 51/51). Web-Dashboard (`server/web/index.html` + `app.js`): Login/SSO + Companion-Setup via `GET /api/species`, `GET /api/me`, `POST /api/companion` + Extension-Downloads unter `/download/` (gebaut von `scripts/pack-extensions.sh` im Image-Build) + Pairing-Button. Die Spezies-Definition ist serverseitig in `server/lib/species.js` gedoppelt (Extension arbeitet offline) — bei Änderungen BEIDE pflegen. PreRelease Alpha: erste Spezies „Schleim" (farbiger Quadrat-Slime mit lächelndem Gesicht) mit allen Grundfunktionen (Onboarding inkl. Live-Vorschau, Care, Minigame, Burn, Reminder) ist fertig. Dieses Dokument ist die Spezifikation für die weiteren Phasen.

## 1. Vision

Pixeliger Office-Companion im Tamagotchi-Stil: Man interagiert mit ihm, er levelt, es gibt Minispiele und man muss sich kümmern (regelmäßiges Trinken, Bildschirmpausen, Termine). Mehrere Spezies zur Auswahl, benennbar. "Sorgen loswerden" als Burn-after-writing. Grafiken/Animationen von Menschen im Pixel-Stil.

## 2. Final getroffene Entscheidungen

1. **Plattform**: Browser-Extension (Manifest V3) ist die primäre Heimat des Companions — Chrome, Edge, Firefox. Side Panel in Chrome/Edge, Popup in Firefox (dort kein Side-Panel-API). Gehostete Web-App nur für Account / Sync / Social (Phase 2+).
2. **Pairing Web-App ↔ Extension**: automatisch ohne Code-Eingabe. Beim Installieren öffnet die Extension (`onInstalled`) `https://<serverUrl>/extension/verbinden?t=<one-time-token>` — aber nur, wenn in den Settings (`storage.settings.serverUrl`) eine Server-URL konfiguriert ist (sonst kein Tab, kein kaputtes Platzhalter-URL); die eingeloggte Session (Cookie) verknüpft Token ↔ Account; die Extension pollt den Pairing-Endpunkt und bekommt ein scoped Device-Token (lokal gespeichert). Token einmalig, 5 Min gültig, nur HTTPS. Geräte im Dashboard widerrufbar. Optionaler Fast-Path über `externally_connectable` nur in Chrome/Edge.
3. **Kalender über lokale Schnittstelle**: (a) manuelle Termine, (b) lokale `.ics`-Datei (File-Picker + File System Access API zum erneuten Einlesen), Parsing mit `ical.js`. Kalenderdaten verlassen niemals das Gerät.
4. **Burn after writing**: Text wird nur im RAM verarbeitet (deutsche Keyword-Heuristik → Stimmung), Companion reagiert mit Animation + Satz aus lokalem Pool, Burn-Animation, Text sofort gelöscht. Nur ein aggregierter Stimmungs-Tag bleibt lokal. Technisch erzwungen: `burn.js` enthält keinen Storage-/Netzwerkzugriff + Source-Guard-Test. Nie Sync, nie Server.
5. **Hosting & Sync**: eigener Server des Users. Sync nur whitelisted: Profil (Name, Spezies, Farbgebung), Level, XP, Stats-Snapshots, Arena-/Social-Daten. Nie gesendet: ICS-Kalender, Burn-Texte, Reminder-Einstellungen, Mood-Log. Serverseitige Whitelist-Validierung aller Payloads.
6. **Arena-Modus**: später; rundenbasierter Kampf (Pokémon/Digimon-artig), Züge asynchron über den Server. Rangliste meldet nur Statistiken. Details offen (s. Vermerke).
7. **Social**: sich verknüpfen (Freundschaft), den Companion des anderen besuchen (Raum-Einrichtung später), Nachrichten schreiben, zu Minigames/Arena-Kämpfen einladen.
8. **Grafik**: Pixel-Art von Menschen (Künstler:innen des Users bekannt). Pro Spezies Sprite-Sheet 32×32 px, 4–8 Frames pro Zustand; Zustände: idle, walk, happy, sad, thirsty, sleep, drink, hug, minigame. Lieferung: PNG + JSON-Atlas + Rohdateien (.aseprite). Lizenz: exklusive kommerzielle Nutzungsrechte. Stil-Referenz für die Dev-Sprites: ToffeeCraft Fox Pack (itch.io, 32×32 — kostenpflichtig, no-redistribute: nur Stilrichtung, keine Assets übernommen). Bis dahin Canvas-Dev-Sprites (32×32, Chibi-Front-View + Anim-Zustände).
9. **Tech-Stack Extension**: Vanilla JS, kein Build-Schritt. Zwei Manifeste: `manifest.json` (Chrome/Edge: `background.service_worker` + `side_panel`) und `manifest.firefox.json` (Firefox: `background.scripts`, Popup). Lib-Module UMD-artig (laufen als Classic Script in der Extension UND in Node für Tests).
10. **Tech-Stack Server (Phase 2)**: REST-API (Node/Express oder Python/FastAPI — offen), SQLite oder PostgreSQL, statisches Web-Frontend hinter nginx/Caddy mit TLS (nur HTTPS). Auth: Passwort-Hash Argon2id, Session für Web, scoped Bearer-Token für Extension. Sync per REST mit `lastSync`-Deltas, später WebSocket/SSE für Arena-Live.
11. **Sicherheit / DSGVO**: HTTPS only, Rate-Limiting auf Login/Sync, Token-Ablauf, Geräte widerrufbar, Account-Löschung löscht alle serverseitigen Daten. Datenschutzerklärung + Impressum auf der gehosteten Seite. Datenminimierung ist bewusstes Feature (keine Journals/Kalender serverseitig).
21. **Jump&Run v3**: GD-Style Auto-Runner mit **6 festen Leveln** (Lobby/Flur/Großraumbüro/Zwischenetage/Dachgeschoss/Chefetage; Seeds fix → gleiches Layout für alle), **45–120 s lang**, steigende Schwierigkeit (Speed 4.0→6.5, Features staffeln: L2 Blöcke+Lücken, L3 Doppelsprung+Coins, L4 bewegte Hindernisse, L5 🌀 Gravitations-Orbs (Deckenlauf), L6 🚀 Flug-Zonen (Leertaste halten)). **Drauf springen auf Blöcke & von Block zu Block** (solide Plattformen + Bodenlücken). Hindernisse sind **Pixel-Art-Office-Props** (Drucker, Schreibtisch, Stuhl, Pflanze, Server-Rack, Kiste — Maps in `jump.js`, Spikes bleiben Dreiecke). Physik komplett in `gamerun.js` `step()` — UI und `simulate()`-Auto-Player teilen denselben Code. Fairness: `isPassable`/`checkLevel` (Lücken ≤ Sprungweite bzw. Flug-Orb, Höhen ≤ maxJumpHeight), Playability: `simulate()` schafft alle 6 Level kollisionsfrei (Unit-Tests). Steuerung: Leertaste/Pfeil/Klick = springen, halten = fliegen. Best pro Level in games.jump.levels, Best-Marker im HUD.
20. **Farm v3 Idle-Game (v0.4.0-alpha.14)**: 8 Kulturen mit langen Wachstumszeiten (🥕 30 s … 🐉 Drachenfrucht 4 h, unlockLevel 1–12, 15-Level-XP-Kurve). Währung 🪙 Coins: Ernten landen als Produkte im Inventar, Verkauf bringt Coins (`sell`/`sellAll`); Shop kauft Saatgut unlocked Crops (`buySeed`) sowie Upgrades. Start-Saatgut für ALLE 8 Kulturen (locked bis Level). Gießen = Speed-up (+25 % sofort + 3× für 60 s, `boostUntil`), skaliert mit Gießkanne-Level (`upgradeCan`: +1×/+20 s/+5 % pro Stufe, bis L5). Boden pro FELD persistent (`soil[]`, bleibt beim Neupflanzen) 1–5 (+25 % Wachstum / +20 % Ertrag pro Stufe, kostet 10×Stufe Coins). **Prestige ab AKTUELLEM L5** (`canPrestige` prüft `level`, nicht `bestLevel`): komplettes Reset (XP/Level/bestLevel/Coins/Saatgut/Inventar/Boden/Upgrades/Felder), nur Prestige-Zahl + +1 Feld-Reihe (bis 6 Reihen = bigger field) + +25 % Wachstum / +10 % Ertrag permanent bleiben. Offline-Wachstum rein per Zeitstempel + `offlineSummary`-Banner, Best-Liste via `encodeFarmScore` (prestige*10000+level*100+xp) → `gameResult`. v1/v2-Zustand wird per `sanitizeFarm` migriert (v2-Pflanzen-Soil → Feld-Soil). UI: Tool-Modes (pflanzen/gießen/boden/ernten) + Ernte-alles, Markt (Inventar/Verkaufen/Saatgut/Upgrades), Coins-Anzeige, Float-Feedback, Saatgut-Leiste, Boden-Pips, Prestige-Button mit Confirm, Best-Liste. Tests: State-Machine, sanitize v1/v2, encode/decode, offlineSummary, Prestige-Gating, Shop.
19. **Battle v2 (v0.4.0-alpha.11)**: Bugfix Start (running wurde nie true) + Rework: 3 deterministische Office-Maps, Wellen spawnen von selbst (🌫️ Staub, 📄 Ticket-Gruppen, 📅 Meeting-Boss alle 3./5. Welle), 3 Turmtypen (🧹/🖨️/🗑️) mit ⚡-Kosten und Upgrade bis L3 (tap auf Turm), Tap-Steuerung (Gegner=Vakuum, Slot=Turm bauen), Best pro Map (games.battle.levels via meta.level). Balance: simulate() — Greedy schafft alle Maps, ohne Türme failt M3, companion-only failt überall (Tests).
18. **Jump&Run v2 (v0.4.0-alpha.10)**: GD-Style Auto-Runner mit 3 festen Leveln (Lobby/Großraumbüro/Chefetage; Seeds fix → gleiches Layout für alle). Level-Generierung per mulberry32(seed); Fairness: jedes Hindernis gegen Physik geprüft (isPassable: Landelücke ≥ Sprungweite, Höhe ≤ maxJumpHeight), Playability: simulate() spielt jedes Level mit Auto-Player kollisionsfrei durch (Unit-Tests). Features staffeln: L2 Doppelsprung+Coins, L3 bewegte Hindernisse. Best pro Level in games.jump.levels (gameResult meta.level), Best-Marker im HUD. Alte randomisierte Version ersetzt.
17. **Benachrichtigungen für Messages/Pinnwand (v0.4.0-alpha.9)**: Board-Posts eines Freunds zählen serverseitig als `meta.boardUnread` im `GET /api/sync` (bewusst außerhalb der Whitelist — nur ein Zähler; `users.board_seen_at` wird beim Lesen der eigenen Pinnwand gesetzt). Die Extension benachrichtigt bei Anstieg (`Notifications.boardNotificationDelta`, Typ `board` in `settings.notifications`). E2E-Chat bleibt online-only; auf `/social` gibt es unread-Badges + Browser-Notifications (Notification-API, Prefs in localStorage) — Chat-Notifications ohne Inhalt. Web-Pinnwand pollt alle 30 s.
16. **Granulare Benachrichtigungen (v0.4.0-alpha.8)**: alle Notifications über chrome.alarms→chrome.notifications im Background; ein globaler onClicked öffnet das Popup. Pro Typ einzeln konfigurierbar in `settings.notifications` (`lib/notifications.js`: drink/break mit enabled+periodInMinutes, calendar mit enabled+minutesBefore, companionLow mit enabled+threshold; Legacy `settings.reminders` wird migriert). Neu: Companion-Low-Stat-Notification (einmalig pro Stat via `lowNotified`, Reset über Schwelle). Optionen-UI mit Checkbox pro Typ + Parametern; `settingsUpdated` wendet sofort an.
15. **UI/UX-Polish (v0.4.0-alpha.7)**: (a) NaN-Hunger-Bug gefixt — `clamp` ist NaN-sicher und `State.sanitizeCompanion` repariert Legacy-Companion beim Lesen (`getCompanion`), popup-`fillIcon` guarded zusätzlich; (b) Extension-Seiten navigieren im selben Tab (`location.href`) statt neuem Tab pro Klick — nur der Einstieg aus dem Popup öffnet einmalig einen Tab; (c) Pinnwand: Emoji/Sticker-Picker + große Sticker-Posts (`isStickerPost`, nur Emoji ≤ 12 Zeichen); (d) Optionen: **lokaler Kalender first-class** (manuell + .ics-Import, kein Veröffentlichen nötig, nie synchronisiert) und **Timer konfigurierbar** (Trinken/Fokus-Intervall in Min, 0 = aus; `settings.reminders`, `settingsUpdated`-Message setzt Alarme sofort neu, deaktivierte Alarme werden gecleared); (e) Popup aufgeräumter (leerer Kalender-Block wird ausgeblendet)
14. **Messaging-Split (v0.4.0-alpha.6)**: (a) **Pinnwand** `board_posts` — asynchron, auf der Companion-Seite, Owner+accepted friends, max 2000 Zeichen, Löschen durch Autor/Owner; (b) **E2E-Chat** — online-only: WebCrypto ECDH P-256 + AES-GCM pro Freundschaft, privater Schlüssel non-extractable in IndexedDB, nur öffentlicher JWK serverseitig (`chat_keys`); Presence/Relay per SSE (`/api/chat/stream`), `POST /api/chat/send` liefert 409 wenn der Empfänger offline ist; der Server speichert keine Chat-Inhalte (alte `messages`-Tabelle wird nicht mehr benutzt). Rate-Limit 30 Nachrichten/10 s pro User.
13. **Social (v0.4.0, Web-App `/social`)**: Freundschaften als kanonische Paare (min,max) in `friendships` (pending/accepted, Gegenanfrage auto-accept); `messages` nur zwischen accepted friends, serverseitig, max 2000 Zeichen, read-Tracking; `visits` protokolliert Companion-Besuche; Bestenliste global/friends nach XP, veröffentlicht nur whitelisted Companion-Felder (nie Burn/ICS/Mood-Log). Sozialdaten verlassen den Server nicht Richtung Extension (Whitelist unverändert).
12. **Admin-Panel (v0.4.0)**: `/admin` (Session + `is_admin`). Admins über ENV `ADMIN_USERNAMES` (local_username/display_name, case-insensitive; bei Login/OIDC-Callback synchronisiert) oder per Admin-API (`toggle-admin`). Einstellungen in `settings`-Tabelle (`registration_open`, Seed via ENV `REGISTRATION_OPEN`). **Einladungsmodell**: bei `registration_open=false` ist `POST /api/auth/register` nur mit gültigem Code möglich; Codes `OB-XXXX-XXXX-XXXX`, nur SHA-256-Hash in `invitations`, einmalige Anzeige bei Erstellung, TTL + max_uses + revoke. Admin-APIs: overview, settings, users (list/toggle-admin/delete mit Kaskade), invitations (list/create/revoke). Sprite-Debug (`/admin/sprites.html`) liegt im Admin-Panel, nicht mehr in der Extension. OIDC-Accounts sind vom Invite-Modell nicht betroffen (Authentik verwaltet die Accounts).

## 3. Architektur (Überblick)

```
┌────────────────────┐  HTTPS (Login, Profil)   ┌─────────────────────┐
│  Web-App (gehostet)│◄─────────────────────────►│  eigener Server     │
└─────────┬──────────┘  Pairing: Onboarding-URL   │  - Auth             │
          │  + one-time token + Session-Cookie    │  - Companion-DB     │
          ▼                                       │  - Sync-API         │
┌────────────────────┐  Sync NUR whitelisted       │  - Arena/Social     │
│  Extension (MV3)   │─────────────────────────────►└─────────────────────┘
│  lokal-first       │   name/speciesId/color/level/xp/stats
└────────────────────┘
  lokal-only (nie gesendet): ICS-Kalender, Burn-Texte (RAM-only),
  Reminder-Settings, Mood-Log
```

## 4. Phase 1 — Spezifikation des Extension-Scaffolds

Dateibaum:

```
extension/
  manifest.json            # Chrome/Edge MV3 (service_worker + side_panel)
  manifest.firefox.json    # Firefox MV3 (background scripts, popup)
  background.js            # alarms, care-tick, Message-Hub, Persistenz
  lib/
    state.js               # State-Machine (s.u.), UMD, node-testbar
    species.js             # 4 Spezies (Schleim zuerst) + Farbvarianten + Modifikatoren
    storage.js             # chrome.storage.local Wrapper (Keys: companion/settings/moodLog)
    reminders.js           # chrome.alarms + notifications
    minigame.js            # Scoring (rein)
    gamerun.js             # Jump&Run v3: 6 deterministische Level à 45-120 s (mulberry32-seed), Blöcke/Lücken, Gravitations-/Flug-Orbs, geteilter step(), checkLevel-Fairness, simulate() Auto-Player, scoreFor/bestForLevel
    battle.js              # Wave-Battle v2: 3 Office-Maps (seeded), waveFor (🌫️/📄-Gruppen/📅), 3 Turmtypen+Upgrades, ⚡-Währung, simulate() Balance
    farm.js                # Farm v3 Idle-Regeln (8 Crops, Coins/Shop, persistenter Boden pro Feld, Gießkanne-Upgrade, Prestige am aktuellen Level, Offline per Zeitstempel, Best-Score, sanitize v1/v2)
    burn.js                # Burn-after-writing (RAM-only, s.u.)
    sync.js                # SYNC_WHITELIST + deaktivierter Sync-Client
  ui/
    popup.html/.js         # Companion-Ansicht (Side Panel / Popup): Icon-Stats (füllend), Drag&Drop-Füttern, Klick=Streicheln, Kalender-Vorschau
    onboarding.html/.js    # Name + Spezies + Farbe
    minigame.html/.js      # Reaktionsspiel im Tab
    games.html/.js         # Minigame-Hub mit Best-Scores
    jump.html/.js          # Jump & Run (Companion als Spielfigur)
    battle.html/.js        # Welle für Welle: Companion saugt Tickets/Staub, Turm-Bau
    farm.html/.js          # Farm v3: Tool-Modes + Ernte-alles, Markt (Inventar/Verkaufen/Saatgut/Upgrades), Coins, Float-Feedback, Boden-Pips, Prestige, Offline-Banner, Best-Liste
    burn.html/.js          # Sorgen loswerden + Burn-Animation
    calendar.js/.html/.js   # lokaler Kalender: ICS-Parser, manuelle Termine, .ics-Import (nie gesynct) + Benachrichtigungen
    render.js              # 8-Bit-Pixel-Renderer 32×32: Retro-Pixel-Maps (String-Zeilen) für alle 4 Spezies + Anim-Zustände idle/happy/sleep/sit/eat/pet/walk; sprites.html = Dev-Übersicht
    api.js                 # runtime.sendMessage Client
    styles.css
tests/run-tests.js         # npm test
```

State-Machine (Konstanten):

- Stats v2 getrennt: Companion `hunger`/`happiness` (Care: Füttern/Streicheln), User `hydration`/`focus` (Trinken/Pause) — eigener Storage-Key `userStats`, eigener Tick.
- Tick alle 5 Min (`alarm: care-tick`). Decay: Companion hunger −5, happiness −3 (× Spezies-Modifikator); User hydration −6, focus −4; clamp 0–100.
- Mood aus Companion-Stats: niedrigster → `hungry`/`lonely`; alle > 60 → `happy`.
- XP-Schwellen: `[0, 50, 150, 300, 600, 1000, 1500, 2500, 4000]` → Level = Index+1; Level-Titel (`levelTitle`): Frischling … Unsterblich.
- Care-Aktionen: `feed` (hunger +30, +10 XP, anim `eat`), `pet` (happiness +15, +5 XP, anim `pet`, Cooldown 5 s); blockiert bei Stat = 100 (`canCare` → `full`/`cooldown`). User-Aktionen: `drink` (hydration +30, +5 XP), `break` (focus +30, +5 XP).
- Animation (`animFor`): Care-Anim 4 s nach Aktion, nachts (22–7 h) `sleep`, happy → `happy`, niedrigster Stat < 30 → `sit`, sonst `idle`; Renderer: + `eat` (offener Mund), `pet` (Herzchen), `walk`.
- Kalender (lokal, nie gesynct): manuelle Termine + .ics-Import (Kalender-Seite) + ICS-URL (Optionen, z. B. Outlook); `alarm: calendar-check` alle 15 Min lädt die URL und benachrichtigt ≤ 30 Min vor Start (einmalig pro Event).
- Spezies: Schleim (slime, Alpha-Default), Fuchs (fox), Evee (eevee), Katze (cat) — je 4 Farben + Decay-Modifikatoren, alle als 32×32-Pixel-Sprites (render.js).
- Reminder (Defaults): drink alle 60 Min, break alle 90 Min; Notification, Klick öffnet Popup/Tab.
- Minigame: 5 Runden "klick bei Grün", Score = Σ max(0, 1200 − ms), XP = round(Score/100) + 10% wenn der Companion gerade `happy` ist; der Companion ist im Tab sichtbar (idle/sit/happy/pet).
- Burn: Moods `stressed/sad/angry/anxious/neutral` per Keyword; Reaktions-Pool je Mood mit `anim` (hug/pat/listen/calm); `createBurnSession` liefert NIEMALS den Text zurück; nur `recordMood(mood)` persistiert (lokal, max 200 Einträge).
- Background-Message-Hub: `getState | create | care | minigameResult | recordMood`.
- Sync aktiv: `SYNC_WHITELIST = [name,speciesId,color,level,xp,stats,userStats]` (nie Burn/ICS/Kalender/Reminder/Mood-Log). Extension pusht bei Create/Care/Minigame + jedem Care-Tick, pullt alle 5 Min (Adoptiert Web-Setup). Pairing: Extension erzeugt one-time Token, öffnet `<serverUrl>/extension/verbinden?t=…`, pollt `/api/pairing/poll` bis Device-JWT. Server antwortet mit CORS `ACAO:*` (Extension-Fetch ohne host_permissions).
- Tests: 27 Node-Tests — state (create/tick/care/level/clamp, Schleim-Tick), species (Schleim als erste Spezies + Farbauswahl), render (mouthForMood: happy→smile, negativ→frown, sonst flat), burn (classify, kein Text im Ergebnis, Source-Guard: kein chrome.storage/localStorage/fetch/XHR in burn.js), sync (nur whitelisted Keys), minigame. `npm test` → 21/21. Dazu `npm run test:background` → 16/16 (simulierter Service Worker: Message-Hub, Alarme, Pairing-Regression, Firefox-Modus ohne importScripts), `npm run test:server` → 10/10, `npm run test:integration` → 32/32 (inkl. Companion-API + Sync-Lieferung an gepaarte Geräte).

Firefox-Dev-Load: `cp -r extension /tmp/ob-ff && cp extension/manifest.firefox.json /tmp/ob-ff/manifest.json`, dann `about:debugging` → Load Temporary Add-on. Chrome/Edge: `chrome://extensions` → Entwicklermodus → entpackt laden → `extension/`.

## 5. Phasen

1. Extension lokal (Spezies, Care, Reminder, 1 Minigame, Burn) — **Scaffold spezifiziert**
2. Server + Web-App + Login + Auto-Pairing + Sync der Whitelist
3. Arena (Kämpfe + Rangliste) + Social (Freunde/Besuchen/Chat/Einladungen)
4. Künstler-Pixel-Art + Farbvarianten + Sound + lokaler ICS-Import + Polish

## 6. Offene Punkte / Vermerke

| Thema | Stand | Offen |
|---|---|---|
| Arena-Kampf | rundenbasiert, asynchron über Server | Moves/Angriffe, Mapping Care-Stats→Kampfwerte, HP-Modell, Sync-Protokoll, Balancing |
| Rangliste | **gebaut (v0.4.0)**: `/api/social/leaderboard?scope=global|friends`, sortiert nach XP, nur whitelisted Companion-Felder | Zeitraum/weitere Stats offen |
| Social | **gebaut (v0.4.0/alpha.6)**: Freunde (Anfrage/Annehmen), Companion-Besuche (protokolliert + Profil), Bestenliste, **Pinnwand** auf der Companion-Seite (asynchron, friends-only) und **E2E-Chat online-only** (WebCrypto ECDH P-256 + AES-GCM, Server relayed nur Ciphertext via SSE, 409 bei offline, nichts gespeichert) | Arena-Einladungen, Raum-Einrichtung, Blockieren/Moderation |
| Kalender | manuell + lokaler ICS | Re-Read-Intervall, mehrere ICS-Quellen, Mapping Termin→Reminder |
| Farbgebung | Varianten pro Spezies | vorgerenderte Paletten vs. Runtime-Recolor (mit Künstler:innen klären) |
| Server-Stack | REST + SQLite/Postgres, TLS via Reverse Proxy | Node/Express vs. FastAPI; WS/SSE für Arena |
| Sync-Konflikte | nicht definiert | last-write-wins vs. per-Feld-Merge, Offline-Queue, Sync-Rhythmus |
| Multi-Device | 1 Companion pro Account | Sync alle 5 Min vs. beim Schließen |
| Mobile | Web-Dashboard als PWA installierbar (v0.4.0: manifest.webmanifest + sw.js + Icons), viewport-Meta auf allen Extension-Seiten, Touch-Targets ≥ 44 px, Guard-Test in npm test | Extension auf Android (Firefox Mobile) später prüfen |
| Store-Listings | nötig für alle 3 Browser | Chrome Web Store / Edge Add-ons / AMO; Firefox-Packaging mit manifest.firefox.json |
| DSGVO | DS + Impressum + Account-Löschung | Texte ausformulieren, AVV falls externe Dienste |
| Reminder-Settings | Defaults 60/90 Min | UI zum Anpassen, "Nicht stören"/Pausieren |
| Sound | nicht geplant | später |
| Monetarisierung | nicht besprochen | offen |
