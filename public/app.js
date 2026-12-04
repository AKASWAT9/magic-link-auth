// app.js — logica de la pantalla de login (externo por la CSP de helmet).
const form = document.getElementById('form');
const msg = document.getElementById('msg');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('email').value;
  const r = await fetch('/auth/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await r.json();
  msg.textContent = data.message || 'Si el email es valido, te enviamos un enlace.';
  msg.style.display = 'block';
  form.reset();
});
