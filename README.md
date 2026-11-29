# office-buddy

Pixeliger Office-Companion im Tamagotchi-Stil — Manifest-V3-Browser-Extension (Chrome/Edge/Firefox, lokal-first) plus selbst gehosteter Sync-Server (Express + Postgres + Authentik OIDC, optional lokale Argon2id-Auth).

- Konzept & Spezifikation: [docs/HANDOVER.md](docs/HANDOVER.md)
- Server-Architektur: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Server-Setup & Deploy: [docs/DEPLOY.md](docs/DEPLOY.md)

## Tests

```bash
npm test                  # Extension-Unit-Tests (10/10)
npm run test:server       # Server-Lib-Unit-Tests (8/8, braucht: npm install --prefix server)
npm run test:integration  # Integrationstest: Server in-process gegen echte Postgres (braucht DATABASE_URL)
npm run test:all          # alles zusammen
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
docker compose -f docker-compose.yml -f docker-compose.traefik.yml pull
docker compose -f docker-compose.yml -f docker-compose.traefik.yml up -d
docker image prune -f
set -a; . ./.env; set +a
curl -fsS "https://${DOMAIN}/health"    # über Traefik -> {"ok":true,...}
```

Die App veröffentlicht **keinen Host-Port** — erreichbar nur über Traefik (Netzwerk `web`, Override `docker-compose.traefik.yml`). Debug direkt im Container: `docker compose exec app wget -qO- "http://127.0.0.1:${APP_PORT:-3000}/health"`. Ohne eigenen Proxy kannst du in der Compose temporär `ports: - "${APP_PORT:-3000}:${APP_PORT:-3000}"` eintragen (Host-Port muss frei sein).

### Mit bereits laufendem Traefik (externes Netzwerk `web`)

Liegt auf dem Server schon ein Traefik mit Docker-Provider und dem Netzwerk `web`, hängt die App
über den Override `docker-compose.traefik.yml` daran (Router `Host(\`${DOMAIN}\`)`, TLS via
`certresolver=${TRAEFIK_CERTRESOLVER:-le}`):

```bash
docker compose -f docker-compose.yml -f docker-compose.traefik.yml pull app
docker compose -f docker-compose.yml -f docker-compose.traefik.yml up -d
curl -fsS "https://${DOMAIN}/health"    # nach . ./.env
```

### .env-Beispiel

```bash
# --- Allgemein ---
DOMAIN=office-buddy.example.com

# --- Auth-Modus: oidc (nur Authentik) | local (nur intern) | both (Default) ---
# erster Test ohne Authentik: local
AUTH_MODE=local

# --- Postgres (db-Service) — Passwort hier UND in DATABASE_URL identisch literal eintragen
#     (env_file wird von compose NICHT interpoliert, keine ${...} in DATABASE_URL!);
#     nur [a-zA-Z0-9] im Passwort oder in DATABASE_URL URL-kodieren; Werte mit $ quoten ---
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
# Datenbank: LITERAL eintragen (kein ${...}), z. B. postgres://office:change-me@db:5432/office_buddy;
# bei eigener externer Postgres hier auf deren Host zeigen (z. B. host.docker.internal:5432)
DATABASE_URL=postgres://office:change-me@db:5432/office_buddy

# --- Nur für erweitertes Compose: OIDC via Authentik (id.${DOMAIN}) ---
OIDC_ISSUER=https://id.${DOMAIN}/application/o/office-buddy/
OIDC_CLIENT_ID=office-buddy
OIDC_CLIENT_SECRET=change-me-from-authentik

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

- Extension laden: Chrome/Edge `chrome://extensions` → entpackt laden → `extension/`; Firefox: `cp extension/manifest.firefox.json` über `extension/manifest.json` kopieren, dann `about:debugging` → Temporary Add-on
- Server lokal: erweitertes Compose oben (`docker compose up -d --build`), dann `scripts/smoke-test.js` mit `BASE=http://localhost:3000`
