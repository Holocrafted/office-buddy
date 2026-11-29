# Deploy auf den eigenen Server

CI/CD-Kette: `ci.yml` (Tests) → `docker-build.yml` (Image nach GHCR) → `deploy.yml` (SSH-Deploy auf den Server).

## Einmalig einrichten

### 1. GitHub-Secrets (Repo → Settings → Secrets and variables → Actions)

| Secret | Pflicht | Bedeutung |
|---|---|---|
| `DEPLOY_HOST` | ja | Hostname/IP des Servers |
| `DEPLOY_USER` | ja | SSH-Benutzer (muss Docker-Rechte haben, z. B. in Gruppe `docker`) |
| `DEPLOY_SSH_KEY` | ja | privater SSH-Key eines dedizierten Deploy-Keys (Inhalt der Datei, mit Zeilenumbruch am Ende) |
| `DEPLOY_PORT` | nein | SSH-Port, Default `22` |
| `DEPLOY_PATH` | nein | Zielverzeichnis auf dem Server, Default `/opt/office-buddy` |
| `DEPLOY_GHCR_USER` / `DEPLOY_GHCR_TOKEN` | nein | nur nötig, wenn das GHCR-Package **privat** ist (PAT mit `read:packages`) |

Deploy-Key anlegen und eintragen:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/office_buddy_deploy -N '' -C 'office-buddy-deploy'
# Public Key auf dem Server in ~/.ssh/authorized_keys des DEPLOY_USER eintragen,
# privaten Key als Secret DEPLOY_SSH_KEY im Repo hinterlegen
```

GHCR-Package öffentlich machen (Repo → Packages → `server` → Package settings → Change visibility → Public), dann ist kein GHCR-Login auf dem Server nötig.

### 2. Server vorbereiten

```bash
sudo mkdir -p /opt/office-buddy && sudo chown "$USER" /opt/office-buddy
cd /opt/office-buddy
cp <repo>/.env.example .env   # dann anpassen: DOMAIN, Secrets, APP_IMAGE=ghcr.io/<owner>/office-buddy/server:latest
# Voraussetzungen: docker + compose-Plugin, curl
```

Die `.env` liegt nur auf dem Server (gitignored) und wird vom Deploy nicht überschrieben.

## Ablauf

1. Push auf `main` (oder Tag `v*`): `docker-build.yml` baut `server/` und pusht `ghcr.io/<owner>/office-buddy/server` mit Tags `main`/`sha-<hash>`/`latest` (bzw. SemVer beim Tag).
2. Nach erfolgreichem Build startet `deploy.yml` automatisch (`workflow_run`): kopiert `docker-compose.yml` per SCP nach `$DEPLOY_PATH`, dann per SSH:
   - `docker compose pull app` (zieht `APP_IMAGE` = GHCR-Image)
   - `docker compose up -d --no-build` (kein lokaler Build auf dem Server)
   - `docker image prune -f`
   - Health-Check: `curl --resolve $DOMAIN:443:127.0.0.1 https://$DOMAIN/health` (30 Versuche à 2 s)
3. Manueller Deploy eines bestimmten Tags: Actions → Deploy → Run workflow → `tag` (z. B. `sha-abc1234` oder `v0.2.0`). Das ist auch der Rollback: alten Tag erneut deployen.

## Hinweise

- Lokal/dev bleibt `docker compose up --build` mit `build: ./server` und Default-Image `office-buddy-app:local` unverändert; `APP_IMAGE` in der `.env` schaltet nur die Image-Quelle um.
- Auf dem Server genügt `docker-compose.yml` + `.env` — der Deploy legt ein leeres `server/`-Verzeichnis an, damit Compose den Build-Context nicht anfasst (`--no-build`).
- Traefik lädt Zertifikate via Let's Encrypt; `DOMAIN` muss öffentlich auf den Server zeigen.
