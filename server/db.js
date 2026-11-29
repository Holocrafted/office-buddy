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
