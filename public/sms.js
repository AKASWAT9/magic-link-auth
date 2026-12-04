// sms.js — login por codigo SMS (externo por la CSP de helmet).
const phoneForm = document.getElementById('phone-form');
const codeForm = document.getElementById('code-form');
const phoneInput = document.getElementById('phone');
const codeInput = document.getElementById('code');
const msg = document.getElementById('msg');
const demo = document.getElementById('demo');

function showMsg(text, kind) {
  msg.textContent = text;
  msg.className = 'msg ' + (kind || 'ok');
  msg.style.display = 'block';
}

async function post(url, body) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

phoneForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const phone = phoneInput.value.trim();
  const { data } = await post('/auth/sms/request', { phone });

  showMsg(data.message || 'Si el numero es valido, te enviamos un codigo.', 'ok');
  phoneForm.classList.add('hidden');
  codeForm.classList.remove('hidden');
  codeInput.focus();

  // Modo DEMO: el servidor nos devuelve el codigo para poder practicar.
  if (data.demo && data.code) {
    demo.textContent = `DEMO (sin SMS real): tu codigo es ${data.code}`;
    demo.style.display = 'block';
  }
});

codeForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const phone = phoneInput.value.trim();
  const code = codeInput.value.trim();
  const { data } = await post('/auth/sms/verify', { phone, code });

  if (data.ok && data.redirect) {
    location.href = data.redirect;
  } else {
    showMsg(data.error || 'Codigo incorrecto o caducado.', 'err');
  }
});
