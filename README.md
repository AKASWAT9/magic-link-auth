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
├── server.js          # servidor + rutas (pedir / verificar / sesión / logout)
├── db.js              # SQLite + esquema
├── auth.js            # tokens, hash, ids de sesión
├── mailer.js          # envío del enlace (o consola en modo dev)
├── public/index.html  # pantalla de login
├── .env.example       # plantilla de configuración
└── package.json
```

## Endpoints

| Método | Ruta | Qué hace |
|--------|------|----------|
| POST | `/auth/request` | Pide un enlace mágico para un email |
| GET  | `/auth/verify?token=...` | Verifica el enlace y crea la sesión |
| GET  | `/auth/me` | Dice si hay sesión y de quién |
| POST | `/auth/logout` | Cierra la sesión |
| GET  | `/dashboard` | Página protegida (requiere sesión) |
