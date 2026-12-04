// onboarding.js — flujo Pre-Fill (demo). Externo por la CSP de helmet.
const $ = (id) => document.getElementById(id);

const stepPhone = $('step-phone');
const stepCode = $('step-code');
const stepReview = $('step-review');
const msg = $('msg');
const demoHint = $('demo-hint');

function setStep(n) {
  stepPhone.classList.toggle('hidden', n !== 1);
  stepCode.classList.toggle('hidden', n !== 2);
  stepReview.classList.toggle('hidden', n !== 3);
  $('st1').classList.toggle('on', n >= 1);
  $('st2').classList.toggle('on', n >= 2);
  $('st3').classList.toggle('on', n >= 3);
}

function showMsg(text, kind) {
  msg.textContent = text;
  msg.className = 'msg ' + (kind || 'err');
  msg.style.display = text ? 'block' : 'none';
}

async function post(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

function field(key, value) {
  const el = document.createElement('div');
  el.className = 'field';
  el.innerHTML =
    '<span class="check">✓</span><div class="text"><div class="k"></div><div class="v"></div></div>';
  el.querySelector('.k').textContent = key;
  el.querySelector('.v').textContent = value;
  return el;
}

// --- Paso 1: enviar codigo ---
$('phone-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showMsg('');
  const phone = $('phone').value.trim();
  const consent = $('consent').checked;
  if (!consent) return showMsg('Marca la casilla de consentimiento para continuar.', 'err');

  const { data } = await post('/onboarding/send-code', { phone, consent });
  if (!data.ok) return showMsg(data.error || 'No se pudo enviar el codigo.', 'err');

  setStep(2);
  $('code').focus();
  if (data.demo && data.code) {
    demoHint.textContent = `DEMO (sin SMS real): tu codigo es ${data.code}`;
    demoHint.style.display = 'block';
  }
});

// --- Paso 2: verificar y autocompletar ---
$('code-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showMsg('');
  const phone = $('phone').value.trim();
  const code = $('code').value.trim();

  const { data } = await post('/onboarding/verify-code', { phone, code });
  if (!data.ok) {
    // En modo live sin integracion real, el servidor avisa aqui.
    return showMsg(data.error || 'Codigo incorrecto o caducado.', 'err');
  }

  const p = data.prefill || {};
  const ident = $('ident');
  ident.replaceChildren();
  if (p.fullName) ident.appendChild(field('Nombre completo', p.fullName));
  if (p.dob) ident.appendChild(field('Fecha de nacimiento', p.dob));
  if (p.address) ident.appendChild(field('Direccion', p.address));
  if (p.ssnLast4) ident.appendChild(field('SSN', '•••-••-' + p.ssnLast4));
  setStep(3);
});

// --- Paso 3: crear cuenta ---
$('create-btn').addEventListener('click', async () => {
  showMsg('');
  const { data } = await post('/onboarding/create', {});
  if (data.ok && data.redirect) location.href = data.redirect;
  else showMsg(data.error || 'No se pudo crear la cuenta.', 'err');
});

$('restart-btn').addEventListener('click', () => {
  showMsg('');
  demoHint.style.display = 'none';
  $('code').value = '';
  setStep(1);
});
