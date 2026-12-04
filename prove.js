// prove.js — Adaptador para un proveedor de "Pre-Fill" de identidad
// (estilo Prove Pre-Fill / Prove Identity).
//
// ┌──────────────────────────────────────────────────────────────────────────┐
// │  QUE ES "PRE-FILL"                                                         │
// │  Un servicio B2B regulado que, a partir de un numero de telefono cuya      │
// │  POSESION se ha verificado (OTP) y CON CONSENTIMIENTO del usuario,         │
// │  autocompleta nombre, fecha de nacimiento y direccion desde fuentes        │
// │  autoritativas (operadoras, bureaus). Se rige por FCRA/GLBA y exige un     │
// │  "proposito permitido". No es algo que se consulte libremente.             │
// └──────────────────────────────────────────────────────────────────────────┘
//
//  MODO DEMO (por defecto):  devuelve datos 100% FICTICIOS generados localmente.
//                            NO consulta datos de ninguna persona real.
//
//  MODO LIVE (camino B, para mas adelante):  si defines PROVE_CLIENT_ID y
//  PROVE_API_KEY, este modulo pasa a "live" PERO la funcion de consulta real
//  esta DELIBERADAMENTE sin implementar: lanza un error en lugar de devolver
//  PII. Solo debes completarla cuando tengas:
//    - contrato con el proveedor (eres su cliente),
//    - un proposito permitido y base legal,
//    - y el consentimiento explicito del usuario registrado.
//  Hasta entonces el sistema NO fabrica ni devuelve datos reales de nadie.

const PROVE_CLIENT_ID = process.env.PROVE_CLIENT_ID;
const PROVE_API_KEY = process.env.PROVE_API_KEY;
const PROVE_BASE_URL = process.env.PROVE_BASE_URL || ''; // p.ej. https://api.proveapis.com

export const PROVE_MODE = PROVE_CLIENT_ID && PROVE_API_KEY ? 'live' : 'demo';

// --- Personas FICTICIAS para la demo (no corresponden a nadie real) ---
const PERSONAS_DEMO = [
  { fullName: 'Hannah Brooks',   dob: '1994-03-10', address: '245 Park Avenue, New York, NY 10167' },
  { fullName: 'Diego Fernández', dob: '1989-07-22', address: 'Calle Gran Vía 28, 28013 Madrid' },
  { fullName: 'Aisha Khan',      dob: '1997-11-05', address: '12 King Street, London W1K 6ED' },
  { fullName: 'Marco Rossi',     dob: '1985-01-30', address: 'Via Roma 15, 20121 Milano' },
  { fullName: 'Lucía Gómez',     dob: '1992-09-18', address: 'Av. Insurgentes Sur 300, 06700 CDMX' },
];

// Elegimos persona y SSN de forma determinista a partir del telefono, para que
// la demo sea consistente (el mismo numero -> siempre los mismos datos ficticios).
function hashNum(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

function mockPrefill(phone) {
  const h = hashNum(phone);
  const persona = PERSONAS_DEMO[h % PERSONAS_DEMO.length];
  const ssnLast4 = String(1000 + (h % 9000)); // 4 digitos ficticios
  return {
    demo: true, // SIEMPRE marcado como demo
    fullName: persona.fullName,
    dob: persona.dob,
    address: persona.address,
    ssnLast4,
  };
}

/**
 * Devuelve los datos de identidad asociados a un telefono verificado.
 * @param {string} phone  telefono en formato E.164 (+34..., +1...)
 * @param {{ consent: boolean }} opts  el usuario debe haber dado su consentimiento
 */
export async function prefillFromPhone(phone, { consent } = {}) {
  if (!consent) {
    throw new Error('Falta el consentimiento del usuario para el Pre-Fill.');
  }

  if (PROVE_MODE === 'live') {
    // ─────────────────────────────────────────────────────────────────────
    //  CAMINO B — INTEGRACION REAL (pendiente, a completar por ti)
    //
    //  Aqui iria la llamada autenticada a la API del proveedor, algo como:
    //
    //    const res = await fetch(`${PROVE_BASE_URL}/identity/v1/prefill`, {
    //      method: 'POST',
    //      headers: {
    //        authorization: `Bearer ${PROVE_API_KEY}`,
    //        'content-type': 'application/json',
    //      },
    //      body: JSON.stringify({ phoneNumber: phone, consentGiven: true }),
    //    });
    //    const data = await res.json();
    //    return { demo: false, fullName: data.name, dob: data.dob, ... };
    //
    //  NO lo dejamos activo: devolver PII real exige contrato, proposito
    //  permitido y consentimiento registrado. Mientras no exista ese marco,
    //  fallamos de forma segura en vez de inventar o filtrar datos.
    // ─────────────────────────────────────────────────────────────────────
    throw new Error(
      'PROVE_MODE=live pero la integracion real no esta implementada. ' +
        'Completa prefillFromPhone() con tu contrato y credenciales del proveedor ' +
        'antes de devolver datos reales.'
    );
  }

  // Modo demo: datos ficticios.
  return mockPrefill(phone);
}
