// auth.js — Funciones criptograficas del sistema.
import crypto from 'node:crypto';

// Propiedad 1: token aleatorio fuerte.
// 32 bytes = 256 bits de entropia desde un CSPRNG. Imposible de adivinar por fuerza bruta.
export function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

// Propiedad 2: en la BD guardamos el HASH del token, no el token.
// Usamos SHA-256: como el token ya tiene 256 bits de entropia, no hace falta
// un hash lento tipo bcrypt (eso es para contrasenas, que tienen poca entropia).
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// Id de sesion aleatorio (256 bits).
export function generateSessionId() {
  return crypto.randomBytes(32).toString('base64url');
}

// Marca aleatoria para vincular el enlace al navegador que lo pidio (propiedad 7).
export function newRequestCookie() {
  return crypto.randomBytes(16).toString('base64url');
}

// Codigo OTP numerico de 6 digitos para SMS, generado con un CSPRNG.
// OJO: 6 digitos = poca entropia (1 entre 1.000.000). La seguridad real viene
// de: caducidad corta, limite de intentos y rate-limiting (ver server.js / db.js).
export function generateOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

// Comparacion en tiempo constante (evita ataques de temporizacion al comparar hashes).
export function safeEqualHex(a, b) {
  const ba = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
