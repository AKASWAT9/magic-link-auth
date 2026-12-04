// prove.js — Réplica fiel del flujo "estilo Prove" (externo por la CSP).
const $ = (id) => document.getElementById(id);
function api(r, b) {
  return fetch(r, b ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : {})
    .then((x) => x.json().catch(() => ({})));
}
function text(r) { return fetch(r).then((x) => x.text()); }

const SCREENS = ['sc-start', 'sc-phone', 'sc-apply', 'sc-options', 'sc-results'];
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

// ---------- modo (lab) ----------
async function pintarModo() { const r = await api('/api/modo'); $('modoTxt').textContent = r.modo; }
$('btnModo').onclick = async () => {
  const r = await api('/api/modo');
  await api('/api/modo', { modo: r.modo === 'seguro' ? 'vulnerable' : 'seguro' });
  pintarModo();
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
    $('err-start').textContent = "We couldn't find your info with those details. (demo: SSN 5060 · +1-302-310-9171)";
    $('err-start').style.display = 'block'; return;
  }
  S.verification_id = r.verification_id || '';
  S.prefill = r.prefill || {};
  // Envía el link (Instant Link Auth) al número propio verificado.
  const lk = await api('/api/enviar-link', { phone_number_id: 'ph_1' });
  S.token = lk.token || '';
  $('end4').textContent = last4(phone);
  screen('sc-phone'); step('start');
  startPoll();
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
  dm.innerHTML = r.codigo
    ? '<b>(demo)</b> Código enviado a ' + r.enviado_a + ' — en vulnerable viaja en la respuesta: <b>' + r.codigo + '</b>'
    : '<b>(demo)</b> Código enviado a ' + r.enviado_a + ' (modo seguro: no se revela).';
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
screen('sc-start'); step('start');
