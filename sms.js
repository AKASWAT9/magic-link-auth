// sms.js — Envio de SMS (codigos OTP).
//
// Orden de preferencia:
//  1) Twilio via API HTTP (si hay TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_FROM).
//     Usamos fetch con autenticacion Basic -> no hace falta instalar el SDK de Twilio.
//  2) Modo DEMO: no hay proveedor configurado, el codigo se imprime en la consola
//     del servidor. Util para practicar/aprender el flujo sin pagar SMS reales.
//
// Cualquier otro proveedor (Vonage, MessageBird, Brevo SMS, Amazon SNS...) se
// enchufaria aqui de forma analoga.

const TWILIO_SID = process.env.TWILIO_ACCOUNT_SID;
const TWILIO_TOKEN = process.env.TWILIO_AUTH_TOKEN;
const TWILIO_FROM = process.env.TWILIO_FROM;

const hasTwilio = Boolean(TWILIO_SID && TWILIO_TOKEN && TWILIO_FROM);

// 'twilio' si hay credenciales reales; 'demo' en caso contrario.
export const SMS_PROVIDER = hasTwilio ? 'twilio' : 'demo';

// ¿Hay un proveedor real de SMS? (lo usa server.js para decidir si puede
// mostrar el codigo en pantalla en modo demo o no).
export const SMS_IS_REAL = hasTwilio;

export async function sendSms(to, body, opts = {}) {
  if (hasTwilio) {
    const auth = Buffer.from(`${TWILIO_SID}:${TWILIO_TOKEN}`).toString('base64');
    // En cuentas TRIAL, Twilio solo acepta plantillas predefinidas (error 572006):
    // el Body debe ser un identificador como 'sms_2fa', no texto libre. Si se pasa
    // opts.template, se envia ese identificador; si no, el texto normal (cuentas de pago).
    const cuerpo = (opts && opts.template) ? String(opts.template) : body;
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_SID}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, From: TWILIO_FROM, Body: cuerpo }),
      }
    );
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`Twilio ${res.status}: ${t}`);
    }
    return;
  }

  // Modo DEMO: sin proveedor, el SMS sale por consola.
  console.log('\n==================================================');
  console.log('  SMS  (modo demo, sin proveedor real)');
  console.log('  Para:    ' + to);
  console.log('  Mensaje: ' + body);
  console.log('==================================================\n');
}
