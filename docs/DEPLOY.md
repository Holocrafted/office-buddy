# Images & Deploy auf den eigenen Server

CI/CD: `ci.yml` (Tests bei jedem PR/Push) → `docker-build.yml` (Image nach GHCR). Der Deploy selbst erfolgt **manuell vom Server aus**.

Die `docker-compose.yml` im Repo enthält **nur die App** und zieht das Image aus GHCR. Datenbank und Reverse Proxy laufen auf dem Server selbst (bestehende Infrastruktur) und werden über die `.env` konfiguriert. Den vollen Stack (Traefik + Postgres + Authentik) als docker-compose-Beispiel findest du in der [README.md](../README.md).

## Image-Tags

Jeder gepushte Build bekommt **immer** den Tag `latest` — plus:

| Tag | Wann |
|---|---|
| `latest` | jeder Build (push auf `main`, Tag `v*`, manueller Dispatch) |
| `main` / Branch-Name | push auf Branch |
| `sha-<hash>` | jeder Build (exakter Commit) |
| `vX.Y.Z`, `vX.Y` | bei Git-Tag `v*` |

Image: `ghcr.io/<owner>/office-buddy/server` (z. B. `ghcr.io/Holocrafted/office-buddy/server:latest`)

Bauen ausgelöst durch: Push auf `main`, Tag `v*`, oder manuell via Actions → Docker-Image → Run workflow. Bei PRs läuft nur ein Build-Check ohne Push.

GHCR-Package öffentlich machen (Repo → Packages → `server` → Package settings → Change visibility → Public), dann braucht der Server keinen Login. Sonst einmalig: `echo <PAT mit read:packages> | docker login ghcr.io -u <user> --password-stdin`.

## Server einmalig vorbereiten

```bash
sudo mkdir -p /opt/office-buddy && sudo chown "$USER" /opt/office-buddy
cd /opt/office-buddy
git clone https://github.com/Holocrafted/office-buddy.git . && git checkout build   # liefert docker-compose.yml (nur App) + .env.example
cp .env.example .env   # anpassen — komplettes Beispiel siehe README.md
# .env-Kern: DOMAIN, AUTH_MODE=local (erster Test), APP_PORT, APP_BASE_URL,
# SESSION_SECRET, DEVICE_TOKEN_SECRET, DATABASE_URL (zeigt auf die vorhandene Postgres,
# z. B. postgres://office:geheim@host.docker.internal:5432/office_buddy)
# APP_IMAGE nur setzen zum Pinnen/Rollback (Default in compose: ghcr.io/Holocrafted/office-buddy/server:latest)
# Voraussetzungen: docker + compose-Plugin, curl
```

Die `.env` liegt nur auf dem Server (gitignored).

## Deploy (vom Server aus)

```bash
ssh <server>
cd /opt/office-buddy
docker compose pull app                 # zieht APP_IMAGE (Default: latest)
docker compose up -d                    # minimales Compose: kein build nötig
docker image prune -f
curl -fsS "http://127.0.0.1:${APP_PORT:-3000}/health"    # -> {"ok":true,...}
docker compose ps
```

Läuft auf dem Server bereits ein eigener Reverse Proxy (z. B. Traefik), kann die App daran angehängt werden — die nötigen Labels stehen im erweiterten Compose in der README. Ohne eigenen Proxy ist die App über `ports: ${APP_PORT:-3000}:3000` erreichbar.

## Smoke-Test gegen den Live-Server

```bash
BASE="https://${DOMAIN}" node scripts/smoke-test.js    # bzw. http://127.0.0.1:${APP_PORT:-3000}
```

## Rollback

Alten Tag deployen — in der `.env` z. B. `APP_IMAGE=ghcr.io/Holocrafted/office-buddy/server:sha-<hash>` oder `...:v0.2.0` setzen und die Deploy-Befehle oben wiederholen.

## Hinweise

- Traefik/Let's Encrypt entfällt im minimalen Compose — TLS macht der vorhandene Proxy des Servers (oder `APP_BASE_URL` + `APP_PORT` direkt).
- `DOMAIN` muss öffentlich auf den Server zeigen, wenn die App unter `https://${DOMAIN}` laufen soll (OIDC-Callbacks, Pairing-URL).
