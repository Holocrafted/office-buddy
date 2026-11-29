# Images & Deploy auf den eigenen Server

CI/CD: `ci.yml` (Tests bei jedem PR/Push) → `docker-build.yml` (Image nach GHCR). Der Deploy selbst erfolgt **manuell vom Server aus**.

Die `docker-compose.yml` im Repo enthält **App + Postgres (`db`)** — die App zieht das Image aus GHCR, die DB läuft als eigener Container im Volume `app_db`. Reverse Proxy läuft auf dem Server selbst (bestehende Infrastruktur) und wird über die `.env` konfiguriert. Den vollen Stack zusätzlich mit Traefik + Authentik als docker-compose-Beispiel findest du in der [README.md](../README.md).

## Image-Tags

Jeder gepushte Build bekommt **immer** den Tag `latest` — plus:

| Tag | Wann |
|---|---|
| `latest` | jeder Build (push auf `main`, Tag `v*`, manueller Dispatch) |
| `main` / Branch-Name | push auf Branch |
| `sha-<hash>` | jeder Build (exakter Commit) |
| `vX.Y.Z`, `vX.Y` | bei Git-Tag `v*` |

Image: `ghcr.io/<owner>/office-buddy/server` (z. B. `ghcr.io/holocrafted/office-buddy/server:latest`)

Bauen ausgelöst durch: Push auf `main`, Tag `v*`, oder manuell via Actions → Docker-Image → Run workflow. Bei PRs läuft nur ein Build-Check ohne Push.

GHCR-Package öffentlich machen (Repo → Packages → `server` → Package settings → Change visibility → Public), dann braucht der Server keinen Login. Sonst einmalig: `echo <PAT mit read:packages> | docker login ghcr.io -u <user> --password-stdin`.

## Server einmalig vorbereiten

```bash
sudo mkdir -p /opt/office-buddy && sudo chown "$USER" /opt/office-buddy
cd /opt/office-buddy
git clone https://github.com/Holocrafted/office-buddy.git . && git checkout build   # liefert docker-compose.yml (nur App) + .env.example
cp .env.example .env   # anpassen — komplettes Beispiel siehe README.md
# .env-Kern: DOMAIN, AUTH_MODE=local (erster Test), APP_PORT, APP_BASE_URL,
# SESSION_SECRET, DEVICE_TOKEN_SECRET, APP_POSTGRES_PASSWORD,
# DATABASE_URL — WICHTIG: literal eintragen ohne ${...} (env_file wird nicht interpoliert),
# z. B. postgres://office:<passwort>@db:5432/office_buddy; bei externer Postgres deren Host
# APP_IMAGE nur setzen zum Pinnen/Rollback (Default in compose: ghcr.io/holocrafted/office-buddy/server:latest)
# Voraussetzungen: docker + compose-Plugin, curl
```

Die `.env` liegt nur auf dem Server (gitignored).

## Deploy (vom Server aus)

```bash
ssh <server>
cd /opt/office-buddy
docker compose -f docker-compose.yml -f docker-compose.traefik.yml pull app
docker compose -f docker-compose.yml -f docker-compose.traefik.yml up -d
docker image prune -f
docker compose ps
set -a; . ./.env; set +a
curl -fsS "https://${DOMAIN}/health"    # über Traefik -> {"ok":true,...}
```

Die App veröffentlicht keinen Host-Port — sie ist nur über Traefik erreichbar (Override `docker-compose.traefik.yml`, Netzwerk `web`). Debug im Container: `docker compose exec app wget -qO- "http://127.0.0.1:${APP_PORT:-3000}/health"`.

Läuft auf dem Server bereits ein eigener Traefik (Docker-Provider aktiv, externes Netzwerk `web`), nutzt du den Override `docker-compose.traefik.yml`:

```bash
docker compose -f docker-compose.yml -f docker-compose.traefik.yml pull app
docker compose -f docker-compose.yml -f docker-compose.traefik.yml up -d
set -a; . ./.env; set +a
curl -fsS "https://${DOMAIN}/health"
```

Der Override hängt nur die App an das Netzwerk `web` und setzt die Traefik-Labels (`Host(\`${DOMAIN}\`)`, `entrypoints=websecure`, `tls.certresolver=${TRAEFIK_CERTRESOLVER:-le}` — Resolver-Namen ggf. in der `.env` anpassen). Ohne eigenen Proxy kannst du in `docker-compose.yml` temporär `ports: - "${APP_PORT:-3000}:${APP_PORT:-3000}"` eintragen (Host-Port muss frei sein).

## DB-Backup

```bash
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-office}" "${POSTGRES_DB:-office_buddy}" > backup-$(date +%F).sql
```

## Smoke-Test gegen den Live-Server

```bash
BASE="https://${DOMAIN}" node scripts/smoke-test.js    # lokal ohne Proxy: erst ports-Mapping temporär aktivieren, dann BASE=http://127.0.0.1:${APP_PORT:-3000}
```

## Rollback

Alten Tag deployen — in der `.env` z. B. `APP_IMAGE=ghcr.io/holocrafted/office-buddy/server:sha-<hash>` oder `...:v0.2.0` setzen und die Deploy-Befehle oben wiederholen.

## Hinweise

- Traefik/Let's Encrypt entfällt im minimalen Compose — TLS macht der vorhandene Proxy des Servers (oder `APP_BASE_URL` + `APP_PORT` direkt).
- `DOMAIN` muss öffentlich auf den Server zeigen, wenn die App unter `https://${DOMAIN}` laufen soll (OIDC-Callbacks, Pairing-URL).
