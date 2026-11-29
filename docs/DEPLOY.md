# Images & Deploy auf den eigenen Server

CI/CD-Kette: `ci.yml` (Tests bei jedem PR/Push) → `docker-build.yml` (Image nach GHCR). Der Deploy selbst erfolgt **manuell vom Server aus**.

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
git clone https://github.com/Holocrafted/office-buddy.git .   # nur für docker-compose.yml, oder Datei manuell kopieren
cp .env.example .env   # anpassen: DOMAIN, Secrets, APP_IMAGE=ghcr.io/Holocrafted/office-buddy/server:latest
# Voraussetzungen: docker + compose-Plugin, curl
```

Die `.env` liegt nur auf dem Server (gitignored). `APP_IMAGE` zeigt auf das GHCR-Image; lokal/dev bleibt der Default `office-buddy-app:local` mit `build: ./server` unverändert.

## Deploy (vom Server aus)

```bash
ssh <server>
cd /opt/office-buddy
docker compose pull app                 # zieht APP_IMAGE (latest)
docker compose up -d --no-build         # kein lokaler Build
docker image prune -f
# Health-Check (nach set -a; . ./.env):
curl -kfsS --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/health"
docker compose ps
```

Der Deploy legt ein leeres `server/`-Verzeichnis an (falls nicht vorhanden), damit Compose den Build-Context mit `--no-build` nicht anfassen muss: `mkdir -p server`.

## Rollback

Alten Tag deployen — in der `.env` z. B. `APP_IMAGE=ghcr.io/Holocrafted/office-buddy/server:sha-<hash>` oder `...:v0.2.0` setzen und die Deploy-Befehle oben wiederholen.

## Hinweise

- Traefik lädt Zertifikate via Let's Encrypt; `DOMAIN` muss öffentlich auf den Server zeigen.
- `docker compose up --build` lokal baut weiterhin aus `./server` (Default-Image `office-buddy-app:local`).
