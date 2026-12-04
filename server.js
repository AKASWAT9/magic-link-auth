// server.js — Servidor principal del sistema de login por enlace magico.
import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';

import db from './db.js';
import { generateToken, hashToken, generateSessionId, newRequestCookie } from './auth.js';
import { sendMagicLink } from './mailer.js';

const app = express();
const PORT = process.env.PORT || 3000;
// En Render existe RENDER_EXTERNAL_URL automaticamente; lo usamos si no hay BASE_URL.
const BASE_URL = process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;

const TOKEN_TTL_MS = 15 * 60 * 1000;             // Propiedad 4: el enlace caduca en 15 min
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;  // La sesion dura 7 dias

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
  return { email: s.email };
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
  res.json({ authenticated: true, email: user.email });
});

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
  res.send(dashboard(user.email));
});

app.listen(PORT, () => {
  console.log(`\n  Servidor en ${BASE_URL}`);
  if (!process.env.SMTP_HOST) {
    console.log('  (Sin SMTP: los enlaces magicos se imprimen AQUI en la consola.)\n');
  }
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
  a{color:#6ea8fe}
  .ok{color:#49d17f}
</style></head><body><div class="card">${cuerpo}</div></body></html>`;
}

function pagina(titulo, sub) {
  return base(titulo, `<h1>${titulo}</h1><p>${sub}</p><p><a href="/">&larr; Volver al inicio</a></p>`);
}

function dashboard(email) {
  return base(
    'Panel',
    `<h1>Has entrado <span class="ok">correctamente</span></h1>
     <p>Sesion iniciada como <strong>${email}</strong>.</p>
     <p>Esta pagina solo se ve con una sesion valida.</p>
     <button id="logout" style="margin-top:12px;padding:10px 16px;border-radius:10px;
       border:1px solid #232a3b;background:#1d2433;color:#e6e6e6;cursor:pointer">
       Cerrar sesion</button>
     <script>
       document.getElementById('logout').onclick = async () => {
         await fetch('/auth/logout', { method:'POST' });
         location.href = '/';
       };
     </script>`
  );
}
