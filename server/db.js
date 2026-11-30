/*
 * db.js — Postgres-Schema (pg). Laufzeit-only, nicht Teil der Unit-Tests.
 * SQLite bleibt als Dev-Fallback in ARCHITECTURE.md dokumentiert.
 */
'use strict';

const { Pool } = require('pg');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    authentik_sub TEXT UNIQUE,
    local_username TEXT UNIQUE,
    password_hash TEXT,
    display_name TEXT,
    created_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pairing_tokens (
    token TEXT PRIMARY KEY,
    user_id INTEGER REFERENCES users(id),
    expires_at BIGINT NOT NULL,
    claimed_at BIGINT,
    delivered_at BIGINT
  );
  CREATE TABLE IF NOT EXISTS device_tokens (
    jti TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    issued_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    revoked INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sync_state (
    user_id INTEGER PRIMARY KEY REFERENCES users(id),
    data TEXT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  -- Admin-Panel (v0.4.0): Admin-Flag, Einstellungen (Key/Value) + Einladungen
  ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invitations (
    id SERIAL PRIMARY KEY,
    code_hash TEXT UNIQUE NOT NULL,
    created_by INTEGER REFERENCES users(id),
    created_at BIGINT NOT NULL,
    expires_at BIGINT,
    max_uses INTEGER NOT NULL DEFAULT 1,
    used_count INTEGER NOT NULL DEFAULT 0,
    revoked INTEGER NOT NULL DEFAULT 0
  );
`;

async function openDb(connectionString) {
  if (connectionString) {
    if (String(connectionString).indexOf('${') !== -1) {
      throw new Error('DATABASE_URL enthaelt ${...} — env_file wird von compose nicht interpoliert; in .env literal eintragen');
    }
    const { parse } = require('pg-connection-string');
    try {
      parse(connectionString);
    } catch (e) {
      throw new Error('DATABASE_URL ungueltig (' + (e.code || e.message) + ') — in .env literal eintragen; Sonderzeichen im Passwort URL-kodieren (z. B. @ -> %40)');
    }
    const pool = new Pool({ connectionString });
    await pool.query(SCHEMA);
    return pool;
  }
  if (!process.env.PGHOST) {
    throw new Error('Weder DATABASE_URL noch PGHOST gesetzt — .env/compose unvollstaendig (APP_POSTGRES_PASSWORD fehlt?)');
  }
  // ohne connectionString liest pg die PG*-Env-Vars (PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE)
  const pool = new Pool();
  await pool.query(SCHEMA);
  return pool;
}

module.exports = { openDb };
