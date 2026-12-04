// lab.js — laboratorio IDOR (demo). Externo por la CSP de helmet.
const $ = (id) => document.getElementById(id);

const state = { phone: '', verified: false, ssn4: '', myId: 0, safe: false };

async function post(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function getJSON(url) {
  const r = await fetch(url);
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
function unlock(id) { $(id).classList.remove('locked'); }
function markDone(id) { $(id).classList.add('done'); }
function showMsg(id, text, kind) {
  const el = $(id);
  el.textContent = text || '';
  el.className = 'msg ' + (kind || 'err');
  el.style.display = text ? 'block' : 'none';
}

// ---------- Paso 1: verificar ----------
$('send-code').addEventListener('click', async () => {
  showMsg('err1', '');
  const phone = $('phone').value.trim();
  if (!phone) return showMsg('err1', 'Escribe un telefono.', 'err');
  const { data } = await post('/lab/verify/request', { phone });
  if (!data.ok) return showMsg('err1', data.error || 'No se pudo enviar.', 'err');
  state.phone = phone;
  $('otp-wrap').style.display = 'block';
  $('code').focus();
});

$('check-code').addEventListener('click', async () => {
  showMsg('err1', '');
  const code = $('code').value.trim();
  const { data } = await post('/lab/verify/check', { phone: state.phone, code });
  if (!data.ok) return showMsg('err1', data.error || 'Codigo incorrecto.', 'err');
  state.verified = true;
  $('ok1').style.display = 'block';
  markDone('s1');
  unlock('s2');
  $('ssn4').focus();
});

// ---------- Paso 2: prefill ----------
function field(k, v) {
  const el = document.createElement('div');
  el.className = 'f';
  el.innerHTML = '<span class="chk">✓</span><div><div class="k"></div><div class="v"></div></div>';
  el.querySelector('.k').textContent = k;
  el.querySelector('.v').textContent = v;
  return el;
}

$('do-prefill').addEventListener('click', async () => {
  showMsg('err2', '');
  const ssn4 = $('ssn4').value.trim();
  const { data } = await post('/lab/prefill', { phone: state.phone, ssnLast4: ssn4 });
  if (!data.ok) return showMsg('err2', data.error || 'No se pudo autocompletar.', 'err');
  state.ssn4 = ssn4;
  const p = data.prefill || {};
  const box = $('ident');
  box.replaceChildren();
  box.appendChild(field('Nombre completo', p.fullName));
  box.appendChild(field('Fecha de nacimiento', p.dob));
  box.appendChild(field('Direccion', p.address));
  box.appendChild(field('SSN', '•••-••-' + p.ssnLast4));
  box.style.display = 'block';
  markDone('s2');
  unlock('s3');
});

// ---------- Paso 3: enviar/crear ----------
$('do-create').addEventListener('click', async () => {
  showMsg('err3', '');
  showMsg('ok3', '');
  const { data } = await post('/lab/create', { phone: state.phone, ssnLast4: state.ssn4 });
  if (!data.ok) return showMsg('err3', data.error || 'No se pudo crear.', 'err');
  state.myId = data.id;
  showMsg('ok3', `Cuenta creada con id #${data.id} (${data.account.fullName}).`, 'okm');
  markDone('s3');
  unlock('s4');
  unlock('s5');
  $('qid').value = data.id;
  loadTargets();
});

// ---------- Paso 4: IDOR ----------
async function loadTargets() {
  const { data } = await getJSON('/lab/accounts');
  if (!data.ok) return;
  const wrap = $('targets');
  wrap.replaceChildren();
  for (const a of data.accounts) {
    const c = document.createElement('span');
    c.className = 'chip' + (a.id === state.myId ? ' mine' : '');
    c.textContent = `#${a.id} ${a.full_name}` + (a.id === state.myId ? ' (tu)' : '');
    c.addEventListener('click', () => { $('qid').value = a.id; query(); });
    wrap.appendChild(c);
  }
}

async function query() {
  const id = $('qid').value.trim();
  if (!id) return;
  const { status, data } = await getJSON(`/lab/account/${encodeURIComponent(id)}?safe=${state.safe ? 1 : 0}`);
  const leak = $('leak');

  if (status === 403 || data.blocked) {
    leak.className = 'leak safe';
    leak.innerHTML = `<div class="lh">🛡️ ${data.error || '403 Prohibido'}</div>
      <div class="f"><span>Modo seguro</span><b>el recurso no es tuyo → bloqueado</b></div>`;
    leak.style.display = 'block';
    return;
  }
  if (!data.ok) {
    leak.className = 'leak';
    leak.innerHTML = `<div class="lh">${data.error || 'Error'}</div>`;
    leak.style.display = 'block';
    return;
  }

  const a = data.account;
  const mine = data.mine;
  const vulnerable = !data.safe && !mine; // leiste datos de OTRA persona
  leak.className = 'leak' + (mine ? ' safe' : '');
  leak.innerHTML = `
    <div class="lh">${mine ? '✓ Tu propia cuenta #' + a.id
      : (vulnerable ? '⚠️ FUGA IDOR: has leido la cuenta #' + a.id + ' de otra persona'
                    : 'Cuenta #' + a.id)}</div>
    <div class="f"><span>Nombre</span><b>${a.fullName}</b></div>
    <div class="f"><span>Fecha nac.</span><b>${a.dob}</b></div>
    <div class="f"><span>Direccion</span><b>${a.address}</b></div>
    <div class="f"><span>Telefono</span><b>${a.phone || '-'}</b></div>
    <div class="f"><span>SSN</span><b>•••-••-${a.ssnLast4}</b></div>`;
  leak.style.display = 'block';
}
$('do-query').addEventListener('click', query);

// ---------- Paso 5: resistencia ----------
$('safe-toggle').addEventListener('change', (e) => {
  state.safe = e.target.checked;
  $('safe-label').textContent = 'Modo seguro: ' + (state.safe ? 'ACTIVADO' : 'desactivado');
  $('mode').innerHTML = state.safe
    ? 'Modo actual: <b class="seg">SEGURO</b> (comprueba que el id es tuyo)'
    : 'Modo actual: <b class="ins">INSEGURO</b> (sin control de autorizacion)';
});

// ---------- Bandeja ----------
async function refreshInbox() {
  const { data } = await getJSON('/lab/inbox');
  if (!data.ok) return;
  const box = $('inbox');
  if (!data.messages.length) {
    box.innerHTML = '<div class="empty">Sin mensajes todavia.</div>';
    return;
  }
  box.replaceChildren();
  for (const m of data.messages) {
    const el = document.createElement('div');
    el.className = 'sms';
    const body = m.body.replace(/\b(\d{6})\b/, '<span class="code">$1</span>');
    const t = new Date(m.created_at).toLocaleTimeString();
    el.innerHTML = `<div class="to">Para ${m.phone} · ${t}</div><div class="bd">${body}</div>`;
    box.appendChild(el);
  }
}
refreshInbox();
setInterval(refreshInbox, 2500);
