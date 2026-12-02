# office-buddy

Pixeliger Office-Companion im Tamagotchi-Stil — Manifest-V3-Browser-Extension (Chrome/Edge/Firefox, lokal-first) plus selbst gehosteter Sync-Server (Express + Postgres + Authentik OIDC, optional lokale Argon2id-Auth).

- Konzept & Spezifikation: [docs/HANDOVER.md](docs/HANDOVER.md)
- Feature-Plan / Roadmap: [docs/FEATURE-PLAN.md](docs/FEATURE-PLAN.md)
- Server-Architektur: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Server-Setup & Deploy: [docs/DEPLOY.md](docs/DEPLOY.md)

## Tests

```bash
npm test                  # Extension-Unit-Tests inkl. UI/Mobile/Admin-Guards (30/30)
npm run test:background   # MV3-Background in simuliertem Service Worker: Message-Hub, Alarme, Pairing, Firefox-Modus (16/16)
npm run test:server       # Server-Lib-Unit-Tests inkl. invitations/settings (13/13, braucht: npm install --prefix server)
npm run test:integration  # Integrationstest: Server in-process gegen echte Postgres (39/39, inkl. Admin/Einladungen, braucht DATABASE_URL)
npm run test:all          # alles zusammen

## Web-App (Dashboard auf dem Server)

Nach dem Login (`/` bzw. SSO via Authentik) zeigt die Webseite ein Dashboard im Retro-8-Bit-Look: Companion anlegen/ändern (Name, **Spezies als Sprite-Karten**, Farbe — serverseitig validiert in `server/lib/species.js`) inkl. animierter Live-Vorschau und Stats, **Geräte-Liste mit Widerrufen** (`GET /api/devices`, `POST /api/devices/revoke`), sowie **Extension-Download & Pairing**. Das Dashboard ist als **PWA** installierbar (mobil: `manifest.webmanifest` + `sw.js` + Icons, viewport/theme-color, Touch-Targets ≥ 44 px):

- `GET /api/species`, `GET /api/me` (Session), `POST /api/companion` (Session) — Companion wird in `sync_state` gespeichert und über den Whitelist-Sync an gepaarte Extensions geliefert
- `GET /download/office-buddy-chrome.zip` + `GET /download/office-buddy-firefox.xpi` — Pakete werden beim Image-Build von `scripts/pack-extensions.sh` nach `server/web/download/` gebaut (lokal: `bash scripts/pack-extensions.sh`)
- „Gerät verbinden“: `POST /api/pairing/register` → Tab `/extension/verbinden?t=…` claimt den Token mit der Session; die Extension pollt `GET /api/pairing/poll`
- Extension-Optionen (`ui/options.html`): `serverUrl` setzen — erst dann öffnet die Extension beim Installieren automatisch das Pairing-Tab

## Benachrichtigungen (Extension)

Alle Benachrichtigungen laufen über `chrome.alarms` → `chrome.notifications` im Background; Klick auf eine Benachrichtigung öffnet immer das Popup. In den Optionen unter **🔔 Benachrichtigungen** ist jeder Typ einzeln an/aus schaltbar und parametrierbar (`settings.notifications`, gemerged in `lib/notifications.js`; Legacy `settings.reminders` wird migriert):

- 💧 **Trinken** (an/aus + Intervall in Min, Default 60)
- 🌙 **Pause** (an/aus + Intervall, Default 90)
- 📅 **Kalender-Termine** (an/aus + „Min vorher“, Default 30; einmalig pro Termin)
- 🥕 **Companion-Stat niedrig** (an/aus + Schwelle /100, Default 30; meldet sich einmalig pro Stat, Reset wenn wieder über Schwelle)
- 📌 **Pinnwand** (an/aus): Zähler `meta.boardUnread` im Sync (außerhalb der Whitelist — nur Anzahl, keine Inhalte); Notification bei Anstieg, Reset beim Lesen der eigenen Pinnwand (`board_seen_at`)

**Web-Benachrichtigungen** (auf `/social`, Notification-API + localStorage-Prefs): 💬 neue E2E-Chat-Nachricht (Badge am Freund + Notification **ohne Inhalt** — E2E) und 📌 neue Pinnwand-Einträge (Badge + Notification mit Snippet), jeweils nur bei Tab im Hintergrund.

## Minigames (Extension)

Über „🎮 Minigames“ im Popup kommt man zum Hub (`ui/games.html`) mit Best-Scores. Vier Spiele, jeweils mit Companion-Sprite (als Spielfigur bzw. Decal) und XP über den `gameResult`-Hub im Background (+10 % wenn der Companion `happy` ist, Best-Score lokal in `games`):

- **Klick bei Grün** (`minigame.html`): Reaktionsspiel, 5 Runden
- **Jump & Run** (`jump.html`): Auto-Runner im Geometry-Dash-Stil — der Companion rennt selbst (Sprite als Spielfigur), Tap/Klick/Leertaste = springen. **3 feste, deterministische Level** (Seed pro Level, für alle identisch; Fairness pro Hindernis geprüft + Auto-Player-Simulation in den Tests): L1 Lobby (rein), L2 Großraumbüro (+Doppelsprung, 🪙 Coins), L3 Chefetage (+bewegte Hindernisse, schneller). **Best-Liste pro Level** (Levelwahl zeigt 🏆 Best, In-Game-Best-Marker), Score = Distanz + Coins×50 + Completion-Bonus, XP via `gameResult` mit `meta.level`
- **VS Tickets, Staub & Meetings** (`battle.html`): Wave-Battle v2 auf **3 festen Office-Karten** (Lobby/Großraumbüro/Chefetage, deterministisch pro Seed): Wellen spawnen von selbst — 🌫️ Staub, 📄 Ticket-Gruppen, 📅 Meeting-Boss. Companion saugt automatisch; Tap auf Gegner = Vakuumstoß. **3 Turmtypen** (🧹 3⚡ / 🖨️ 6⚡ / 🗑️ 10⚡ mit Slow) auf 6 Slots, per Tap upgradbar bis L3; Währung ⚡ pro Kill + Wave-Bonus. Balance per Simulation getestet (Greedy schafft alle Maps, ohne Türme/Vakuum nicht). **Best pro Karte** + XP via `gameResult` mit `meta.level`
- **Farm** (`farm.html`): Idle-Game v2 — **8 Kulturen** mit langen Wachstumszeiten (🥕 30 s … 🐉 Drachenfrucht 4 h), Unlock über Farm-Level (15 Level, `bestLevel` bleibt). **Gießen (💧) = Speed-up**: +25 % sofortiger Fortschritt + 3× Wachstum für 60 s. **Boden-Upgrades** pro Feld (Stufe 1–5: +25 % Wachstum / +20 % Ertrag, kostet Farm-XP). **Prestige ab Level 5**: +25 % dauerhaftes Wachstum und +10 % Ertrag pro Prestige **und +1 Feld-Reihe** (bis 6 Reihen = bigger field), Saatgut bleibt erhalten. Zeitstempelbasiertes Wachstum = **offline-tauglich** (Offline-Banner mit Ernte-Summary), Companion als Decal, **Best-Liste** (Score = Prestige×10000 + Level×100 + XP) über den `gameResult`-Hub; Zustand persistent in `farm` (v1-Zustand wird migriert)

Reine Spielregeln liegen als testbare UMD-Libs in `extension/lib/{gamerun,battle,farm}.js`.

## Admin-Panel (`/admin`)

Nur für Admins (ENV `ADMIN_USERNAMES` — kommagetrennte Usernamen/Display-Namen — oder per Admin-API vergeben; alle `/api/admin/*`-Routen verlangen `is_admin`):

- **Übersicht**: Benutzer/Geräte/Companions/Einladungen, Auth-Modus, Registrierungs-Status
- **Registrierung umschalten**: `registration_open` (Setting in der `settings`-Tabelle, Seed via ENV `REGISTRATION_OPEN`). Auf **invite only** gestellt, akzeptiert `POST /api/auth/register` nur noch Anfragen mit gültigem Einladungscode (`invite`-Feld erscheint automatisch auf der Login-Seite); OIDC/SSO bleibt unberührt
- **Einladungen**: erstellen (TTL in Stunden optional, max. Nutzungen) — der Code (`OB-XXXX-XXXX-XXXX`) wird genau einmal angezeigt und nur als SHA-256-Hash gespeichert; Liste mit Widerrufen
- **Benutzer**: Liste mit Admin-Badge/Gerätezahl/Companion, Admin-Status setzen/entziehen, Account löschen (löscht alle serverseitigen Daten: sync_state, device_tokens, pairing_tokens, invitations)
- **Sprite-Debug**: die 8-Bit-Sprite-Übersicht liegt jetzt hier (`/admin/sprites.html`, iframe im Panel; Vendor-Dateien kommen aus `scripts/pack-extensions.sh` → `server/web/vendor/`)

## Sozial (`/social`)

Sozial-Features leben in der Web-App (Extension bleibt lokal-first; Sync-Whitelist unverändert — es werden keine Sozialdaten zur Extension gesendet):

- **Freunde**: Anfrage per Benutzername (`POST /api/social/requests`), Gegenanfrage akzeptiert automatisch; Annehmen/Ablehnen (`/api/social/requests/:id/accept|decline`), Entfernen (`DELETE /api/social/friends/:userId`)
- **Pinnwand (Message Board)**: asynchron, persistent — auf der Companion-Seite (`/social` → Freund besuchen) und als „Meine Pinnwand“. `GET/POST /api/social/board`, `DELETE /api/social/board/:id` (Autor oder Owner); lesen/schreiben nur für Owner + accepted friends, max 2000 Zeichen; **Emoji/Sticker-Picker** (reine Emoji-Posts werden groß gerendert)
- **E2E-Chat (online-only)**: Ende-zu-Ende verschlüsselt via WebCrypto (ECDH P-256 + AES-GCM, privater Schlüssel non-extractable in der IndexedDB, nur öffentlicher JWK auf dem Server in `chat_keys`); Presence + Relay per SSE (`GET /api/chat/stream`, `GET /api/chat/online`, `POST /api/chat/send` → **409 wenn der Freund offline ist**). Der Server relayed nur das Ciphertext-Envelope `{v,iv,ct}` und speichert **nichts**; Rate-Limit 30/10 s
- **Companion-Besuche**: `POST /api/social/visit/:userId` protokolliert den Besuch und liefert das Companion-Profil des Freunds (nur whitelisted Felder); `GET /api/social/visits` listet Besucher; in der UI (`/social`) wird der fremde Companion als Sprite gerendert
- **Bestenliste**: `GET /api/social/leaderboard?scope=global|friends` — nur Statistiken (Level/XP + Companion-Identität), sortiert nach XP; nie Burn/Kalender/Mood-Log
```

Integrationstest lokal (Postgres z. B. per `docker run -p 127.0.0.1:5432:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=office_buddy_test postgres:16-alpine`):

```bash
npm install --prefix server
DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/office_buddy_test npm run test:integration
```

## Server-Deploy (GHCR-Image, minimal)

Die `docker-compose.yml` im Repo enthält **App + Postgres (`db`)**: die App zieht das fertige Image aus GHCR
(Default `ghcr.io/holocrafted/office-buddy/server:latest` — jeder CI-Build bekommt den Tag `latest`;
zum Pinnen/Rollback `APP_IMAGE` in der `.env` setzen, z. B. `.../server:sha-abc1234` oder `...:v0.2.0`),
die DB läuft als eigener Container im Volume `app_db`. Reverse Proxy kommt vom Server selbst (z. B. bestehender Traefik), konfiguriert über die `.env`.

```bash
cd /opt/office-buddy            # enthält docker-compose.yml + .env
cp .env.example .env            # anpassen, siehe Beispiel unten
# Traefik? in docker-compose.yml Labels + networks.web einkommentieren (# entfernen)
docker compose pull
docker compose up -d
docker image prune -f
set -a; . ./.env; set +a
curl -fsS "https://${DOMAIN}/health"    # über Traefik -> {"ok":true,...}
```

**Eine Compose-Datei genügt**: `docker-compose.yml` enthält App + DB; die Traefik-Integration liegt als Kommentar direkt in der Datei — bei `app.labels`, der Zeile `# - web` unter `app.networks` und `networks.web` einfach das `#` entfernen. Router: Host-Regel auf `${DOMAIN}`, `entrypoints=websecure`, `tls.certresolver=${TRAEFIK_CERTRESOLVER:-le}` (in `.env` anpassbar). Die App veröffentlicht **keinen Host-Port** — erreichbar nur über Traefik (Netzwerk `web`). Debug direkt im Container: `docker compose exec app wget -qO- "http://127.0.0.1:${APP_PORT:-3000}/health"`. Ohne eigenen Proxy kannst du in der Compose temporär `ports: - "${APP_PORT:-3000}:${APP_PORT:-3000}"` einkommentieren (Host-Port muss frei sein).

### .env-Beispiel

```bash
# --- Allgemein ---
DOMAIN=office-buddy.example.com

# --- Auth-Modus: oidc (nur Authentik) | local (nur intern) | both (Default) ---
# erster Test ohne Authentik: local
AUTH_MODE=local

# --- Postgres (db-Service) — Werte mit $ quoten (z. B. '...'); die App nutzt die PG*-Env-Vars
#     aus der docker-compose.yml (haben Vorrang vor DATABASE_URL) ---
APP_POSTGRES_PASSWORD=change-me
POSTGRES_USER=office
POSTGRES_DB=office_buddy

# --- App (server/) ---
# APP_IMAGE nur setzen zum Pinnen/Rollback (Default in docker-compose.yml: ghcr.io/holocrafted/...:latest)
#APP_IMAGE=ghcr.io/holocrafted/office-buddy/server:sha-abc1234
APP_PORT=3000
APP_BASE_URL=https://${DOMAIN}
SESSION_SECRET=change-me-long-random
DEVICE_TOKEN_SECRET=change-me-long-random
DEVICE_TOKEN_TTL_DAYS=30
# DB zum db-Service des Standard-Compose: PG*-Env-Vars aus docker-compose.yml (Vorrang vor DATABASE_URL).
# DATABASE_URL nur fuer EXTERNE Postgres ohne db-Service bzw. das erweiterte Compose unten
# (literal, ohne ${...}, Sonderzeichen URL-kodieren):
#DATABASE_URL=postgres://office:geheim@host.docker.internal:5432/office_buddy

# --- Nur für erweitertes Compose: OIDC via Authentik (id.${DOMAIN}) ---
OIDC_ISSUER=https://id.${DOMAIN}/application/o/office-buddy/
OIDC_CLIENT_ID=office-buddy
OIDC_CLIENT_SECRET=change-me-from-authentik
# ID-Token-Signatur: RS256 (Default, braucht Signing Key in Authentik) oder HS256:
#OIDC_ID_TOKEN_ALG=RS256

# --- Nur für erweitertes Compose: Authentik ---
AUTHENTIK_SECRET_KEY=change-me-long-random
AUTHENTIK_POSTGRES_PASSWORD=change-me
AUTHENTIK_POSTGRES_USER=authentik
AUTHENTIK_POSTGRES_DB=authentik
AUTHENTIK_POSTGRES_HOST=authentik-db
AUTHENTIK_REDIS__HOST=authentik-redis
AUTHENTIK_LOG_LEVEL=info
```

## Erweitertes docker-compose (voller Stack: Traefik + Postgres + Authentik)

Für lokales Development oder einen komplett selbst verwalteten Stack (mit eigener Postgres und
Authentik unter `id.${DOMAIN}`, TLS via Let's Encrypt). Die App baut hier lokal aus `./server`
(statt GHCR-Image) und hängt an Traefik:

```yaml
services:
  traefik:
    image: traefik:v3.1
    restart: unless-stopped
    command:
      - "--providers.docker=true"
      - "--providers.docker.exposedbydefault=false"
      - "--entrypoints.web.address=:80"
      - "--entrypoints.websecure.address=:443"
      - "--entrypoints.web.http.redirections.entrypoint.to=websecure"
      - "--entrypoints.web.http.redirections.entrypoint.scheme=https"
      - "--certificatesresolvers.le.acme.tlschallenge=true"
      - "--certificatesresolvers.le.acme.email=admin@${DOMAIN:?DOMAIN fehlt in .env}"
      - "--certificatesresolvers.le.acme.storage=/letsencrypt/acme.json"
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - traefik_le:/letsencrypt

  app:
    build: ./server
    image: ${APP_IMAGE:-office-buddy-app:local}
    restart: unless-stopped
    env_file:
      - .env
    depends_on:
      - db
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.app.rule=Host(`${DOMAIN}`)"
      - "traefik.http.routers.app.entrypoints=websecure"
      - "traefik.http.routers.app.tls.certresolver=le"
      - "traefik.http.services.app.loadbalancer.server.port=3000"

  db:
    image: postgres:16-alpine
    restart: unless-stopped
    env_file:
      - .env
    volumes:
      - app_db:/var/lib/postgresql/data

  authentik-server:
    image: ghcr.io/goauthentik/server:2025.8
    restart: unless-stopped
    command: server
    env_file:
      - .env
    volumes:
      - authentik_media:/media
    depends_on:
      - authentik-db
      - authentik-redis
    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.authentik.rule=Host(`id.${DOMAIN}`)"
      - "traefik.http.routers.authentik.entrypoints=websecure"
      - "traefik.http.routers.authentik.tls.certresolver=le"
      - "traefik.http.services.authentik.loadbalancer.server.port=9000"

  authentik-worker:
    image: ghcr.io/goauthentik/server:2025.8
    restart: unless-stopped
    command: worker
    env_file:
      - .env
    depends_on:
      - authentik-db
      - authentik-redis

  authentik-db:
    image: postgres:16-alpine
    restart: unless-stopped
    env_file:
      - .env
    volumes:
      - authentik_db:/var/lib/postgresql/data

  authentik-redis:
    image: redis:7-alpine
    restart: unless-stopped
    volumes:
      - authentik_redis:/data

volumes:
  traefik_le:
  app_db:
  authentik_media:
  authentik_db:
  authentik_redis:
```

Lokal damit: `cp .env.example .env` (DATABASE_URL auf `db:5432` lassen), `docker compose up -d --build`,
dann Smoke-Test: `BASE=http://localhost:3000 node scripts/smoke-test.js`.

## CI/CD

- `.github/workflows/ci.yml` — bei jedem PR/Push auf `main`: Unit-Tests + Integrationstest (Postgres als Service-Container)
- `.github/workflows/docker-build.yml` — baut `server/` als Docker-Image und pusht nach `ghcr.io/<owner>/office-buddy/server`; **jeder gepushte Build bekommt immer den Tag `latest`** (plus Branch, `sha-<hash>`, SemVer bei `v*`-Tags); bei PRs nur Build-Check ohne Push
- Deploy erfolgt manuell vom Server aus (`docker compose pull` + `up -d --no-build` auf das `latest`-Image) — siehe [docs/DEPLOY.md](docs/DEPLOY.md)

## Entwicklung

- Extension laden: Chrome/Edge `chrome://extensions` → Entwicklermodus → entpackt laden → `extension/`; Firefox: `scripts/pack-firefox.sh` baut `dist/office-buddy-firefox/` (manifest.firefox.json wird zu manifest.json), dann `about:debugging` → „Dieser Firefox“ → „Temporäres Add-on laden“ → `dist/office-buddy-firefox/manifest.json`. WICHTIG: In Firefox das **Chrome-Manifest nicht direkt** laden — Firefox kennt kein `background.service_worker`, der Background läuft dann nicht und das Addon reagiert nicht.
- Server lokal: erweitertes Compose oben (`docker compose up -d --build`), dann `scripts/smoke-test.js` mit `BASE=http://localhost:3000`
