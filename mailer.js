// mailer.js — Envio del enlace magico por email.
import nodemailer from 'nodemailer';

const hasSmtp = !!process.env.SMTP_HOST;

let transporter = null;
if (hasSmtp) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true', // true = puerto 465
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

export async function sendMagicLink(email, link) {
  // MODO DESARROLLO: si no hay SMTP configurado, imprimimos el enlace en consola
  // para que puedas probar sin montar correo real.
  if (!transporter) {
    console.log('\n==================================================');
    console.log('  MAGIC LINK  (modo desarrollo, sin SMTP)');
    console.log('  Para:   ' + email);
    console.log('  Enlace: ' + link);
    console.log('==================================================\n');
    return;
  }

  await transporter.sendMail({
    from: process.env.MAIL_FROM || 'no-reply@example.com',
    to: email,
    subject: 'Tu enlace de acceso',
    text: `Entra con este enlace (caduca en 15 minutos):\n\n${link}\n\nSi no lo pediste, ignora este correo.`,
    html: `
      <p>Entra con este enlace (caduca en 15 minutos):</p>
      <p><a href="${link}">${link}</a></p>
      <p style="color:#888;font-size:13px">Si no lo pediste, ignora este correo.</p>`,
  });
}
