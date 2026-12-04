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

  -- Tokens de los enlaces magicos (login por email).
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

  -- Codigos OTP de un solo uso enviados por SMS (login por telefono / onboarding).
  -- Guardamos SOLO el hash del codigo. Las defensas clave son: caducidad corta,
  -- limite de intentos y rate-limiting (un OTP de 6 digitos tiene poca entropia).
  CREATE TABLE IF NOT EXISTS otp_codes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    phone       TEXT NOT NULL,
    code_hash   TEXT NOT NULL,
    purpose     TEXT NOT NULL,            -- 'login' | 'onboarding'
    expires_at  INTEGER NOT NULL,
    used        INTEGER NOT NULL DEFAULT 0,
    attempts    INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_codes(phone);

  -- Cuentas creadas por el flujo de onboarding (Pre-Fill demo).
  -- OJO: en modo DEMO estos datos son FICTICIOS, no de ninguna persona real.
  CREATE TABLE IF NOT EXISTS accounts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    phone       TEXT UNIQUE NOT NULL,
    full_name   TEXT,
    dob         TEXT,
    address     TEXT,
    ssn_last4   TEXT,
    created_at  INTEGER NOT NULL
  );

  -- === LABORATORIO DE SEGURIDAD (demo IDOR) ===
  -- Tabla AISLADA: solo datos ficticios del lab. El endpoint IDOR solo lee de
  -- aqui, nunca de users/sessions reales. El id autoincremental (secuencial) es
  -- justo lo que hace "adivinable" un IDOR, para poder ensenarlo.
  CREATE TABLE IF NOT EXISTS lab_accounts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    phone       TEXT,
    full_name   TEXT,
    dob         TEXT,
    address     TEXT,
    ssn_last4   TEXT,
    seeded      INTEGER NOT NULL DEFAULT 0,  -- 1 = sembrado del catalogo
    created_at  INTEGER NOT NULL
  );

  -- "Bandeja": SMS de la demo que van llegando (se muestran en la UI del lab).
  CREATE TABLE IF NOT EXISTS sms_inbox (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    phone       TEXT NOT NULL,
    body        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );

  -- Sesiones. Una sesion puede ser por email (magic link) o por telefono (SMS).
  CREATE TABLE IF NOT EXISTS sessions (
    id            TEXT PRIMARY KEY,       -- id de sesion (aleatorio)
    email         TEXT,
    phone         TEXT,
    display_name  TEXT,
    expires_at    INTEGER NOT NULL,
    created_at    INTEGER NOT NULL
  );
`);

export default db;
