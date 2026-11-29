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

## CI/CD

- `.github/workflows/ci.yml` — bei jedem PR/Push auf `main`: Unit-Tests + Integrationstest (Postgres als Service-Container)
- `.github/workflows/docker-build.yml` — baut `server/` als Docker-Image und pusht nach `ghcr.io/<owner>/office-buddy/server` (Tags: Branch, `sha-<hash>`, `latest` auf `main`/`v*`, SemVer bei `v*`-Tags); bei PRs nur Build-Check ohne Push
- `.github/workflows/deploy.yml` — deployt das Image per SSH auf den eigenen Server (`docker compose pull` + `up -d --no-build` + Health-Check). Auslöser: erfolgreicher Image-Build auf `main` oder manuell per Workflow-Dispatch. Details: [docs/DEPLOY.md](docs/DEPLOY.md)

## Entwicklung

- Extension laden: Chrome/Edge `chrome://extensions` → entpackt laden → `extension/`; Firefox: `cp extension/manifest.firefox.json` über `extension/manifest.json` kopieren, dann `about:debugging` → Temporary Add-on
- Server lokal: `cp .env.example .env`, `docker compose up -d`, dann `scripts/smoke-test.js` gegen `http://localhost:3000` (BASE-Env) ausführen
