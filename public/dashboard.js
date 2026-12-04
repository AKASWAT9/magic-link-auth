// dashboard.js — boton de cerrar sesion (externo por la CSP de helmet).
document.getElementById('logout').onclick = async () => {
  await fetch('/auth/logout', { method: 'POST' });
  location.href = '/';
};
