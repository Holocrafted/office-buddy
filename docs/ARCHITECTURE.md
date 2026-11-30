# Office Buddy — Phase 2: Server-Architektur (Entscheidungsdokument, Rev. 2)

## Komponenten

| Komponente | Entscheidung | Alternativen |
|---|---|---|
| Reverse Proxy / TLS | **Traefik v3** (label-basierte dynamische Config, Let's Encrypt via `certresolver=le`) | Caddy, nginx |
| Identity Provider | **Authentik** (self-hosted, OIDC) — **optional** | Authelia, Keycloak |
| Interne Benutzerverwaltung | **Ja, als Alternative** — Argon2id-Hashes (`@node-rs/argon2`), `AUTH_MODE=oidc\|local\|both` (Default: `both`) | — |
| App-Server | Node.js + Express (plain JS, kein Build-Step) | Python/FastAPI |
| Datenbank | **Postgres 16** (eigener Compose-Service `db`) — SQLite nur als Dev-Fallback | SQLite (abgelegt: zu wenig mature für Arena/Social-Nebenläufigkeit in Phase 3) |
| Orchestrierung | docker compose | — |

## Topologie

```
                 ┌──────── Traefik (80/443, TLS via LE) ────────┐
  Host(`DOMAIN`) ──► app (Express, intern :3000)                  │
  Host(`id.DOMAIN`) ► authentik-server (:9000)                    │
                      └──────────────────────────────────────────┘
   compose: traefik, app, db (Postgres), authentik-server/worker/db/redis
```

Hinweis: die ausgelieferte `docker-compose.yml` enthält App (GHCR-Image, Default `latest`) + Postgres (`db`); das erweiterte Compose zusätzlich mit Traefik/Authentik ist als Beispiel in der README dokumentiert.

## Auth — zwei gleichwertige Modi

1. **OIDC via Authentik** (`AUTH_MODE=oidc|both`): Authorization Code Flow, Session-Cookie. Issuer: `https://id.<domain>/application/o/office-buddy/`.
2. **Lokal** (`AUTH_MODE=local|both`): `POST /api/auth/register` / `/api/auth/login` mit **Argon2id**-Passwort-Hash. Gleicher Session-Cookie, gleiche Rechte.

DSGVO: beides self-hosted auf dem eigenen Server; Account-Löschung löscht alle serverseitigen Daten (inkl. device_tokens, sync_state).

## Pairing & Device-Token

1. Extension öffnet bei `onInstalled` `https://<domain>/extension/verbinden?t=<one-time-token>`.
2. Nicht eingeloggt → Redirect zum Login (OIDC oder lokal, je nach AUTH_MODE).
3. Seite claimt Token (einmalig, 5 Min, nur HTTPS) → `POST /api/pairing/claim`.
4. Extension pollt `GET /api/pairing/poll?token=…` → einmalig **scoped Device-JWT (HS256, Scope `sync`, 30 Tage)**, JTI in Postgres, widerrufbar (`POST /api/devices/revoke`).

## Sync-API

- `POST /api/sync` (Bearer Device-Token): serverseitige **Whitelist-Validierung** — nur `name, speciesId, color, level, xp, stats, userStats`; Rest wird mit 422 abgelehnt.
- `GET /api/sync?since=<ts>`: Delta via `updated_at`.
- Phase 3: WebSocket/SSE für Arena-Live auf derselben App (Postgres als store + pg-notify möglich).
