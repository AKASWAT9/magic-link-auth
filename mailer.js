// mailer.js — Envio del enlace magico.
//
// Orden de preferencia:
//  1) API HTTP de Brevo (si hay BREVO_API_KEY) -> puerto 443, funciona en Render
//     y otros PaaS que BLOQUEAN los puertos SMTP (587/465).
//  2) SMTP via nodemailer (si hay SMTP_HOST) -> util en local u otros hosts.
//  3) Modo desarrollo: imprime el enlace en la consola.
import nodemailer from 'nodemailer';

const BREVO_API_KEY = process.env.BREVO_API_KEY;
const hasSmtp = !!process.env.SMTP_HOST;

// MAIL_FROM puede ser "Nombre <correo@dominio>" o solo "correo@dominio".
function parseFrom(raw) {
  if (!raw) return { email: 'no-reply@example.com', name: 'Acceso' };
  const m = raw.match(/^\s*(.*?)\s*<\s*([^>]+)\s*>\s*$/);
  if (m) return { name: m[1] || 'Acceso', email: m[2].trim() };
  return { email: raw.trim(), name: 'Acceso' };
}

let transporter = null;
if (!BREVO_API_KEY && hasSmtp) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', // true = puerto 465
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
}

export async function sendMagicLink(email, link) {
  const subject = 'Tu enlace de acceso';
  const text = `Entra con este enlace (caduca en 15 minutos):\n\n${link}\n\nSi no lo pediste, ignora este correo.`;
  const html = `
      <p>Entra con este enlace (caduca en 15 minutos):</p>
      <p><a href="${link}">${link}</a></p>
      <p style="color:#888;font-size:13px">Si no lo pediste, ignora este correo.</p>`;

  // 1) API HTTP de Brevo (recomendado en produccion / Render)
  if (BREVO_API_KEY) {
    const from = parseFrom(process.env.MAIL_FROM);
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: from.email, name: from.name },
        to: [{ email }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Brevo API ${res.status}: ${body}`);
    }
    return;
  }

  // 2) SMTP (local u otros hosts)
  if (transporter) {
    await transporter.sendMail({
      from: process.env.MAIL_FROM || 'no-reply@example.com',
      to: email,
      subject,
      text,
      html,
    });
    return;
  }

  // 3) Modo desarrollo: sin email configurado, el enlace sale por consola.
  console.log('\n==================================================');
  console.log('  MAGIC LINK  (modo desarrollo, sin email)');
  console.log('  Para:   ' + email);
  console.log('  Enlace: ' + link);
  console.log('==================================================\n');
}
