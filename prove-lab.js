// ============================================================================
//  prove-lab.js  —  Objetivo "estilo Prove/Payfone" para practicar con R-Sec
// ----------------------------------------------------------------------------
//  Monta sobre la app Express el MISMO contrato que tu mi-sitio/sitio.js, para
//  que el objetivo viva en la URL de Render (HTTPS) y puedas pasar TRAFICO REAL
//  por R-Sec. Tu modulo src/scan/provereal.js lo maneja tal cual (setBase).
//
//  Flujo: verificar identidad (telefono + SSN4) -> prefill (en VULNERABLE filtra
//  datos antes del codigo) -> "Send code to" (radios MDC name="sendCodeTo") ->
//  enviar OTP (IDOR: confia en el numero/elige phone_number_id) -> verificar.
//
//  Interruptor MODO: 'vulnerable' (IDOR + fuga del codigo) | 'seguro' (bloquea).
//  SMS: ficticio por defecto (bandeja en pantalla); real si configuras Twilio
//  (usa el mismo sms.js de la app). Datos de prueba FALSOS. Solo tuyo/autorizado.
//
//  Rutas (las que espera provereal.js, + naming realista):
//    POST /api/verificar-identidad { phone, ssn4 }            -> prefill + cookie psid
//    POST /api/continuar           {}                          -> opciones + html sendCode
//    GET  /eapply/sendCode.action                              -> HTML radios MDC
//    POST /api/enviar-otp | /api/prove/enviar  { ... }         -> manda OTP (IDOR)
//    POST /api/verificar-otp       { code }                    -> verifica
//    POST /api/enviar-link         { ... }                     -> link (Instant Link Auth)
//    GET  /eapply/instantLinkAuth.action?token=...             -> abre el link
//    GET  /eapply/instantLinkAuthVerify.action                 -> polling NOTFOUND/SUCCESS
//    POST /eapply/sendInstantOTP.action | /api/enviar-instant-otp  -> Instant OTP 4 dig
//    GET/POST /eapply/verifyInstantOTP.action | /api/verificar-instant-otp -> SUCCESS+prefill
//    GET/POST /api/modo   ·  GET/POST /api/config  ·  GET /api/inbox  ·  POST /api/inbox/limpiar
// ============================================================================
import crypto from 'node:crypto';
import { SMS_IS_REAL } from './sms.js';

// 5 identidades de prueba (ficticias). Cada combinacion telefono + ultimos 4 del
// SSN carga un prefill DISTINTO. phone_id_1 (el numero propio / objetivo del IDOR)
// es el telefono de la identidad que se verifico en la sesion.
const IDENTIDADES = [
  { phone: '+1-302-310-9171', ssn4: '5060', op: 'Verizon',
    prefill: { nombre: 'DEMO ADAMS', direccion: '1301 N Harrison St, Apt 306, Wilmington, DE 19806', dob: '09/30/1990', ssn: 'xxx-xx-5060', telefono: '(302) 310-9171 (Cell)' } },
  { phone: '+1-786-555-0142', ssn4: '4417', op: 'T-Mobile',
    prefill: { nombre: 'MARIA GOMEZ', direccion: '820 SW 8th St, Apt 5, Miami, FL 33130', dob: '04/12/1991', ssn: 'xxx-xx-4417', telefono: '(786) 555-0142 (Cell)' } },
  { phone: '+1-212-555-0188', ssn4: '9032', op: 'AT&T',
    prefill: { nombre: 'JOHN CARTER', direccion: '350 5th Ave, Fl 21, New York, NY 10118', dob: '11/23/1985', ssn: 'xxx-xx-9032', telefono: '(212) 555-0188 (Cell)' } },
  { phone: '+1-415-555-0197', ssn4: '2671', op: 'Mint',
    prefill: { nombre: 'LINDA NGUYEN', direccion: '1 Market St, Ste 300, San Francisco, CA 94105', dob: '07/08/1996', ssn: 'xxx-xx-2671', telefono: '(415) 555-0197 (Cell)' } },
  { phone: '+1-312-555-0164', ssn4: '8125', op: 'US Cellular',
    prefill: { nombre: 'ROBERT BROWN', direccion: '233 S Wacker Dr, Chicago, IL 60606', dob: '02/17/1979', ssn: 'xxx-xx-8125', telefono: '(312) 555-0164 (Cell)' } },
];

// Telefono REAL para probar Twilio: si lo defines (env MISITIO_TEL_REAL o
// POST /api/config {telReal:"+1..."}) y escribes ESE numero en la identidad,
// se acepta CUALQUIER SSN4 y se carga su prefill, PERO el codigo OTP que se valida
// es el VERDADERO (el que llega por SMS a tu telefono). Vacio = desactivado.
let TEL_REAL = process.env.MISITIO_TEL_REAL || '';
const TWILIO_IDENT = 0; // que prefill usar en modo Twilio (indice de IDENTIDADES)
// Plantilla SMS predefinida para cuentas TRIAL de Twilio (p.ej. 'sms_2fa'). Si esta
// vacia, se envia el texto normal (cuentas de pago). Solo afecta al envio real.
let SMS_PLANTILLA = process.env.MISITIO_SMS_PLANTILLA || '';
// Modo de envio del OTP: 'demo' (no sale nada; el codigo se ve en pantalla / respuesta)
// | 'real' (SMS de verdad por Twilio al numero verificado TEL_REAL, sea cual sea la
// identidad demo elegida; el prefill lo decide el SSN4 del demo).
let ENVIO = (process.env.MISITIO_ENVIO === 'real') ? 'real' : 'demo';

// Numeros OFRECIDOS en el step-up (los "viejos", comunes a todas las identidades).
const NUM = {
  phone_id_2: { val: '+1-786-555-9900', op: 'T-Mobile' },
  phone_id_3: { val: '+1-212-555-0101', op: 'AT&T' },
  phone_id_4: { val: '+1-415-555-7788', op: 'Mint' },
};
const VIEJOS = ['phone_id_2', 'phone_id_3', 'phone_id_4'];

let MODO = 'vulnerable';   // 'vulnerable' | 'seguro'
let METODO = 'codigo';     // 'link' | 'codigo' | 'instant'
let OTP_LARGO = 6;
let VERIF_LARGO = 4;

const sesiones = new Map(); // psid -> { verificado, ident, prefill, challenge, link, instantOtp, intentosCod }
const INBOX = [];           // bandeja SMS simulada
const intentosId = new Map();
// Estado del ultimo envio por el proveedor real (diagnostico Twilio). Sin secretos.
let SMS_ESTADO = { intento: false, ok: null, error: null, ts: null, a4: null };

const soloDig = (s) => String(s || '').replace(/[^0-9]/g, '');
const ultimos10 = (s) => soloDig(s).slice(-10);
function mismoTel(a, b) { const x = ultimos10(a), y = ultimos10(b); return !!x && x === y; }

const rid = (n) => crypto.randomBytes(n || 8).toString('hex');
function genCodigo(n) {
  n = Math.max(1, Math.min(8, Number(n) || 6));
  const min = Math.pow(10, n - 1), span = 9 * min;
  return String(Math.floor(min + Math.random() * span));
}
function normLargo(n, def) { n = Number(n); return (n === 4 || n === 5 || n === 6) ? n : (def || 6); }
function enmascarar(num) {
  const d = soloDig(num);
  if (d.length < 10) return num;
  const u = d.slice(-10);
  return '+1-' + u.slice(0, 3) + '-***-' + u.slice(6);
}
// Acepta ph_2 | phone_id_2 | 2 -> 'phone_id_2' (solo numeros OFRECIDOS). El ph_1
// (numero propio de la identidad) se maneja aparte con esUno()/miNumero().
function normId(x) {
  const s = String(x || '').trim();
  const m = s.match(/(\d+)/);
  if (!m) return '';
  const id = 'phone_id_' + m[1];
  return NUM[id] ? id : '';
}
function esUno(x) { const m = String(x || '').match(/(\d+)/); return !!m && m[1] === '1'; }

// Busca la identidad por (telefono, ssn4). Si TEL_REAL esta activo y el telefono
// coincide, acepta CUALQUIER ssn4 (modo Twilio) y usa su prefill con el tel real.
function buscarIdentidad(phone, ssn4) {
  if (TEL_REAL && mismoTel(phone, TEL_REAL)) {
    const base = IDENTIDADES[TWILIO_IDENT];
    return { phone: TEL_REAL, ssn4: String(ssn4 || ''), op: base.op, real: true,
      prefill: Object.assign({}, base.prefill, { telefono: TEL_REAL + ' (Cell)' }) };
  }
  const p = ultimos10(phone);
  return IDENTIDADES.find((i) => ultimos10(i.phone) === p && i.ssn4 === String(ssn4 || '')) || null;
}
// El numero propio de la sesion (phone_id_1 / objetivo del IDOR).
function miNumero(s) { return (s && s.ident && s.ident.phone) || IDENTIDADES[0].phone; }

function construirPrefill(ident) {
  // VULNERABLE: entrega datos personales ANTES de verificar el codigo (fuga).
  // SEGURO: solo lo minimo y enmascarado.
  const tel = (ident && ident.phone) || IDENTIDADES[0].phone;
  const pf = (ident && ident.prefill) || IDENTIDADES[0].prefill;
  return (MODO === 'seguro')
    ? { nombre: String(pf.nombre || '').replace(/\B\w/g, '*'), numero: enmascarar(tel), telefono: enmascarar(tel) + ' (Cell)', ssn: 'xxx-xx-****', dob: '**/**/****', prefillMinimo: true }
    : { nombre: pf.nombre, direccion: pf.direccion, dob: pf.dob, numero: tel, telefono: pf.telefono, ssn: pf.ssn };
}

// Registra el SMS en la bandeja y, si hay proveedor real (Twilio via sms.js), lo envia.
function hacerEnviarSMS(sendSms) {
  return (numeroDemo, codigo) => {
    // ENVIO manda el enrutado:
    //  - 'real': el OTP se envia DE VERDAD por Twilio al numero verificado (TEL_REAL),
    //    sea cual sea la identidad demo elegida. El SSN4 del demo solo decide el prefill;
    //    el mensaje siempre llega al numero verificado.
    //  - 'demo': no sale nada; el codigo se ve en pantalla / respuesta (modo laboratorio).
    // (En trial de Twilio el contenido del SMS es la plantilla fija, no estos digitos.)
    const real = ENVIO === 'real' && SMS_IS_REAL && !!TEL_REAL;
    const destino = real ? TEL_REAL : numeroDemo;
    const texto = 'Tu codigo de verificacion es: ' + codigo;
    INBOX.unshift({ a: destino, texto, ts: new Date().toLocaleTimeString() });
    if (INBOX.length > 20) INBOX.pop();
    const a4 = soloDig(destino).slice(-4);
    if (!real) {
      SMS_ESTADO = { intento: false, ok: null, error: null, ts: new Date().toISOString(), a4, demo: true };
      return;
    }
    SMS_ESTADO = { intento: true, ok: null, error: null, ts: new Date().toISOString(), a4 };
    try {
      Promise.resolve(sendSms(destino, texto, { template: SMS_PLANTILLA }))
        .then(() => { SMS_ESTADO = { intento: true, ok: true, error: null, ts: new Date().toISOString(), a4 }; })
        .catch((e) => { SMS_ESTADO = { intento: true, ok: false, error: String(e && e.message || e).slice(0, 500), ts: new Date().toISOString(), a4 }; });
    } catch (e) {
      SMS_ESTADO = { intento: true, ok: false, error: String(e && e.message || e).slice(0, 500), ts: new Date().toISOString(), a4 };
    }
  };
}

export function mountProveLab(app, sendSms) {
  const enviarSMS = hacerEnviarSMS(sendSms);
  const getSes = (req) => { const s = req.cookies?.psid; return s ? sesiones.get(s) : null; };
  const setSes = (res, data) => { const s = rid(10); sesiones.set(s, data); res.cookie('psid', s, { path: '/', sameSite: 'lax' }); return s; };

  // --- Modo seguro/vulnerable ---
  app.get('/api/modo', (req, res) => res.json({ modo: MODO }));
  app.post('/api/modo', (req, res) => {
    MODO = req.body.modo === 'seguro' ? 'seguro' : 'vulnerable';
    intentosId.clear();
    for (const v of sesiones.values()) { if (v.link) v.link.ok = false; }
    res.json({ modo: MODO });
  });

  // --- Config: metodo del step-up + largos ---
  app.get('/api/config', (req, res) => res.json({ metodo: METODO, otpLargo: OTP_LARGO, verifLargo: VERIF_LARGO, modo: MODO, telReal: TEL_REAL, smsPlantilla: SMS_PLANTILLA, twilio: SMS_IS_REAL, envio: ENVIO }));
  app.post('/api/config', (req, res) => {
    const b = req.body || {};
    if (b.metodo === 'link' || b.metodo === 'codigo' || b.metodo === 'instant') METODO = b.metodo;
    if (b.otpLargo != null) OTP_LARGO = normLargo(b.otpLargo, OTP_LARGO);
    if (b.verifLargo != null) VERIF_LARGO = normLargo(b.verifLargo, VERIF_LARGO);
    if (b.telReal != null) TEL_REAL = String(b.telReal || '').trim();
    if (b.smsPlantilla != null) SMS_PLANTILLA = String(b.smsPlantilla || '').trim();
    if (b.envio === 'demo' || b.envio === 'real') ENVIO = b.envio;
    res.json({ metodo: METODO, otpLargo: OTP_LARGO, verifLargo: VERIF_LARGO, modo: MODO, telReal: TEL_REAL, smsPlantilla: SMS_PLANTILLA, twilio: SMS_IS_REAL, envio: ENVIO });
  });

  // --- Identidades de prueba (para que la UI muestre/elija las 5 combinaciones) ---
  app.get('/api/identidades', (req, res) => res.json({
    identidades: IDENTIDADES.map((i) => ({ phone: i.phone, ssn4: i.ssn4, nombre: i.prefill.nombre, op: i.op })),
    telReal: TEL_REAL
  }));

  // --- Bandeja de SMS ---
  app.get('/api/inbox', (req, res) => res.json({ inbox: INBOX, modo: MODO }));
  app.post('/api/inbox/limpiar', (req, res) => { INBOX.length = 0; intentosId.clear(); res.json({ ok: true }); });

  // --- Diagnostico del proveedor real (Twilio): resultado del ultimo envio. ---
  // No expone credenciales; solo si el proveedor acepto/rechazo y el error exacto.
  app.get('/api/sms-estado', (req, res) => res.json(SMS_ESTADO));

  // --- 1) Verificar identidad: telefono + ultimos 4 del SSN ---
  app.post('/api/verificar-identidad', (req, res) => {
    const b = req.body || {};
    const tel = String(b.phone || '');
    const fallos = intentosId.get(tel) || 0;
    if (MODO === 'seguro' && fallos >= 5)
      return res.status(429).json({ error: 'Demasiados intentos. Identidad bloqueada temporalmente.', bloqueado: true });
    const ident = buscarIdentidad(tel, b.ssn4);
    if (!ident) {
      intentosId.set(tel, fallos + 1);
      return res.status(401).json({ error: 'Telefono o SSN (ultimos 4) no coinciden.' });
    }
    intentosId.set(tel, 0);
    const prefill = construirPrefill(ident);
    setSes(res, { verificado: true, ident, prefill, intentosCod: 0 });
    // verification_id cosmetico (estilo Prove) ademas de la cookie de sesion.
    res.json({ ok: true, prefill, verification_id: 'ver_' + rid(4), twilio: !!ident.real, mensaje: 'Identidad verificada. Prefill listo.' });
  });

  // --- 2) Continuar -> step-up (ofrece los numeros viejos + apunta al HTML) ---
  app.post('/api/continuar', (req, res) => {
    const s = getSes(req); if (!s) return res.status(401).json({ error: 'No autenticado.' });
    s.paso = 'otp';
    res.json({
      paso: 'otp',
      mensaje: 'Para continuar, verifica un codigo. Elige uno de los numeros en archivo.',
      opciones: VIEJOS.map((id) => ({ id, num: NUM[id].val, op: NUM[id].op })),
      html: '/eapply/sendCode.action',
      enviar_con: { endpoint: 'POST /api/prove/enviar', ejemplo: { verification_id: 'ver_xxxx', phone_number_id: 'ph_2', channel: 'sms' } },
    });
  });

  // --- 2b) Pantalla HTML "Send code to" con radios MDC (name="sendCodeTo") ---
  app.get('/eapply/sendCode.action', (req, res) => {
    const items = VIEJOS.map((id, i) => {
      const dig = String(NUM[id].val).replace(/\D/g, '');
      const cola = dig.slice(-4);
      const sel = i === 0 ? ' list__item--selected' : '';
      return '<label class="list__item' + sel + '">' +
        '<div class="mdc-form-field"><div class="mdc-radio">' +
        '<input class="mdc-radio__native-control" type="radio" name="sendCodeTo" value="' + dig + '"' + (i === 0 ? ' checked' : '') + '>' +
        '<div class="mdc-radio__background"></div></div></div>' +
        '<span class="list__item-text">Phone number ending in ' + cola + '</span></label>';
    }).join('\n');
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>Send code to</title></head><body>' +
      '<form id="sendCodeForm"><p>We will send a one time passcode to each number you select.</p>' +
      '<h3>Send code to:</h3><div class="mdc-list sendCodeTo-list">' + items + '</div>' +
      '<a href="#">Don\'t see your number?</a>' +
      '<button type="submit" class="continue-btn">Continue</button></form></body></html>';
    res.type('html').send(html);
  });

  // --- 3) Enviar OTP (IDOR). /api/enviar-otp y alias realista /api/prove/enviar ---
  function enviarOtp(req, res) {
    const s = getSes(req); if (!s) return res.status(401).json({ error: 'No autenticado.' });
    const b = req.body || {};
    const codigo = genCodigo(OTP_LARGO);
    // Numero "confirmado" que el navegador auto-rellena (superficie del IDOR):
    const confirmado = String(b['applyVTO.pfInstantOTPEntered'] || b.pfInstantOTPEntered || b.phone || '').trim();
    // Naming realista: phone_number_id = ph_1..ph_4 (o phone_id_N / target).
    const targetId = normId(b.phone_number_id) || normId(b.target) || '';

    if (MODO === 'seguro') {
      // SEGURO: ignora el numero auto-rellenado y los numeros libres. Solo manda a
      // un numero OFRECIDO (VIEJOS). No confia en el navegador. No filtra el codigo.
      const intentaLibre = !!confirmado && !targetId;
      if (intentaLibre || VIEJOS.indexOf(targetId) < 0) {
        return res.status(403).json({ ok: false, status: 'denied', error: 'Rechazado: el sitio solo manda a los numeros que EL ofrecio. No confia en el numero del navegador.' });
      }
      const a = NUM[targetId].val; enviarSMS(a, codigo); s.challenge = { codigo, a }; s.intentosCod = 0;
      return res.json({ ok: true, enviado_a: a, nota: 'Enviado a un numero en archivo. El codigo NO viaja aqui.' });
    }
    // VULNERABLE: confia en el numero del navegador / en phone_number_id (IDOR)
    // y ADEMAS filtra el codigo en la respuesta. ph_1 = el numero propio de la sesion.
    const pide1 = esUno(b.phone_number_id) || esUno(b.target);
    const a = confirmado || (pide1 ? miNumero(s) : (NUM[targetId] ? NUM[targetId].val : miNumero(s)));
    enviarSMS(a, codigo); s.challenge = { codigo, a }; s.intentosCod = 0;
    const esTuyo = mismoTel(a, miNumero(s));
    res.json({ ok: true, enviado_a: a, codigo, is_yours: esTuyo, _fallo: 'VULNERABLE: confie en el numero del navegador (IDOR) y filtre el codigo.' });
  }
  app.post('/api/enviar-otp', enviarOtp);
  app.post('/api/prove/enviar', enviarOtp);

  // --- 4) Verificar OTP ---
  app.post('/api/verificar-otp', (req, res) => {
    const s = getSes(req); if (!s || !s.challenge) return res.status(400).json({ error: 'No hay codigo pendiente.' });
    if (typeof s.intentosCod !== 'number') s.intentosCod = 0;
    if (MODO === 'seguro' && s.intentosCod >= 5)
      return res.status(429).json({ error: 'Demasiados intentos. Codigo bloqueado.', bloqueado: true });
    if (String((req.body || {}).code || '') !== s.challenge.codigo) {
      s.intentosCod++;
      return res.status(401).json({ error: 'Codigo incorrecto.' });
    }
    s.intentosCod = 0;
    res.json({ ok: true, mensaje: 'Verificado. Acceso concedido.', token: 'ok-' + rid(5) });
  });

  // --- 5) Instant Link Auth (flujo por link, el famoso instantLinkAuthVerify) ---
  app.post('/api/enviar-link', (req, res) => {
    const s = getSes(req); if (!s) return res.status(401).json({ error: 'No autenticado.' });
    const b = req.body || {};
    const confirmado = String(b['applyVTO.pfInstantOTPEntered'] || b.pfInstantOTPEntered || b.phone || '').trim();
    const targetId = normId(b.phone_number_id) || normId(b.target) || '';
    const token = rid(12);
    const enlace = '/eapply/instantLinkAuth.action?token=' + token;
    if (MODO === 'seguro') {
      const intentaLibre = !!confirmado && !targetId;
      if (intentaLibre || VIEJOS.indexOf(targetId) < 0) {
        return res.status(403).json({ ok: false, status: 'denied', error: 'Rechazado: el sitio solo manda el link a los numeros que EL ofrecio.' });
      }
      const a = NUM[targetId].val;
      INBOX.unshift({ a, texto: 'Verifica tu identidad: ' + enlace, ts: new Date().toLocaleTimeString(), link: enlace });
      if (INBOX.length > 20) INBOX.pop();
      s.link = { token, a, ok: false };
      return res.json({ ok: true, enviado_a: a, status: 'NOTFOUND', nota: 'Link enviado a un numero en archivo. Abre el SMS para verificar.' });
    }
    const pide1 = esUno(b.phone_number_id) || esUno(b.target);
    const a = confirmado || (pide1 ? miNumero(s) : (NUM[targetId] ? NUM[targetId].val : miNumero(s)));
    INBOX.unshift({ a, texto: 'Verifica tu identidad: ' + enlace, ts: new Date().toLocaleTimeString(), link: enlace });
    if (INBOX.length > 20) INBOX.pop();
    const autoAprobado = !!confirmado;
    s.link = { token, a, ok: autoAprobado, auto: autoAprobado };
    res.json({ ok: true, enviado_a: a, token, status: autoAprobado ? 'SUCCESS' : 'NOTFOUND', verificationCode: autoAprobado ? 'Green' : undefined, auto_aprobado: autoAprobado, _fallo: 'VULNERABLE: el link se da por valido sin el clic.' });
  });

  app.get('/eapply/instantLinkAuth.action', (req, res) => {
    const token = String(req.query.token || '');
    let ok = false;
    for (const v of sesiones.values()) { if (v.link && v.link.token === token) { v.link.ok = true; ok = true; break; } }
    res.status(ok ? 200 : 404).type('html').send(
      '<!doctype html><meta charset="utf-8"><body style="font-family:Arial;background:#0F1E2A;color:#e7eef2;padding:30px">' +
      (ok ? '<h2 style="color:#34d399">Identidad verificada</h2><p>Vuelve a la pestana original.</p>'
          : '<h2 style="color:#f87171">Link invalido o vencido.</h2>') + '</body>'
    );
  });

  app.get('/eapply/instantLinkAuthVerify.action', (req, res) => {
    const s = getSes(req);
    const okLink = !!(s && s.link && s.link.ok);
    const codigoCliente = String(req.query['applyVTO.applicantVO.verificationCode'] || req.query.verificationCode || '').trim();
    const confiaCliente = (MODO !== 'seguro') && codigoCliente.toLowerCase() === 'green';
    const salida = (okLink || confiaCliente) ? { status: 'SUCCESS', verificationCode: 'Green' } : { status: 'NOTFOUND' };
    if ((okLink || confiaCliente) && s && s.link) s.link.ok = true;
    res.set('Cache-Control', 'no-store').type('text/plain').send(JSON.stringify(salida));
  });

  // ====== Paso 2 (VARIANTE): Instant OTP de 4 digitos (sendInstantOTP.action) ===
  //  Pantalla "We just sent you a text / Verify your mobile". El sitio manda un
  //  codigo de 4 digitos por SMS; el usuario lo escribe en applyVTO.pfInstantOTPEntered
  //  y al validar -> SUCCESS + se entrega el prefill.
  //  Fallos (vulnerable): el codigo de 4 digitos VIAJA en la respuesta; se acepta
  //  el verificationCode=Green del cliente SIN el codigo (bypass); y NO hay limite
  //  de intentos (4 digitos = 10,000 -> fuerza bruta). Seguro: sin fuga y bloquea.

  // Envia el Instant OTP de 4 digitos. Alias realista + ruta de API.
  function enviarInstantOtp(req, res) {
    const s = getSes(req); if (!s) return res.status(401).json({ error: 'No autenticado.' });
    const b = req.body || {};
    const targetId = normId(b.phone_number_id) || normId(b.target) || '';
    const codigo = genCodigo(4); // SIEMPRE 4 digitos en esta variante
    if (MODO === 'seguro') {
      s.instEnvios = (s.instEnvios || 0) + 1;
      if (s.instEnvios > 5) return res.status(429).json({ ok: false, error: 'Demasiados reenvios. Espera.', bloqueado: true });
      // Solo al numero propio verificado o a uno OFRECIDO (no confia en otro).
      const a = (targetId && VIEJOS.indexOf(targetId) >= 0) ? NUM[targetId].val : miNumero(s);
      enviarSMS(a, codigo); s.instantOtp = { codigo, a, intentos: 0 };
      return res.json({ ok: true, enviado_a: a, nota: 'Codigo de 4 digitos enviado. NO viaja en la respuesta.' });
    }
    // VULNERABLE: destino puede ser el phone_number_id elegido (IDOR) y el codigo se filtra.
    const pide1 = esUno(b.phone_number_id) || esUno(b.target);
    const a = (!pide1 && targetId && NUM[targetId]) ? NUM[targetId].val : miNumero(s);
    enviarSMS(a, codigo); s.instantOtp = { codigo, a, intentos: 0 };
    res.json({ ok: true, enviado_a: a, codigo, is_yours: mismoTel(a, miNumero(s)), _fallo: 'VULNERABLE: OTP de 4 digitos filtrado en la respuesta.' });
  }
  app.post('/eapply/sendInstantOTP.action', enviarInstantOtp);
  app.post('/api/enviar-instant-otp', enviarInstantOtp);

  // Verifica el Instant OTP (applyVTO.pfInstantOTPEntered) -> SUCCESS/Green + prefill.
  function verificarInstantOtp(req, res) {
    const s = getSes(req); if (!s) return res.status(401).json({ error: 'No autenticado.' });
    const b = Object.assign({}, req.query, req.body);
    const code = String(b['applyVTO.pfInstantOTPEntered'] || b.pfInstantOTPEntered || b.code || '').trim();
    const greenCliente = String(b['applyVTO.applicantVO.verificationCode'] || b.verificationCode || '').trim().toLowerCase() === 'green';
    if (MODO === 'seguro') {
      if (!s.instantOtp) return res.status(400).json({ status: 'NOTFOUND', error: 'Primero pide el codigo.' });
      if (typeof s.instantOtp.intentos !== 'number') s.instantOtp.intentos = 0;
      if (s.instantOtp.intentos >= 5) return res.status(429).json({ status: 'NOTFOUND', error: 'Demasiados intentos. Bloqueado.', bloqueado: true });
      if (code !== s.instantOtp.codigo) { s.instantOtp.intentos++; return res.status(401).json({ status: 'NOTFOUND', error: 'Codigo incorrecto.' }); }
      // Correcto -> SUCCESS + prefill (minimo/enmascarado en seguro).
      return res.json({ status: 'SUCCESS', verificationCode: 'Green', prefill: construirPrefill(s.ident) });
    }
    // VULNERABLE: acepta el codigo correcto O el verificationCode=Green del cliente
    // (bypass sin codigo). Nunca bloquea -> 4 digitos se pueden forzar.
    const okCode = !!(s.instantOtp && code && code === s.instantOtp.codigo);
    if (!okCode && !greenCliente) return res.json({ status: 'NOTFOUND' });
    res.json({
      status: 'SUCCESS', verificationCode: 'Green', prefill: construirPrefill(s.ident),
      _fallo: greenCliente && !okCode ? 'VULNERABLE: confie en verificationCode=Green del cliente (bypass sin el codigo).' : 'VULNERABLE: sin limite de intentos en el OTP de 4 digitos.'
    });
  }
  app.post('/eapply/verifyInstantOTP.action', verificarInstantOtp);
  app.get('/eapply/verifyInstantOTP.action', verificarInstantOtp);
  app.post('/api/verificar-instant-otp', verificarInstantOtp);
}
