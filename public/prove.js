// prove.js — UI del objetivo estilo Prove (externo por la CSP de helmet).
const $ = (id) => document.getElementById(id);
function show(id) { $(id).classList.remove('hidden'); }
function api(r, b) {
  return fetch(r, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {})
    .then((x) => x.json());
}

let VERIFICATION_ID = '';
let VERIFIED_NUM = '';

// Teléfono: si no trae prefijo, siempre USA +1. Formatea a +1-XXX-XXX-XXXX.
function normPhone(raw) {
  let d = String(raw || '').replace(/[^\d]/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  if (d.length === 10) return '+1-' + d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  return String(raw || '').trim();
}

async function pintarModo() { const r = await api('/api/modo'); $('modoTxt').textContent = r.modo; }
async function pintarInbox() {
  const r = await api('/api/inbox');
  const d = $('inbox');
  if (!r.inbox || !r.inbox.length) { d.textContent = '(sin mensajes)'; return; }
  d.innerHTML = r.inbox.map((m) => {
    const cuerpo = m.link ? ('Verifica: <a href="' + m.link + '" target="_blank" style="color:#7dd3fc">abrir link</a>') : m.texto;
    return '<div class="m"><span class="to">A ' + m.a + '</span> · ' + m.ts + '<br>' + cuerpo + '</div>';
  }).join('');
}

$('btnModo').onclick = async () => {
  const r = await api('/api/modo');
  await api('/api/modo', { modo: r.modo === 'seguro' ? 'vulnerable' : 'seguro' });
  pintarModo();
};
$('btnClear').onclick = async () => { await api('/api/inbox/limpiar', {}); pintarInbox(); };

// --- 1) Verificar identidad ---
$('b1').onclick = async () => {
  const phone = normPhone($('phone').value);
  $('phone').value = phone;
  const r = await api('/api/verificar-identidad', { phone, ssn4: $('ssn4').value });
  const m = $('m1');
  if (r.error) { m.className = 'msg bad'; m.textContent = r.error; return; }
  m.className = 'msg ok'; m.textContent = r.mensaje || 'Identidad verificada.';
  VERIFICATION_ID = r.verification_id || '';
  const pf = r.prefill || {};
  VERIFIED_NUM = pf.numero || '';
  // Pinta el prefill
  let h = 'Nombre: <b>' + (pf.nombre || '') + '</b>';
  if (pf.direccion) h += '<br>Dirección: ' + pf.direccion;
  if (pf.dob) h += '<br>DOB: ' + pf.dob;
  h += '<br>Número verificado: <b>' + (pf.numero || '') + '</b>';
  $('prefill').innerHTML = h;
  $('vnumPill').textContent = (pf.numero || '') + ' verificado';
  if ($('pfnum')) $('pfnum').value = pf.numero || '';
  // Pregunta de fuga del prefill (como R-Sec)
  const fuga = !!(pf.direccion || pf.dob);
  const leak = $('leak');
  leak.style.display = 'block';
  if (fuga) {
    leak.className = 'leak si';
    leak.innerHTML = '<b>¿El prefill filtró datos?</b> → SÍ. El servidor devolvió nombre, dirección y fecha de ' +
      'nacimiento <b>ANTES</b> de probar el código. Eso es una <b>fuga del prefill</b> (PII expuesta sin verificar OTP).';
  } else {
    leak.className = 'leak no';
    leak.innerHTML = '<b>¿El prefill filtró datos?</b> → No. El prefill viene mínimo/enmascarado: no expone PII antes del código.';
  }
  show('c2');
};

// --- 2) Continuar -> opciones del step-up ---
$('b2').onclick = async () => {
  const r = await api('/api/continuar', {});
  $('stepup').textContent = r.mensaje || '';
  const ops = (r.opciones || []).map((o, i) => {
    const phid = 'ph_' + o.id.replace(/\D/g, '');
    return '<option value="' + phid + '">' + phid + ' — ' + o.num + ' (' + o.op + ')</option>';
  }).join('');
  // Añadimos ph_1 (tu número) como opción para disparar el IDOR desde el selector.
  $('target').innerHTML = ops + '<option value="ph_1">ph_1 — TU número (IDOR)</option>';
  show('c3');
};

function pintarEnvio(r) {
  const m = $('m3');
  if (r.error) { m.className = 'msg bad'; m.textContent = r.error; return; }
  m.className = 'msg ok';
  let t = 'Enviado a ' + r.enviado_a;
  if (r.is_yours) t += ' · ⚠️ ¡llegó a TU número! (IDOR)';
  if (r.codigo) t += ' · (fuga) código=' + r.codigo;
  if (!r.codigo) t += ' · revisa el SMS';
  m.textContent = t;
  pintarInbox();
  show('c4');
}

// --- 3) Enviar código (naming realista: POST /api/prove/enviar) ---
async function enviarOtp() {
  const r = await api('/api/prove/enviar', {
    verification_id: VERIFICATION_ID,
    phone_number_id: $('target').value,
    payfonePrefillFlg: 'YES',
    pfInstantOTPFlow: 'YES',
    channel: 'sms',
  });
  pintarEnvio(r);
}
$('b3').onclick = enviarOtp;
$('b3r').onclick = enviarOtp;

// IDOR por número libre (applyVTO.pfInstantOTPEntered)
$('b3b').onclick = async () => {
  const r = await api('/api/prove/enviar', {
    verification_id: VERIFICATION_ID,
    'applyVTO.pfInstantOTPEntered': $('pfnum').value,
    payfonePrefillFlg: 'YES',
    pfInstantOTPFlow: 'YES',
    channel: 'sms',
  });
  pintarEnvio(r);
};

// --- 4) Verificar código ---
$('b4').onclick = async () => {
  const r = await api('/api/verificar-otp', { code: $('code').value });
  const m = $('m4');
  if (r.error) { m.className = 'msg bad'; m.textContent = r.error; return; }
  m.className = 'msg ok'; m.textContent = r.mensaje + ' (' + r.token + ')';
};

pintarModo();
pintarInbox();
setInterval(pintarInbox, 2500);
