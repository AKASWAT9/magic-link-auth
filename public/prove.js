// prove.js — Réplica fiel del flujo "estilo Prove" (externo por la CSP).
const $ = (id) => document.getElementById(id);
function api(r, b) {
  return fetch(r, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {})
    .then((x) => x.json().catch(() => ({})));
}
function text(r) { return fetch(r).then((x) => x.text()); }

const SCREENS = ['sc-start', 'sc-phone', 'sc-verify', 'sc-apply', 'sc-options', 'sc-results'];
function screen(id) { SCREENS.forEach((s) => $(s).classList.toggle('hidden', s !== id)); }
function step(name) {
  const order = ['start', 'apply', 'options', 'terms', 'results'];
  const idx = order.indexOf(name);
  document.querySelectorAll('#steps .s').forEach((el) => {
    const i = order.indexOf(el.getAttribute('data-step'));
    el.classList.toggle('on', i === idx);
    el.classList.toggle('done', i < idx);
  });
}

const S = { phone: '', ssn4: '', verification_id: '', token: '', prefill: {}, sel: '' };

function normPhone(raw) {
  let d = String(raw || '').replace(/[^\d]/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length === 10) return '+1-' + d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  return String(raw || '').trim();
}
const last4 = (p) => String(p || '').replace(/\D/g, '').slice(-4);
function fmtUS(p) { const d = String(p || '').replace(/\D/g, '').slice(-10); return d.length === 10 ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6) : p; }

// Estilo del paso 2: 'link' (Instant Link Auth) | 'instant' (OTP 4 dígitos en pantalla)
let PASO2 = 'link';

// Estado del envío (lo refresca pintarEnvio): 'demo' | 'real' y el nº verificado.
let ENVIO_MODE = 'demo';
let TEL_REAL_UI = '';
// Construye la nota del código bajo el campo de OTP según el modo de envío.
// En REAL no dice "demo": indica que el SMS salió al número verificado.
function notaSms(enviadoA, codigo, prefijo) {
  if (ENVIO_MODE === 'real') {
    const destino = TEL_REAL_UI || enviadoA;
    const cod = codigo ? ' — código: <b>' + codigo + '</b>' : '';
    return '<b>REAL</b> · SMS enviado a ' + destino + cod;
  }
  return '<b>(demo)</b> ' + (prefijo || 'Código enviado a ') + enviadoA +
    (codigo ? ' — en vulnerable viaja en la respuesta: <b>' + codigo + '</b>' : '');
}

// ---------- modo (lab) ----------
async function pintarModo() { const r = await api('/api/modo'); $('modoTxt').textContent = r.modo; }
$('btnModo').onclick = async () => {
  const r = await api('/api/modo');
  await api('/api/modo', { modo: r.modo === 'seguro' ? 'vulnerable' : 'seguro' });
  pintarModo();
};
$('btnPaso2').onclick = async () => {
  PASO2 = PASO2 === 'instant' ? 'link' : 'instant';
  $('paso2Txt').textContent = PASO2 === 'instant' ? 'Instant OTP (4 díg)' : 'link';
  // Mantén el sitio en el mismo formato para el panel de R-Sec.
  try { await api('/api/config', { metodo: PASO2 === 'instant' ? 'instant' : 'link' }); } catch (e) { /* demo */ }
};

// ---------- combinaciones demo (5 identidades + modo Twilio) ----------
async function pintarCombos() {
  const r = await api('/api/identidades');
  const box = $('combosList'); box.innerHTML = '';
  (r.identidades || []).forEach((it) => {
    const row = document.createElement('div');
    row.className = 'combos-row';
    row.innerHTML = '<span class="who">' + (it.nombre || '—') + ' · <small>' + (it.op || '') + '</small></span>' +
      '<span>SSN <code>' + it.ssn4 + '</code> · tel <code>' + it.phone + '</code></span>';
    row.onclick = () => {
      $('phone').value = it.phone; $('ssn4').value = it.ssn4;
      $('combosBox').classList.add('hidden');
      $('err-start').style.display = 'none';
    };
    box.appendChild(row);
  });
  const tw = $('combosTwilio');
  if (r.telReal) {
    tw.textContent = '📲 Modo REAL: elige cualquier demo (ese prefill) y el SMS llega a ' + r.telReal + '. Usa paso 2 = Instant OTP o método "código".';
  } else {
    tw.textContent = 'Modo REAL sin número: pon tu número verificado con el botón "nº real" de la barra.';
  }
}
$('btnCombos').onclick = () => {
  const b = $('combosBox');
  if (b.classList.contains('hidden')) { pintarCombos(); b.classList.remove('hidden'); }
  else b.classList.add('hidden');
};
$('combosClose').onclick = () => $('combosBox').classList.add('hidden');

// ---------- envío: DEMO <-> REAL (Twilio) ----------
// DEMO = nada sale; el código se ve en pantalla / respuesta (práctica + R-Sec).
// REAL = eliges un demo por sus 4 (ese prefill), pero el OTP llega como SMS REAL
//        a tu número verificado, sea cual sea el demo elegido.
async function pintarEnvio() {
  const c = await api('/api/config');
  ENVIO_MODE = c.envio === 'real' ? 'real' : 'demo';
  TEL_REAL_UI = c.telReal || '';
  const b = $('envioTxt');
  if (c.envio === 'real') {
    b.textContent = 'REAL → ' + (c.telReal || 'sin nº') + (c.smsPlantilla ? ' · ' + c.smsPlantilla : '');
    b.style.color = '#b00';
  } else {
    b.textContent = 'demo (código en pantalla)';
    b.style.color = '';
  }
}
$('btnEnvio').onclick = async () => {
  const c = await api('/api/config');
  if (c.envio === 'real') {
    await api('/api/config', { envio: 'demo' });
    alert('Modo DEMO: no sale ningún SMS. El código aparece en pantalla / en la respuesta (para practicar y para R-Sec).');
  } else {
    if (!c.twilio) {
      alert('No puedo pasar a REAL: Twilio no está conectado en el servidor.\n\nConfigura TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN y TWILIO_FROM en Render (Environment). Mientras tanto, todo es demo.');
      return;
    }
    if (!c.telReal) {
      const num = prompt('Modo REAL necesita tu número VERIFICADO en Twilio (en trial solo entrega a números verificados), formato +1XXXXXXXXXX:');
      if (num === null) return;
      const v = num.trim();
      if (!v) return;
      await api('/api/config', { telReal: v, smsPlantilla: 'sms_2fa' });
    }
    await api('/api/config', { envio: 'real' });
    alert('Modo REAL activado.\n\n• Elige un demo (botón "combos demo") → se carga ESE prefill.\n• El SMS llegará a TU número verificado, sea cual sea el demo.\n• Usa paso 2 = Instant OTP o método "código" (el flujo "link" no manda SMS).\n\nEl SMS lleva el código real del laboratorio. Para que el carrier lo ENTREGUE en EE.UU., el número emisor debe estar registrado en una campaña A2P 10DLC (si no, Twilio lo marca "Undelivered", error 30034).');
  }
  pintarEnvio();
};
// Editar / ver el número verificado sin cambiar de modo.
$('btnTel').onclick = async () => {
  const c = await api('/api/config');
  if (!c.twilio) { alert('Twilio no está conectado en el servidor.'); return; }
  const num = prompt('Número VERIFICADO en Twilio para el SMS real (formato +1XXXXXXXXXX).\nEdítalo si verificaste otro número. Déjalo VACÍO para quitarlo:', c.telReal || '');
  if (num === null) return;
  const v = num.trim();
  if (v) { await api('/api/config', { telReal: v, smsPlantilla: 'sms_2fa' }); alert('Número verificado: ' + v); }
  else { await api('/api/config', { telReal: '', envio: 'demo' }); alert('Número quitado. Vuelto a DEMO.'); }
  pintarEnvio();
};

// ---------- 1) START ----------
$('b-continue').onclick = async () => {
  $('err-start').style.display = 'none';
  const phone = normPhone($('phone').value);
  const ssn4 = $('ssn4').value.trim();
  if (!ssn4 || !phone) { $('err-start').textContent = 'Enter your SSN last 4 and mobile phone.'; $('err-start').style.display = 'block'; return; }
  S.phone = phone; S.ssn4 = ssn4;
  const r = await api('/api/verificar-identidad', { phone, ssn4 });
  if (!r.ok) {
    $('err-start').textContent = "We couldn't find your info with those details. (usa el botón «combos demo» abajo)";
    $('err-start').style.display = 'block'; return;
  }
  S.verification_id = r.verification_id || '';
  S.prefill = r.prefill || {};
  if (PASO2 === 'instant') {
    // Variante: manda un código de 4 dígitos (sendInstantOTP.action) y muestra
    // la pantalla "Verify your mobile".
    const io = await api('/eapply/sendInstantOTP.action', { 'applyVTO.applicantVO.payfonePrefillFlg': 'YES' });
    $('vend').textContent = fmtUS(phone);
    const dm = $('iotpdemo');
    dm.style.display = (io.codigo || ENVIO_MODE === 'real') ? 'block' : 'none';
    dm.innerHTML = (io.codigo || ENVIO_MODE === 'real') ? notaSms(io.enviado_a, io.codigo) : '';
    screen('sc-verify'); step('start');
    return;
  }
  // Envía el link (Instant Link Auth) al número propio verificado.
  const lk = await api('/api/enviar-link', { phone_number_id: 'ph_1' });
  S.token = lk.token || '';
  $('end4').textContent = last4(phone);
  screen('sc-phone'); step('start');
  startPoll();
};

// ---------- 2b) VERIFY YOUR MOBILE (Instant OTP 4 dígitos) ----------
$('b-verifynow').onclick = async () => {
  $('err-verify').style.display = 'none';
  const code = $('iotp').value.trim();
  if (!/^\d{4}$/.test(code)) { $('err-verify').textContent = 'Enter the 4-digit code.'; $('err-verify').style.display = 'block'; return; }
  const r = await api('/eapply/verifyInstantOTP.action', { 'applyVTO.pfInstantOTPEntered': code, 'applyVTO.applicantVO.payfonePrefillFlg': 'YES' });
  if (!r || r.status !== 'SUCCESS') { $('err-verify').textContent = 'Oops, looks like the code entered was incorrect. Please try again'; $('err-verify').style.display = 'block'; return; }
  if (r.prefill) S.prefill = r.prefill; // el prefill se entrega en SUCCESS
  renderConfirm();
  screen('sc-apply'); step('apply');
};
$('iresend').onclick = async (e) => {
  e.preventDefault();
  const io = await api('/eapply/sendInstantOTP.action', { 'applyVTO.applicantVO.payfonePrefillFlg': 'YES' });
  const dm = $('iotpdemo');
  dm.style.display = (io.codigo || ENVIO_MODE === 'real') ? 'block' : 'none';
  dm.innerHTML = (io.codigo || ENVIO_MODE === 'real') ? notaSms(io.enviado_a, io.codigo, 'Nuevo código a ') : '';
};

// ---------- 2) CHECK YOUR PHONE (link + polling) ----------
let pollT = null;
function startPoll() {
  if (pollT) clearInterval(pollT);
  pollT = setInterval(checkLink, 2000);
  checkLink();
}
async function checkLink() {
  const r = await api('/eapply/instantLinkAuthVerify.action?_=' + Date.now());
  if (r && r.status === 'SUCCESS') {
    if (pollT) clearInterval(pollT);
    renderConfirm();
    screen('sc-apply'); step('apply');
  }
}
$('openlink').onclick = async (e) => {
  e.preventDefault();
  if (S.token) await fetch('/eapply/instantLinkAuth.action?token=' + encodeURIComponent(S.token));
  checkLink();
};
$('resend').onclick = (e) => { e.preventDefault(); api('/api/enviar-link', { phone_number_id: 'ph_1' }).then((lk) => { S.token = lk.token || S.token; }); };

// ---------- 3) APPLY (confirm prefill) ----------
function renderConfirm() {
  const p = S.prefill || {};
  const rows = [
    ['Full Name', p.nombre],
    ['Address', p.direccion],
    ['Phone Number', p.telefono || p.numero],
    ['SSN', p.ssn || ''],
    ['Date of Birth', p.dob || ''],
  ].filter((x) => x[1]);
  $('confirm').innerHTML = rows.map((x) => '<div class="rowk"><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div></div>').join('');
}
$('b-apply').onclick = async () => {
  await api('/api/continuar', {});
  const html = await text('/eapply/sendCode.action');
  const opts = [];
  const re = /<input\b[^>]*name="sendCodeTo"[^>]*value="(\d+)"[^>]*>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const near = html.slice(m.index, m.index + 400);
    const lm = near.match(/ending in\s*(\d{3,5})/i);
    opts.push({ phone_number_id: 'ph_' + (opts.length + 2), cola: lm ? lm[1] : m[1].slice(-4) });
  }
  $('optlist').innerHTML = opts.map((o, i) =>
    '<div class="optitem' + (i === 0 ? ' sel' : '') + '" data-id="' + o.phone_number_id + '"><div class="radio"></div>' +
    '<div>Phone number ending in <b>' + o.cola + '</b></div></div>').join('');
  S.sel = opts.length ? opts[0].phone_number_id : 'ph_2';
  document.querySelectorAll('.optitem').forEach((el) => {
    el.onclick = () => {
      document.querySelectorAll('.optitem').forEach((x) => x.classList.remove('sel'));
      el.classList.add('sel'); S.sel = el.getAttribute('data-id');
    };
  });
  $('otpwrap').classList.add('hidden');
  $('otpdemo').style.display = 'none';
  screen('sc-options'); step('options');
};

// ---------- 4) OPTIONS (send code to -> OTP) ----------
$('b-sendcode').onclick = async () => {
  $('err-opt').style.display = 'none';
  const r = await api('/api/prove/enviar', {
    verification_id: S.verification_id, phone_number_id: S.sel,
    payfonePrefillFlg: 'YES', pfInstantOTPFlow: 'YES', channel: 'sms',
  });
  if (!r.ok) { $('err-opt').textContent = r.error || 'Could not send code.'; $('err-opt').style.display = 'block'; return; }
  const dm = $('otpdemo');
  dm.style.display = 'block';
  if (ENVIO_MODE === 'real') {
    dm.innerHTML = notaSms(r.enviado_a, r.codigo);
  } else {
    dm.innerHTML = r.codigo
      ? '<b>(demo)</b> Código enviado a ' + r.enviado_a + ' — en vulnerable viaja en la respuesta: <b>' + r.codigo + '</b>'
      : '<b>(demo)</b> Código enviado a ' + r.enviado_a + ' (modo seguro: no se revela).';
  }
  $('otpwrap').classList.remove('hidden');
  $('otp').focus();
};
$('b-verify').onclick = async () => {
  $('err-opt').style.display = 'none';
  const r = await api('/api/verificar-otp', { code: $('otp').value.trim() });
  if (!r.ok) { $('err-opt').textContent = r.error || 'Incorrect code.'; $('err-opt').style.display = 'block'; return; }
  screen('sc-results'); step('results');
};

// ---------- 5) RESULTS ----------
$('restart').onclick = (e) => { e.preventDefault(); location.reload(); };

pintarModo();
pintarEnvio();
screen('sc-start'); step('start');
