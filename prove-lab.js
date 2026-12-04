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

// Identidad de prueba (ficticia, estilo captura "DEMO ADAMS").
const VALIDO = { phone: '+1-302-310-9171', ssn4: '5060' };

// Numeros "en archivo" (ficticios, rango 555). phone_id_1 = el numero propio
// (prefill/SNA); los VIEJOS (2,3,4) son los que la pantalla ofrece en el step-up.
const NUM = {
  phone_id_1: { val: process.env.MISITIO_MINUM || '+1-302-310-9171', op: 'Verizon' },
  phone_id_2: { val: '+1-786-555-9900', op: 'T-Mobile' },
  phone_id_3: { val: '+1-212-555-0101', op: 'AT&T' },
  phone_id_4: { val: '+1-415-555-7788', op: 'Mint' },
};
const VIEJOS = ['phone_id_2', 'phone_id_3', 'phone_id_4'];

let MODO = 'vulnerable';   // 'vulnerable' | 'seguro'
let METODO = 'codigo';     // 'link' | 'codigo' (para el step-up por link)
let OTP_LARGO = 6;
let VERIF_LARGO = 4;

const sesiones = new Map(); // psid -> { verificado, prefill, challenge, link, intentosCod }
const INBOX = [];           // bandeja SMS simulada
const intentosId = new Map();

const rid = (n) => crypto.randomBytes(n || 8).toString('hex');
function genCodigo(n) {
  n = Math.max(1, Math.min(8, Number(n) || 6));
  const min = Math.pow(10, n - 1), span = 9 * min;
  return String(Math.floor(min + Math.random() * span));
}
function normLargo(n, def) { n = Number(n); return (n === 4 || n === 5 || n === 6) ? n : (def || 6); }
function enmascarar(num) {
  const d = String(num || '').replace(/[^0-9]/g, '');
  if (d.length < 10) return num;
  const u = d.slice(-10);
  return '+1-' + u.slice(0, 3) + '-***-' + u.slice(6);
}
// Acepta ph_2 | phone_id_2 | 2 -> 'phone_id_2'
function normId(x) {
  const s = String(x || '').trim();
  const m = s.match(/(\d+)/);
  if (!m) return '';
  const id = 'phone_id_' + m[1];
  return NUM[id] ? id : '';
}

function construirPrefill() {
  // VULNERABLE: entrega datos personales ANTES de verificar el codigo (fuga).
  // SEGURO: solo lo minimo y enmascarado.
  return (MODO === 'seguro')
    ? { nombre: 'D*** A****', numero: enmascarar(NUM.phone_id_1.val), telefono: enmascarar(NUM.phone_id_1.val) + ' (Cell)', ssn: 'xxx-xx-****', dob: '**/**/****', prefillMinimo: true }
    : {
        nombre: 'DEMO ADAMS',
        direccion: '1301 N Harrison St, Apt 306, Wilmington, DE 19806',
        dob: '09/30/2026',
        numero: NUM.phone_id_1.val,
        telefono: '(302) 310-9171 (Cell)',
        ssn: 'xxx-xx-5060',
      };
}

// Registra el SMS en la bandeja y, si hay proveedor real (Twilio via sms.js), lo envia.
function hacerEnviarSMS(sendSms) {
  return (numero, codigo) => {
    const texto = 'Tu codigo de verificacion es: ' + codigo;
    INBOX.unshift({ a: numero, texto, ts: new Date().toLocaleTimeString() });
    if (INBOX.length > 20) INBOX.pop();
    try { Promise.resolve(sendSms(numero, texto)).catch(() => {}); } catch { /* demo */ }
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
  app.get('/api/config', (req, res) => res.json({ metodo: METODO, otpLargo: OTP_LARGO, verifLargo: VERIF_LARGO, modo: MODO }));
  app.post('/api/config', (req, res) => {
    const b = req.body || {};
    if (b.metodo === 'link' || b.metodo === 'codigo' || b.metodo === 'instant') METODO = b.metodo;
    if (b.otpLargo != null) OTP_LARGO = normLargo(b.otpLargo, OTP_LARGO);
    if (b.verifLargo != null) VERIF_LARGO = normLargo(b.verifLargo, VERIF_LARGO);
    res.json({ metodo: METODO, otpLargo: OTP_LARGO, verifLargo: VERIF_LARGO, modo: MODO });
  });

  // --- Bandeja de SMS ---
  app.get('/api/inbox', (req, res) => res.json({ inbox: INBOX, modo: MODO }));
  app.post('/api/inbox/limpiar', (req, res) => { INBOX.length = 0; intentosId.clear(); res.json({ ok: true }); });

  // --- 1) Verificar identidad: telefono + ultimos 4 del SSN ---
  app.post('/api/verificar-identidad', (req, res) => {
    const b = req.body || {};
    const tel = String(b.phone || '');
    const fallos = intentosId.get(tel) || 0;
    if (MODO === 'seguro' && fallos >= 5)
      return res.status(429).json({ error: 'Demasiados intentos. Identidad bloqueada temporalmente.', bloqueado: true });
    if (tel !== VALIDO.phone || String(b.ssn4 || '') !== VALIDO.ssn4) {
      intentosId.set(tel, fallos + 1);
      return res.status(401).json({ error: 'Telefono o SSN (ultimos 4) no coinciden.' });
    }
    intentosId.set(tel, 0);
    const prefill = construirPrefill();
    setSes(res, { verificado: true, prefill, intentosCod: 0 });
    // verification_id cosmetico (estilo Prove) ademas de la cookie de sesion.
    res.json({ ok: true, prefill, verification_id: 'ver_' + rid(4), mensaje: 'Identidad verificada. Prefill listo.' });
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
    // y ADEMAS filtra el codigo en la respuesta.
    const a = confirmado || (NUM[targetId] && NUM[targetId].val) || NUM.phone_id_2.val;
    enviarSMS(a, codigo); s.challenge = { codigo, a }; s.intentosCod = 0;
    const esTuyo = a === NUM.phone_id_1.val;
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
    const a = confirmado || (NUM[targetId] && NUM[targetId].val) || NUM.phone_id_2.val;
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
      const a = (targetId && VIEJOS.indexOf(targetId) >= 0) ? NUM[targetId].val : NUM.phone_id_1.val;
      enviarSMS(a, codigo); s.instantOtp = { codigo, a, intentos: 0 };
      return res.json({ ok: true, enviado_a: a, nota: 'Codigo de 4 digitos enviado. NO viaja en la respuesta.' });
    }
    // VULNERABLE: destino puede ser el phone_number_id elegido (IDOR) y el codigo se filtra.
    const a = (targetId && NUM[targetId]) ? NUM[targetId].val : NUM.phone_id_1.val;
    enviarSMS(a, codigo); s.instantOtp = { codigo, a, intentos: 0 };
    res.json({ ok: true, enviado_a: a, codigo, is_yours: a === NUM.phone_id_1.val, _fallo: 'VULNERABLE: OTP de 4 digitos filtrado en la respuesta.' });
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
      return res.json({ status: 'SUCCESS', verificationCode: 'Green', prefill: construirPrefill() });
    }
    // VULNERABLE: acepta el codigo correcto O el verificationCode=Green del cliente
    // (bypass sin codigo). Nunca bloquea -> 4 digitos se pueden forzar.
    const okCode = !!(s.instantOtp && code && code === s.instantOtp.codigo);
    if (!okCode && !greenCliente) return res.json({ status: 'NOTFOUND' });
    res.json({
      status: 'SUCCESS', verificationCode: 'Green', prefill: construirPrefill(),
      _fallo: greenCliente && !okCode ? 'VULNERABLE: confie en verificationCode=Green del cliente (bypass sin el codigo).' : 'VULNERABLE: sin limite de intentos en el OTP de 4 digitos.'
    });
  }
  app.post('/eapply/verifyInstantOTP.action', verificarInstantOtp);
  app.get('/eapply/verifyInstantOTP.action', verificarInstantOtp);
  app.post('/api/verificar-instant-otp', verificarInstantOtp);
}
