# Office Buddy — Phase 2: Server-Architektur (Entscheidungsdokument)

## Komponenten

| Komponente | Entscheidung | Alternativen |
|---|---|---|
| Reverse Proxy / TLS | Caddy (Auto-HTTPS via Let's Encrypt) | nginx |
| Identity Provider | Authentik (self-hosted, OIDC) | Authelia, Keycloak |
| App-Server | Node.js + Express (plain JS, kein Build-Step) | Python/FastAPI |
| Datenbank | SQLite via better-sqlite3 (eigenes Docker-Volume) | Postgres als Compose-Service |
| Orchestrierung | docker compose | — |

## Topologie

```
                    ┌──────────── Caddy (80/443, TLS) ────────────┐
   https://<domain> ─► app (Express, intern :3000)                │
   https://id.<domain> ► authentik-server (:9000)                  │
                       └──────────────────────────────────────────┘
        │                                                            │
        ▼                                                            ▼
  docker compose: app, authentik-server, authentik-worker,          │
  authentik-db (Postgres), authentik-redis, Volumes (SQLite, Caddy)  │
```

## Auth-Fluss (Abweichung zur Phase-1-Spec: Authentik statt eigenem Argon2id-Login)

1. **Web-App:** OIDC Authorization Code Flow gegen Authentik (`https://id.<domain>/application/o/office-buddy/`). Nach Login Session-Cookie (signiert) für die Web-App. DSGVO: Authentik läuft self-hosted auf dem eigenen Server.
2. **Pairing (automatisch, ohne Code-Eingabe):** Extension öffnet bei `onInstalled` `https://<domain>/extension/verbinden?t=<one-time-token>`. Nicht eingeloggt → Redirect zu Authentik. Eingeloggt → Seite claimt den Token gegen den Account. Token: einmalig, 5 Min gültig, nur HTTPS.
3. **Device-Token:** Extension pollt `GET /api/pairing/poll?token=…` und erhält einmalig ein **scoped JWT (HS256, Scope `sync`, 30 Tage)**, lokal gespeichert. Geräte im Dashboard widerrufbar (JTI-Sperrliste in SQLite).

## Sync-API

- `POST /api/sync` (Bearer Device-Token): serverseitige **Whitelist-Validierung** — erlaubt nur `name, speciesId, color, level, xp, stats`. Alles andere (ICS, Burn-Texte, Reminder, Mood-Log) wird abgelehnt.
- `GET /api/sync?since=<ts>`: Delta via `updatedAt`.
- Phase 3: WebSocket/SSE für Arena-Live auf derselben App.

## Compose-Services

`caddy` · `app` · `authentik-server` · `authentik-worker` · `authentik-db` (Postgres) · `authentik-redis`
