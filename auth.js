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
