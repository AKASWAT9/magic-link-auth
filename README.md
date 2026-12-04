# Magic Link Auth — login por enlace mágico

Sistema de autenticación **sin contraseña**: el usuario pone su email, recibe un
enlace, y al abrirlo entra. Equivale al flujo `instantLinkAuthVerify` que analizamos,
pero con las **7 protecciones de seguridad** bien implementadas.

## Las 7 protecciones (y dónde están en el código)

| # | Protección | Dónde |
|---|------------|-------|
| 1 | Token aleatorio de 256 bits (CSPRNG) | `auth.js` → `generateToken()` |
| 2 | En la BD solo se guarda el **hash** del token | `auth.js` → `hashToken()`, `db.js` |
| 3 | Token de **un solo uso** (consumo atómico) | `server.js` → `UPDATE ... WHERE used = 0` |
| 4 | **Caducidad** de 15 minutos | `server.js` → `TOKEN_TTL_MS` |
| 5 | **Rate limiting** en pedir y verificar | `server.js` → `requestLimiter`, `verifyLimiter` |
| 6 | **Respuestas genéricas** (no filtra qué emails existen) | `server.js` → `respuestaGenerica()`, `fallo()` |
| 7 | Enlace **vinculado al navegador** que lo pidió | cookie `lrc` en `server.js` |

---

## Cómo montarlo en LOCAL (Windows)

Necesitas **Node.js 20 o superior** (comprueba con `node -v`). Si no lo tienes,
descárgalo de https://nodejs.org (versión LTS).

Abre una terminal en esta carpeta y ejecuta:

```powershell
cd C:\Users\rk9_p\Downloads\R-Sec\magic-link-auth
```

```powershell
npm install
```

```powershell
copy .env.example .env
```

Genera un secreto para las cookies y pégalo en `.env` (campo `COOKIE_SECRET`):

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Arranca el servidor:

```powershell
npm start
```

Abre http://localhost:3000 , escribe un email y pulsa **Enviar enlace**.
Como aún no hay SMTP configurado, el **enlace aparece en la consola** del servidor:
cópialo, pégalo en el navegador y entrarás al panel. Así puedes probar todo sin correo real.

---

## Activar el envío de email de verdad

El sistema soporta dos vías (ver `mailer.js`):

### A) API HTTP de Brevo — recomendado en producción (Render, Railway, etc.)

**Importante:** Render y la mayoría de PaaS **bloquean los puertos SMTP salientes**
(587/465), así que el SMTP se queda colgado. Por eso en producción se usa la **API
HTTP de Brevo** (puerto 443). Solo necesitas una variable:

```
BREVO_API_KEY=xkeysib-...   # Brevo -> SMTP & API -> API keys (permiso: Transactional email)
MAIL_FROM=tu-remitente-verificado@dominio.com
```

El remitente (`MAIL_FROM`) debe estar **verificado** en Brevo (Senders, Domains & IPs).
Si `BREVO_API_KEY` está presente, se usa esta vía y se ignora el SMTP.

### B) SMTP — para desarrollo local u hosts que no bloqueen SMTP

```
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=tu_usuario_smtp
SMTP_PASS=tu_clave_smtp
MAIL_FROM=tu-remitente-verificado@dominio.com
```

Si no hay ni `BREVO_API_KEY` ni `SMTP_HOST`, el enlace se imprime en la consola (modo dev).

---

## Login por SMS (OTP) y onboarding estilo "Pre-Fill"

Además del enlace mágico por email, el sistema incluye dos flujos basados en el teléfono:

### Entrar por SMS — `/sms`
La persona pone **su propio número**, recibe un **código de un solo uso (OTP)** y entra.
Protecciones (en `server.js` / `db.js`):
- código de 6 dígitos con **CSPRNG** (`auth.js` → `generateOtp`), guardado **solo como hash**;
- **caduca en 5 min**, **máx. 5 intentos** por código y luego se quema;
- **rate-limiting** por IP y **cooldown de reenvío** de 45 s (anti *SMS bombing*);
- comparación en **tiempo constante** del hash.

### Crear cuenta (demo Pre-Fill) — `/onboarding`
Imita el flujo de **Prove Pre-Fill**: verifica la **posesión del teléfono** (el mismo OTP)
y luego **autocompleta** nombre, fecha de nacimiento, dirección y SSN.

> ⚠️ **En modo DEMO estos datos son FICTICIOS** (ver `prove.js`), claramente marcados en la UI.
> El sistema **no** consulta datos reales de ninguna persona.

**Enviar SMS de verdad** (si no, va en modo demo y el código sale por consola/pantalla):

```
TWILIO_ACCOUNT_SID=ACxxxxxxxx
TWILIO_AUTH_TOKEN=xxxxxxxx
TWILIO_FROM=+1XXXXXXXXXX     # tu número Twilio
```

Se usa la API HTTP de Twilio (sin SDK). Para otro proveedor, adapta `sms.js`.

### Integrar un proveedor real de Pre-Fill (camino B — para más adelante)
`prove.js` ya está preparado: define `PROVE_CLIENT_ID` y `PROVE_API_KEY` y el módulo
pasa a modo `live`, **pero la consulta real está sin implementar a propósito**: lanza un
error en vez de devolver PII. Solo debes completar `prefillFromPhone()` cuando tengas
**contrato con el proveedor, propósito permitido y consentimiento** del usuario. Hasta
entonces el sistema no fabrica ni filtra datos reales.

---

## Dónde desplegarlo (producción)

Cualquiera de estos sirve. Lo importante en producción:
- Pon `NODE_ENV=production` y `BASE_URL=https://tudominio.com` (**con HTTPS**, obligatorio
  para que las cookies `secure` funcionen).
- Configura SMTP real.
- Pon un `COOKIE_SECRET` largo y único.

### Opción fácil — Render.com (gratis para empezar)
1. Sube esta carpeta a un repositorio de GitHub.
2. En Render: **New → Web Service** y conecta el repo.
3. Build command: `npm install` · Start command: `npm start`.
4. En **Environment** añade las variables del `.env` (incluido `NODE_ENV=production`,
   `BASE_URL=https://<tu-app>.onrender.com`, `COOKIE_SECRET`, y las `SMTP_*`).
5. Deploy. Render te da HTTPS automático.

> Nota: en Render (y plataformas similares con disco efímero) el archivo `data.db`
> se borra en cada redeploy. Para datos permanentes usa un disco persistente de Render
> o una base de datos gestionada (p.ej. PostgreSQL) más adelante.

### Otras opciones equivalentes
- **Railway.app** — igual de simple, detecta Node solo.
- **Fly.io** — un poco más técnico, control total.
- **Un VPS** (DigitalOcean, Hetzner): instala Node, clona el repo, usa `pm2` para
  mantenerlo vivo y **Nginx + Let's Encrypt** para el HTTPS.

---

## Estructura

```
magic-link-auth/
├── server.js             # servidor + todas las rutas
├── db.js                 # SQLite + esquema (users, login_tokens, otp_codes, accounts, sessions)
├── auth.js               # tokens, hash, OTP, ids de sesión
├── mailer.js             # envío del enlace mágico (Brevo API / SMTP / consola)
├── sms.js                # envío de SMS (Twilio API / consola en modo demo)
├── prove.js              # adaptador Pre-Fill (demo ficticio; live preparado)
├── public/
│   ├── index.html        # login por email + accesos a SMS y onboarding
│   ├── sms.html / sms.js         # login por código SMS
│   └── onboarding.html / .js     # alta estilo Pre-Fill (demo)
├── .env.example          # plantilla de configuración
└── package.json
```

## Endpoints

| Método | Ruta | Qué hace |
|--------|------|----------|
| POST | `/auth/request` | Pide un enlace mágico para un email |
| GET  | `/auth/verify?token=...` | Verifica el enlace y crea la sesión |
| GET  | `/auth/me` | Dice si hay sesión y de quién |
| POST | `/auth/logout` | Cierra la sesión |
| POST | `/auth/sms/request` | Envía un código OTP a un teléfono |
| POST | `/auth/sms/verify` | Verifica el OTP y crea la sesión |
| GET  | `/sms` | Pantalla de login por SMS |
| GET  | `/onboarding` | Alta estilo Pre-Fill (demo) |
| POST | `/onboarding/send-code` | Envía OTP (exige consentimiento) |
| POST | `/onboarding/verify-code` | Verifica OTP y autocompleta (datos demo) |
| POST | `/onboarding/create` | Crea la cuenta con los datos verificados |
| GET  | `/dashboard` | Página protegida (requiere sesión) |
