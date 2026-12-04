// db.js — Base de datos SQLite y esquema.
// Usamos el modulo SQLite INTEGRADO en Node (node:sqlite), sin dependencias nativas.
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync('data.db');
db.exec('PRAGMA journal_mode = WAL;'); // mejor rendimiento/concurrencia

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    email       TEXT UNIQUE NOT NULL,
    created_at  INTEGER NOT NULL
  );

  -- Tokens de los enlaces magicos.
  -- OJO: guardamos SOLO el hash del token (propiedad 2), nunca el token en claro.
  CREATE TABLE IF NOT EXISTS login_tokens (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    token_hash     TEXT NOT NULL,
    email          TEXT NOT NULL,
    request_cookie TEXT,                 -- vincula al navegador que lo pidio (propiedad 7)
    expires_at     INTEGER NOT NULL,
    used           INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_token_hash ON login_tokens(token_hash);

  CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,        -- id de sesion (aleatorio)
    email       TEXT NOT NULL,
    expires_at  INTEGER NOT NULL,
    created_at  INTEGER NOT NULL
  );
`);

export default db;
