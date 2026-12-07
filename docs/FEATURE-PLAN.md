# Office Buddy — Feature-Plan (Roadmap)

Stand: `build` (PR #2), Version **v0.4.0**. Spezifikation: [HANDOVER.md](HANDOVER.md), Server-Architektur: [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Aktueller Umfang (Ist-Stand)

**Extension (MV3, Chrome/Edge Side Panel + Firefox Popup, lokal-first, Vanilla JS ohne Build):**
- 4 Spezies (Schleim, Fuchs/Kitsune, Eevee, Katze) mit je 4 Farbvarianten — Retro-8-Bit-Pixel-Maps 32×32 (`extension/ui/render.js`), Animationszustände idle/happy/sleep/sit/eat/pet/walk
- Care: Füttern/Streicheln (Companion: Hunger/Glück), Trinken/Pause (User: Hydration/Fokus), Drag&Drop 🥕, Klick = Streicheln, XP/Level mit Titeln
- Minigame (Reaktionsspiel), Burn-after-writing (RAM-only, nie gesendet), lokaler Kalender (manuell + .ics-Import + ICS-URL, nie gesendet), Reminder (Trinken 60 min / Pause 90 min)
- Pairing mit Web-App (one-time Token → scoped Device-JWT), Whitelist-Sync (name, speciesId, color, level, xp, stats, userStats)

**Server + Web-App (Express + Postgres, Traefik-TLS, Authentik OIDC optional + lokale Argon2id-Auth):**
- Retro-Login (SSO + lokaler Account) und Companion-Verwaltung im Dashboard (Sprite-Karten-Auswahl, Farben, Name, Live-Vorschau, Stats)
- Geräte-Verwaltung: Pairing-Button + Liste verbundener Geräte mit Widerrufen (`/api/devices`, `/api/devices/revoke`)
- Extension-Downloads (`/download/`), Pairing-Seite `/extension/verbinden`
- **PWA**: `manifest.webmanifest` + `sw.js` (Cache-first-Shell, API network-only) + Icons — mobil installierbar ("Zum Home-Bildschirm"), Dark Theme, `theme-color`
- **Admin-Panel** (`/admin`, Session + `is_admin` via ENV `ADMIN_USERNAMES` oder Admin-API): Übersicht, Registrierung an/aus (`registration_open`), **Einladungsmodell** (invite-only; Codes `OB-XXXX-XXXX-XXXX`, nur SHA-256 in DB, TTL/max_uses/revoke), Benutzerverwaltung (Admin-Flag, Account-Löschung mit Kaskade), Sprite-Debug-Seite
- **Minigames erweitert** (Extension): Hub `games.html` + **Jump & Run v3** (6 Level à 45–120 s mit steigender Schwierigkeit, Blöcke/Lücken, Gravitations- & Flug-Zonen, Leertaste zum Springen/Halten-Fliegen, Companion als Spielfigur), **Companion VS Tickets & Staub** (Wellen-Battle, Vakuum + 🧹-Türme, 3 Herzen, Boss jede 5. Welle), **Farm v3 Idle-Game** (8 Kulturen 🥕 30 s … 🐉 4 h, Währung 🪙: Ernte → Inventar → verkaufen, Shop für Saatgut/Boden/Gießkanne, Start-Saatgut für alle Kulturen, persistenter Boden pro Feld, Prestige ab aktuellem L5 mit komplettem Reset außer Feldgröße + permanentem Bonus, zeitstempelbasiertes Offline-Wachstum + Offline-Banner, Best-Liste). Companion-Sprite in jedem Spiel; XP/Best-Scores über `gameResult`-Hub. Regeln als UMD-Libs (`gamerun/battle/farm.js`) mit Unit-Tests
- **UI/UX-Polish**: NaN-Hunger-Fix (Legacy-Sanitize), Same-Tab-Navigation in der Extension, Pinnwand-Sticker (Emoji-Picker), lokaler Kalender ohne Veröffentlichen, konfigurierbare Trinken/Fokus-Timer in den Optionen
- **Sozial** (`/social` in der Web-App): Freunde (Anfrage/Annehmen/Entfernen, Gegenanfrage auto-accept), Companion-Besuche (protokolliert + Sprite-Ansicht), Bestenliste global/Freunde nach XP, **Pinnwand auf der Companion-Seite** (asynchron) + **E2E-Chat online-only** (WebCrypto ECDH+AES-GCM, SSE-Relay, 409 bei offline, serverseitig nichts gespeichert)

**Mobile-UX:** viewport-Meta auf allen Extension-Seiten und im Web, Touch-Targets ≥ 44 px, flüssige Breite (max 480 px), `safe-area-inset`, 16-px-Inputs (kein iOS-Zoom), `touch-action: manipulation`, Guard-Test in `npm test`.

## 2. Was v0.4.0 neu liefert

1. **Retro-Sprite-Restyling**: handgetunte Pixel-Maps statt weicher Formen — Schleim (klassischer Blob mit Shine/Dither), Fuchs/Kitsune (spitze Ohren mit dunkler Spitze + weisser Kern, weisse Schnauze, Schwanz mit weisser Spitze), Eevee (grosser gezackt-geditherter Ruff, lange Ohren mit dunklen Spitzen), Katze (rosa Ohren innen, Schnurrhaare, rosa Nase, Stirnstreifen). Alle mit 1-px-Outline, Glint-Augen, Mood-Mund (smile/frown/flat), eat/pet/walk/sleep-Animationen. Dev-Übersicht: `ui/sprites.html`.
2. **UI/UX-Redesign**: durchgängiges Retro-8-Bit-Theme (Pixel-Font-Header, harte Kanten, Scanline-Stage, chunky Buttons) in Extension **und** Web-Dashboard.
3. **Login & Companion-Management**: Login als „PRESS START"-Card (SSO + lokal), Dashboard mit Buddy-Stage, Sprite-Karten statt Select, Geräte-Liste mit Widerrufen.
4. **Mobile**: siehe oben + PWA-Installierbarkeit des Dashboards.

## 3. Roadmap (priorisiert)

| # | Feature | Aufwand | Notizen |
|---|---------|---------|---------|
| P1 | Reminder-Settings-UI (Intervall, „Nicht stören") | klein | Defaults heute fix 60/90 min; lokal, nie gesendet |
| P1 | Sync-Konflikte definieren (last-write-wins vs. per-Feld-Merge, Offline-Queue) | mittel | HANDOVER §6 offen |
| P1 | DSGVO-Texte + Impressum auf der gehosteten Seite | klein | Account-Löschung existiert bereits serverseitig |
| P2 | Arena-Modus (rundenbasierte PvP-Kämpfe, asynchron über Server, WS/SSE-Live) | gross | Mapping Care-Stats→Kampfwerte, HP-Modell, Sync-Protokoll, Balancing — Wellen-Battle gegen Office-Gegner ist als lokales Minigame gebaut |
| P2 | Social-Erweiterung (Arena-Einladungen, Blockieren/Moderation) | mittel | Pinnwand + E2E-Chat sind gebaut; Arena-Einladungen offen |
| P2 | Sound (kleine 8-Bit-SFX: Füttern, Level-up, Alarm) | mittel | lokal in der Extension, mute-Option |
| P3 | Künstler-Pixel-Art (32×32 Sheets + JSON-Atlas, Lizenz exklusiv) | extern | Dev-Sprites bleiben bis dahin (HANDOVER §2.8) |
| P3 | Extension auf Android (Firefox Mobile) | mittel | Popup-UX auf Touch prüfen |
| P3 | Store-Listings (Chrome Web Store / Edge / AMO) | mittel | Firefox-Packaging mit `manifest.firefox.json` existiert |
| P4 | Monetarisierung | offen | nicht besprochen |

## 4. Technische Schulden / Guards

- `server/lib/species.js` ist bewusstes Duplikat von `extension/lib/species.js` — bei Änderungen BEIDE pflegen (oder Sync-Test schärfen).
- `server/web/vendor/render.js` wird von `scripts/pack-extensions.sh` aus `extension/ui/render.js` gebaut (gitignored).
- Burn-after-writing: Source-Guard-Test stellt sicher, dass `burn.js` keinen Storage-/Netzwerkzugriff hat.
