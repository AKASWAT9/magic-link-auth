// server.js — Servidor principal del sistema de login por enlace magico.
import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import db from './db.js';
import {
  generateToken,
  hashToken,
  generateSessionId,
  newRequestCookie,
  generateOtp,
  safeEqualHex,
} from './auth.js';
import { sendMagicLink } from './mailer.js';
import { sendSms, SMS_IS_REAL, SMS_PROVIDER } from './sms.js';
import { prefillFromPhone, PROVE_MODE, CATALOG } from './prove.js';
import { mountProveLab } from './prove-lab.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const PORT = process.env.PORT || 3000;
// En Render existe RENDER_EXTERNAL_URL automaticamente; lo usamos si no hay BASE_URL.
const BASE_URL = process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

const TOKEN_TTL_MS = 15 * 60 * 1000;             // Propiedad 4: el enlace caduca en 15 min
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;  // La sesion dura 7 dias

// --- OTP por SMS ---
const OTP_TTL_MS = 5 * 60 * 1000;   // el codigo caduca en 5 min
const OTP_MAX_ATTEMPTS = 5;         // 5 intentos por codigo y se invalida
const OTP_RESEND_MS = 45 * 1000;    // no reenviar otro codigo antes de 45s
const ONB_TTL_MS = 15 * 60 * 1000;  // ventana para completar el alta tras verificar

// En modo DEMO (sin proveedor de SMS real) revelamos el codigo en pantalla para
// poder practicar el flujo. Con un proveedor real (SMS_IS_REAL) NUNCA se revela.
const SMS_DEMO_REVEAL = !SMS_IS_REAL;

const isProd = process.env.NODE_ENV === 'production';

// Propiedad 7: exigir que el enlace se abra en el MISMO navegador que lo pidio.
// true (por defecto) = maxima seguridad contra enlaces robados.
// Ponlo en "false" en .env si necesitas pedir en un dispositivo y abrir en otro
// (p.ej. pedir en el PC y abrir el correo en el movil). Ahi pierdes esta proteccion.
const REQUIRE_SAME_BROWSER = process.env.REQUIRE_SAME_BROWSER !== 'false';

// --- Middlewares base ---
app.set('trust proxy', 1);          // IP correcta detras de proxy (para el rate-limit)
app.use(helmet());                   // cabeceras de seguridad (como el HSTS que viste)
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser(process.env.COOKIE_SECRET || 'change-me-please'));
app.use(express.static('public'));   // sirve public/index.html en "/"

// Opciones de cookie seguras: httpOnly (no accesible por JS), firmada,
// y secure (solo HTTPS) en produccion.
const cookieOpts = { httpOnly: true, sameSite: 'lax', secure: isProd, signed: true };

// --- Propiedad 5: Rate limiting (frena enumeracion y fuerza bruta) ---
const requestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,                            // 5 solicitudes de enlace por IP cada 15 min
  standardHeaders: true,
  legacyHeaders: false,
  // incluso al pasarse del limite respondemos generico (propiedad 6)
  handler: (req, res) =>
    res.json({ ok: true, message: 'Si el email es valido, te enviamos un enlace.' }),
});

const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,                           // 20 intentos de verificacion por IP cada 15 min
  standardHeaders: true,
  legacyHeaders: false,
});

// SMS cuesta dinero y se puede abusar (SMS bombing). Limite estricto por IP.
const smsRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,                            // 5 envios de codigo por IP cada 15 min
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res.json({ ok: true, message: 'Si el numero es valido, te enviamos un codigo.' }),
});

const smsVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
});

// --- Utilidad: usuario actual a partir de la cookie de sesion ---
function currentUser(req) {
  const sid = req.signedCookies.sid;
  if (!sid) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sid);
  if (!s) return null;
  if (s.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    return null;
  }
  return { email: s.email, phone: s.phone, name: s.display_name };
}

// --- Utilidades para el telefono y los codigos OTP ---

// Normaliza a algo tipo E.164: deja un "+" inicial opcional y digitos.
// Devuelve null si no parece un telefono valido.
function normalizePhone(raw) {
  let p = String(raw || '').trim().replace(/[\s().-]/g, '');
  const plus = p.startsWith('+');
  p = p.replace(/[^\d]/g, '');
  if (p.length < 8 || p.length > 15) return null;
  return (plus ? '+' : '') + p;
}

// Emite un codigo OTP para un telefono y proposito. Respeta un cooldown de reenvio.
// Devuelve { code } si lo creo, o { throttled: true } si se pidio demasiado pronto.
function issueOtp(phone, purpose) {
  const now = Date.now();
  const recent = db
    .prepare('SELECT created_at FROM otp_codes WHERE phone = ? AND purpose = ? ORDER BY id DESC LIMIT 1')
    .get(phone, purpose);
  if (recent && now - recent.created_at < OTP_RESEND_MS) return { throttled: true };

  // Invalidamos codigos anteriores no usados del mismo proposito.
  db.prepare('UPDATE otp_codes SET used = 1 WHERE phone = ? AND purpose = ? AND used = 0')
    .run(phone, purpose);

  const code = generateOtp();
  const codeHash = hashToken(code); // guardamos solo el hash
  db.prepare(
    `INSERT INTO otp_codes (phone, code_hash, purpose, expires_at, used, attempts, created_at)
     VALUES (?, ?, ?, ?, 0, 0, ?)`
  ).run(phone, codeHash, purpose, now + OTP_TTL_MS, now);

  return { code };
}

// Verifica un codigo OTP. Controla caducidad, limite de intentos y lo consume (un solo uso).
function checkOtp(phone, code, purpose) {
  const now = Date.now();
  const row = db
    .prepare('SELECT * FROM otp_codes WHERE phone = ? AND purpose = ? AND used = 0 ORDER BY id DESC LIMIT 1')
    .get(phone, purpose);
  if (!row) return false;
  if (row.expires_at < now) return false;

  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?').run(row.id); // quemado
    return false;
  }

  const match = safeEqualHex(hashToken(String(code)), row.code_hash);
  if (!match) {
    db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return false;
  }

  // Consumo atomico (un solo uso, incluso ante peticiones en paralelo).
  const upd = db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ? AND used = 0').run(row.id);
  return upd.changes === 1;
}

// Crea una sesion por telefono y pone la cookie.
function startPhoneSession(res, phone, displayName) {
  const now = Date.now();
  const sid = generateSessionId();
  db.prepare(
    'INSERT INTO sessions (id, email, phone, display_name, expires_at, created_at) VALUES (?, NULL, ?, ?, ?, ?)'
  ).run(sid, phone, displayName || null, now + SESSION_TTL_MS, now);
  res.cookie('sid', sid, { ...cookieOpts, maxAge: SESSION_TTL_MS });
}

// --- Laboratorio: sembrar el catalogo ficticio en lab_accounts (una vez) ---
// Asi siempre hay otras cuentas (ids 1..N) a las que "fugar" datos con el IDOR.
function seedLabAccounts() {
  const n = db.prepare('SELECT COUNT(*) AS c FROM lab_accounts WHERE seeded = 1').get().c;
  if (n > 0) return;
  const now = Date.now();
  const ins = db.prepare(
    `INSERT INTO lab_accounts (phone, full_name, dob, address, ssn_last4, seeded, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  );
  for (const u of CATALOG) ins.run(u.phone, u.fullName, u.dob, u.address, u.ssnLast4, now);
}
seedLabAccounts();

// Guarda un SMS en la Bandeja de la demo.
function recordInbox(phone, body) {
  db.prepare('INSERT INTO sms_inbox (phone, body, created_at) VALUES (?, ?, ?)')
    .run(phone, body, Date.now());
}

// =========================================================
// 1) PEDIR un enlace magico
// =========================================================
app.post('/auth/request', requestLimiter, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const emailValido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  // Propiedad 6: SIEMPRE la misma respuesta, exista o no el email.
  // Asi un atacante no puede saber que correos estan registrados.
  const respuestaGenerica = () =>
    res.json({ ok: true, message: 'Si el email es valido, te enviamos un enlace.' });

  if (!emailValido) return respuestaGenerica();

  // Propiedad 7: vinculamos el intento a ESTE navegador con una cookie.
  let reqCookie = req.signedCookies.lrc;
  if (!reqCookie) {
    reqCookie = newRequestCookie();
    res.cookie('lrc', reqCookie, { ...cookieOpts, maxAge: TOKEN_TTL_MS });
  }

  const token = generateToken();         // propiedad 1
  const tokenHash = hashToken(token);    // propiedad 2
  const now = Date.now();

  db.prepare(
    `INSERT INTO login_tokens (token_hash, email, request_cookie, expires_at, used, created_at)
     VALUES (?, ?, ?, ?, 0, ?)`
  ).run(tokenHash, email, reqCookie, now + TOKEN_TTL_MS, now);

  const link = `${BASE_URL}/auth/verify?token=${encodeURIComponent(token)}`;
  try {
    await sendMagicLink(email, link);
  } catch (e) {
    console.error('Error enviando email:', e.message);
  }

  return respuestaGenerica();
});

// =========================================================
// 2) VERIFICAR el enlace magico  (equivale al instantLinkAuthVerify)
// =========================================================
app.get('/auth/verify', verifyLimiter, (req, res) => {
  const token = String(req.query.token || '');
  const tokenHash = hashToken(token);
  const now = Date.now();

  const row = db.prepare('SELECT * FROM login_tokens WHERE token_hash = ?').get(tokenHash);

  // Mensaje de fallo GENERICO: no decimos si no existe, caduco o ya se uso.
  const fallo = () =>
    res.status(400).send(
      pagina('Enlace no valido o caducado', 'Pide uno nuevo desde la pagina de inicio.')
    );

  if (!row) return fallo();                 // equivale a {"status":"NOTFOUND"}
  if (row.used) return fallo();             // propiedad 3: un solo uso
  if (row.expires_at < now) return fallo(); // propiedad 4: caducado

  // Propiedad 7: debe abrirse en el MISMO navegador que lo pidio.
  // Estricto: si falta la cookie o no coincide, se bloquea (asi un enlace
  // robado y abierto en otro navegador limpio NO sirve).
  if (REQUIRE_SAME_BROWSER) {
    const reqCookie = req.signedCookies.lrc;
    if (!reqCookie || reqCookie !== row.request_cookie) {
      return res.status(400).send(
        pagina(
          'Abre el enlace en el mismo navegador donde lo pediste',
          'Por seguridad, el acceso debe completarse en el dispositivo que solicito el enlace.'
        )
      );
    }
  }

  // Consumimos el token de forma atomica (propiedad 3: evita doble uso en paralelo).
  const upd = db
    .prepare('UPDATE login_tokens SET used = 1 WHERE id = ? AND used = 0')
    .run(row.id);
  if (upd.changes === 0) return fallo();

  // El usuario existe (o lo creamos).
  db.prepare('INSERT OR IGNORE INTO users (email, created_at) VALUES (?, ?)').run(row.email, now);

  // Creamos la sesion.  (equivale a {"status":"SUCCESS","verificationCode":"Green"})
  const sid = generateSessionId();
  db.prepare('INSERT INTO sessions (id, email, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .run(sid, row.email, now + SESSION_TTL_MS, now);

  res.cookie('sid', sid, { ...cookieOpts, maxAge: SESSION_TTL_MS });
  res.clearCookie('lrc');

  // Limpiamos otros tokens pendientes de ese email.
  db.prepare('DELETE FROM login_tokens WHERE email = ? AND used = 0').run(row.email);

  return res.redirect('/dashboard');
});

// =========================================================
// 3) Quien soy  (lo usa el frontend)
// =========================================================
app.get('/auth/me', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, email: user.email, phone: user.phone, name: user.name });
});

// =========================================================
// 3b) LOGIN POR SMS (OTP)  —  la persona usa SU PROPIO numero
// =========================================================
app.post('/auth/sms/request', smsRequestLimiter, async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const generica = () =>
    res.json({ ok: true, message: 'Si el numero es valido, te enviamos un codigo.' });
  if (!phone) return generica();

  const { code, throttled } = issueOtp(phone, 'login');
  if (throttled) return generica();

  try {
    await sendSms(phone, `Tu codigo de acceso es ${code} (caduca en 5 min).`);
  } catch (e) {
    console.error('Error enviando SMS:', e.message);
  }

  // En demo revelamos el codigo para poder practicar; con proveedor real, nunca.
  return res.json({
    ok: true,
    message: 'Si el numero es valido, te enviamos un codigo.',
    demo: SMS_DEMO_REVEAL,
    ...(SMS_DEMO_REVEAL ? { code } : {}),
  });
});

app.post('/auth/sms/verify', smsVerifyLimiter, (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const code = String(req.body.code || '').trim();
  if (!phone || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ ok: false, error: 'Codigo no valido.' });
  }

  if (!checkOtp(phone, code, 'login')) {
    return res.status(400).json({ ok: false, error: 'Codigo incorrecto o caducado.' });
  }

  // Nombre a mostrar: el de la cuenta (si existe) o el propio numero.
  const acc = db.prepare('SELECT full_name FROM accounts WHERE phone = ?').get(phone);
  startPhoneSession(res, phone, acc?.full_name);

  return res.json({ ok: true, redirect: '/dashboard' });
});

// =========================================================
// 3c) ONBOARDING estilo Pre-Fill  (A + C)
//     Paso 1: verificar posesion del telefono por OTP (C).
//     Paso 2: "autocompletar" identidad (en DEMO: datos ficticios) (A).
//     Paso 3: crear la cuenta.
// =========================================================
app.get('/onboarding', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'onboarding.html'))
);
app.get('/sms', (req, res) => res.sendFile(path.join(__dirname, 'public', 'sms.html')));

// Paso 1: enviar codigo (exige consentimiento, como haria Pre-Fill de verdad).
app.post('/onboarding/send-code', smsRequestLimiter, async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const consent = req.body.consent === true || req.body.consent === 'true';
  if (!consent) {
    return res.status(400).json({ ok: false, error: 'Debes dar tu consentimiento para continuar.' });
  }
  if (!phone) {
    return res.status(400).json({ ok: false, error: 'Numero de telefono no valido.' });
  }

  const { code, throttled } = issueOtp(phone, 'onboarding');
  if (throttled) {
    return res.json({ ok: true, message: 'Codigo ya enviado hace un momento.', demo: SMS_DEMO_REVEAL });
  }

  try {
    await sendSms(phone, `Tu codigo de verificacion es ${code} (caduca en 5 min).`);
  } catch (e) {
    console.error('Error enviando SMS:', e.message);
  }

  return res.json({
    ok: true,
    demo: SMS_DEMO_REVEAL,
    ...(SMS_DEMO_REVEAL ? { code } : {}),
  });
});

// Paso 2: verificar codigo y "autocompletar" (datos ficticios en DEMO).
app.post('/onboarding/verify-code', smsVerifyLimiter, async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const code = String(req.body.code || '').trim();
  if (!phone || !/^\d{6}$/.test(code)) {
    return res.status(400).json({ ok: false, error: 'Codigo no valido.' });
  }
  if (!checkOtp(phone, code, 'onboarding')) {
    return res.status(400).json({ ok: false, error: 'Codigo incorrecto o caducado.' });
  }

  // Marcamos este telefono como "verificado" en ESTE navegador (cookie firmada corta).
  res.cookie('onb', phone, { ...cookieOpts, maxAge: ONB_TTL_MS });

  // Pre-Fill: en DEMO devuelve datos ficticios; en live fallaria de forma segura.
  try {
    const prefill = await prefillFromPhone(phone, { consent: true });
    return res.json({ ok: true, prefill, proveMode: PROVE_MODE });
  } catch (e) {
    return res.status(503).json({ ok: false, error: e.message, proveMode: PROVE_MODE });
  }
});

// Paso 3: crear la cuenta con los datos verificados.
app.post('/onboarding/create', async (req, res) => {
  const phone = req.signedCookies.onb;
  if (!phone) {
    return res.status(400).json({ ok: false, error: 'Verifica tu telefono primero.' });
  }

  // Regeneramos los datos en el servidor (no confiamos en lo que mande el cliente).
  let prefill;
  try {
    prefill = await prefillFromPhone(phone, { consent: true });
  } catch (e) {
    return res.status(503).json({ ok: false, error: e.message });
  }

  const now = Date.now();
  db.prepare(
    `INSERT INTO accounts (phone, full_name, dob, address, ssn_last4, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(phone) DO UPDATE SET
       full_name = excluded.full_name,
       dob       = excluded.dob,
       address   = excluded.address,
       ssn_last4 = excluded.ssn_last4`
  ).run(phone, prefill.fullName, prefill.dob, prefill.address, prefill.ssnLast4, now);

  startPhoneSession(res, phone, prefill.fullName);
  res.clearCookie('onb');

  return res.json({ ok: true, redirect: '/dashboard' });
});

// =========================================================
// 3d) LABORATORIO DE SEGURIDAD (demo IDOR)  —  SOLO datos ficticios
//     Flujo: 1 Verificar -> 2 Prefill -> 3 Enviar -> 4 IDOR -> 5 Resistencia
//     IMPORTANTE: el IDOR lee SOLO de lab_accounts (aislado de users/sessions).
// =========================================================
app.get('/lab', (req, res) => res.sendFile(path.join(__dirname, 'public', 'lab.html')));

// Paso 1 — Verificar posesion del telefono (OTP). El telefono puede ser cualquiera.
app.post('/lab/verify/request', smsRequestLimiter, async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  if (!phone) return res.status(400).json({ ok: false, error: 'Numero no valido.' });

  const { code, throttled } = issueOtp(phone, 'lab');
  if (throttled) return res.json({ ok: true, message: 'Codigo ya enviado hace un momento.', demo: SMS_DEMO_REVEAL });

  const body = `Tu codigo de verificacion es ${code} (caduca en 5 min).`;
  recordInbox(phone, body);
  try { await sendSms(phone, body); } catch (e) { console.error('SMS lab:', e.message); }

  return res.json({ ok: true, demo: SMS_DEMO_REVEAL, ...(SMS_DEMO_REVEAL ? { code } : {}) });
});

app.post('/lab/verify/check', smsVerifyLimiter, (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const code = String(req.body.code || '').trim();
  if (!phone || !/^\d{6}$/.test(code)) return res.status(400).json({ ok: false, error: 'Codigo no valido.' });
  if (!checkOtp(phone, code, 'lab')) return res.status(400).json({ ok: false, error: 'Codigo incorrecto o caducado.' });

  res.cookie('labver', phone, { ...cookieOpts, maxAge: ONB_TTL_MS });
  return res.json({ ok: true });
});

// Paso 2 — Prefill: la identidad la decide el SSN (ultimos 4).
app.post('/lab/prefill', async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const ssnLast4 = String(req.body.ssnLast4 || '').replace(/\D/g, '');
  if (req.signedCookies.labver !== phone) {
    return res.status(400).json({ ok: false, error: 'Verifica el telefono primero (paso 1).' });
  }
  if (ssnLast4.length !== 4) {
    return res.status(400).json({ ok: false, error: 'Introduce los 4 digitos del SSN.' });
  }
  try {
    const prefill = await prefillFromPhone(phone, { consent: true, ssnLast4 });
    return res.json({ ok: true, prefill });
  } catch (e) {
    return res.status(503).json({ ok: false, error: e.message });
  }
});

// Paso 3 — Enviar: crea la cuenta (recurso con id secuencial) y confirma por SMS.
app.post('/lab/create', async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const ssnLast4 = String(req.body.ssnLast4 || '').replace(/\D/g, '');
  if (req.signedCookies.labver !== phone) {
    return res.status(400).json({ ok: false, error: 'Verifica el telefono primero (paso 1).' });
  }
  let prefill;
  try {
    prefill = await prefillFromPhone(phone, { consent: true, ssnLast4 });
  } catch (e) {
    return res.status(503).json({ ok: false, error: e.message });
  }

  const info = db.prepare(
    `INSERT INTO lab_accounts (phone, full_name, dob, address, ssn_last4, seeded, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  ).run(phone, prefill.fullName, prefill.dob, prefill.address, prefill.ssnLast4, Date.now());

  const id = info.lastInsertRowid;
  res.cookie('labsid', String(id), { ...cookieOpts, maxAge: ONB_TTL_MS });
  recordInbox(phone, `Tu cuenta #${id} se ha creado a nombre de ${prefill.fullName}.`);

  return res.json({ ok: true, id, account: { id, fullName: prefill.fullName } });
});

// Lista de cuentas existentes (solo id + nombre) para hacer tangible el IDOR.
app.get('/lab/accounts', (req, res) => {
  const rows = db.prepare('SELECT id, full_name FROM lab_accounts ORDER BY id').all();
  res.json({ ok: true, accounts: rows, mine: Number(req.signedCookies.labsid || 0) });
});

// Paso 4/5 — IDOR y su RESISTENCIA.
//   ?safe=1  -> modo resistente: solo puedes leer TU cuenta (403 en las demas).
//   ?safe=0  -> vulnerable: devuelve CUALQUIER cuenta por id (el fallo IDOR).
app.get('/lab/account/:id', (req, res) => {
  const id = Number(req.params.id);
  const safe = req.query.safe === '1';
  const myId = Number(req.signedCookies.labsid || 0);
  if (!Number.isInteger(id)) return res.status(400).json({ ok: false, error: 'id no valido.' });

  if (safe && id !== myId) {
    // Control de autorizacion: el recurso no pertenece a tu sesion.
    return res.status(403).json({
      ok: false, blocked: true, safe: true,
      error: '403 Prohibido: ese registro no te pertenece.',
    });
  }

  const row = db.prepare('SELECT * FROM lab_accounts WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ ok: false, error: 'No existe esa cuenta.' });

  return res.json({
    ok: true, safe, mine: id === myId,
    account: {
      id: row.id, fullName: row.full_name, dob: row.dob,
      address: row.address, ssnLast4: row.ssn_last4, phone: row.phone,
    },
  });
});

// Bandeja: ultimos SMS de la demo (mas nuevos primero).
app.get('/lab/inbox', (req, res) => {
  const rows = db.prepare('SELECT phone, body, created_at FROM sms_inbox ORDER BY id DESC LIMIT 25').all();
  res.json({ ok: true, messages: rows });
});

// =========================================================
// 3e) OBJETIVO "estilo Prove" para practicar con R-Sec (mismo contrato que
//     mi-sitio/sitio.js, servido en Render). Ver prove-lab.js.
// =========================================================
app.get('/prove', (req, res) => res.sendFile(path.join(__dirname, 'public', 'prove.html')));
mountProveLab(app, sendSms);

// =========================================================
// 4) Cerrar sesion
// =========================================================
app.post('/auth/logout', (req, res) => {
  const sid = req.signedCookies.sid;
  if (sid) db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
  res.clearCookie('sid');
  res.json({ ok: true });
});

// --- Pagina protegida ---
app.get('/dashboard', (req, res) => {
  const user = currentUser(req);
  if (!user) return res.redirect('/');
  const acc = user.phone
    ? db.prepare('SELECT * FROM accounts WHERE phone = ?').get(user.phone)
    : null;
  res.send(dashboard(user, acc));
});

app.listen(PORT, () => {
  console.log(`\n  Servidor en ${BASE_URL}`);
  if (!process.env.BREVO_API_KEY && !process.env.SMTP_HOST) {
    console.log('  Email:  modo DEV  -> los enlaces magicos salen por esta consola.');
  }
  console.log(`  SMS:    ${SMS_PROVIDER === 'twilio' ? 'Twilio (real)' : 'modo DEMO -> los codigos salen por consola / pantalla'}`);
  console.log(`  Prove:  ${PROVE_MODE === 'live' ? 'live (integracion pendiente)' : 'modo DEMO -> datos ficticios'}\n`);
});

// =========================================================
// Plantillas HTML simples
// =========================================================
function base(titulo, cuerpo) {
  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titulo}</title>
<style>
  :root{color-scheme:dark}
  body{font-family:system-ui,sans-serif;background:#0b0e14;color:#e6e6e6;
       display:grid;place-items:center;min-height:100vh;margin:0}
  .card{background:#141925;border:1px solid #232a3b;border-radius:16px;
        padding:32px;max-width:420px;width:90%;box-shadow:0 10px 40px rgba(0,0,0,.4)}
  h1{font-size:20px;margin:0 0 8px}
  p{color:#9aa4b2;line-height:1.5}
  .muted{color:#9aa4b2}
  a{color:#6ea8fe}
  .ok{color:#49d17f}
  button{margin-top:16px;padding:10px 16px;border-radius:10px;border:1px solid #232a3b;
         background:#1d2433;color:#e6e6e6;cursor:pointer;font-size:14px}
  button:hover{background:#242c3d}
  .demo-badge{display:inline-block;margin:14px 0 6px;padding:4px 10px;border-radius:999px;
              background:#3a2a08;color:#f0b43c;border:1px solid #6b4e16;font-size:12px;font-weight:600}
  .profile{border:1px solid #232a3b;border-radius:12px;overflow:hidden;margin-top:6px}
  .profile .row{display:flex;justify-content:space-between;gap:16px;padding:11px 14px;
                border-bottom:1px solid #1b2230}
  .profile .row:last-child{border-bottom:0}
  .profile .row span{color:#8390a2;font-size:13px}
  .profile .row b{color:#e6e6e6;font-weight:600;text-align:right}
</style></head><body><div class="card">${cuerpo}</div></body></html>`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
  );
}

function pagina(titulo, sub) {
  return base(titulo, `<h1>${esc(titulo)}</h1><p>${esc(sub)}</p><p><a href="/">&larr; Volver al inicio</a></p>`);
}

function dashboard(user, acc) {
  const quien = user.name || user.email || user.phone || 'tu cuenta';
  const via = user.email ? 'enlace magico (email)' : 'codigo por SMS';

  let perfil = '';
  if (acc) {
    // Aviso: en modo DEMO estos datos son FICTICIOS (ver prove.js).
    perfil = `
      <div class="demo-badge">DEMO · datos ficticios (Pre-Fill)</div>
      <div class="profile">
        <div class="row"><span>Nombre</span><b>${esc(acc.full_name)}</b></div>
        <div class="row"><span>Fecha de nac.</span><b>${esc(acc.dob)}</b></div>
        <div class="row"><span>Direccion</span><b>${esc(acc.address)}</b></div>
        <div class="row"><span>SSN</span><b>•••-••-${esc(acc.ssn_last4)}</b></div>
      </div>`;
  }

  return base(
    'Panel',
    `<h1>Hola, <span class="ok">${esc(quien)}</span></h1>
     <p class="muted">Sesion iniciada mediante <strong>${esc(via)}</strong>.
     Esta pagina solo se ve con una sesion valida.</p>
     ${user.phone ? `<p class="muted">Telefono verificado: <strong>${esc(user.phone)}</strong></p>` : ''}
     ${perfil}
     <button id="logout">Cerrar sesion</button>
     <script src="/dashboard.js"></script>`
  );
}
