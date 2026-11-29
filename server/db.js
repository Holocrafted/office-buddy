/*
 * db.js — SQLite-Schema (better-sqlite3). Laufzeit-only, nicht Teil der Unit-Tests.
 */
'use strict';

const Database = require('better-sqlite3');

function openDb(path) {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      authentik_sub TEXT UNIQUE NOT NULL,
      display_name TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pairing_tokens (
      token TEXT PRIMARY KEY,
      user_id INTEGER REFERENCES users(id),
      expires_at INTEGER NOT NULL,
      claimed_at INTEGER,
      delivered_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS device_tokens (
      jti TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked INTEGER DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sync_state (
      user_id INTEGER PRIMARY KEY REFERENCES users(id),
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  return db;
}

module.exports = { openDb };
