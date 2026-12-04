// prove.js — Adaptador para un proveedor de "Pre-Fill" de identidad
// (estilo Prove Pre-Fill / Prove Identity).
//
// ┌──────────────────────────────────────────────────────────────────────────┐
// │  QUE ES "PRE-FILL"                                                         │
// │  Un servicio B2B regulado que, a partir de un numero de telefono cuya      │
// │  POSESION se ha verificado (OTP) + un dato de identidad (p.ej. SSN ult. 4) │
// │  y CON CONSENTIMIENTO del usuario, autocompleta nombre, fecha de           │
// │  nacimiento y direccion desde fuentes autoritativas. Se rige por           │
// │  FCRA/GLBA y exige un "proposito permitido".                               │
// └──────────────────────────────────────────────────────────────────────────┘
//
//  MODO DEMO (por defecto):  datos 100% FICTICIOS de un catalogo local.
//    - La "llave" es el SSN (ultimos 4 digitos): esos 4 digitos deciden QUE
//      identidad se devuelve (el telefono puede ser cualquiera, como en Prove,
//      donde el telefono solo prueba la POSESION por SMS).
//    - NO consulta datos de ninguna persona real.
//
//  MODO LIVE (camino B, para mas adelante):  si defines PROVE_CLIENT_ID y
//  PROVE_API_KEY la consulta real sigue SIN implementar a proposito: lanza un
//  error en vez de devolver PII, hasta que tengas contrato + proposito
//  permitido + consentimiento registrado.

const PROVE_CLIENT_ID = process.env.PROVE_CLIENT_ID;
const PROVE_API_KEY = process.env.PROVE_API_KEY;
const PROVE_BASE_URL = process.env.PROVE_BASE_URL || '';

export const PROVE_MODE = PROVE_CLIENT_ID && PROVE_API_KEY ? 'live' : 'demo';

// ───────────────────────────────────────────────────────────────────────────
//  CATALOGO FICTICIO  (ninguno corresponde a una persona real)
//  La llave de busqueda es ssnLast4 (unico por usuario). Los telefonos usan el
//  rango 555 (reservado para ficcion). Son datos de demostracion.
// ───────────────────────────────────────────────────────────────────────────
export const CATALOG = [
  { ssnLast4: '1234', fullName: 'Ana Demo',        dob: '1990-05-14', address: '123 Main St, Philadelphia, PA 19106',   phone: '+1-305-555-1234' },
  { ssnLast4: '4895', fullName: 'Hannah Brooks',   dob: '1994-03-10', address: '245 Park Avenue, New York, NY 10167',   phone: '+1-212-555-4895' },
  { ssnLast4: '2077', fullName: 'Marcus Lee',      dob: '1988-11-02', address: '500 Market St, San Francisco, CA 94105', phone: '+1-415-555-2077' },
  { ssnLast4: '3310', fullName: 'Sofia Ramirez',   dob: '1996-07-21', address: '88 Brickell Ave, Miami, FL 33131',      phone: '+1-786-555-3310' },
  { ssnLast4: '5521', fullName: 'David Kim',       dob: '1985-01-30', address: '77 Sunset Blvd, Los Angeles, CA 90028',  phone: '+1-213-555-5521' },
  { ssnLast4: '6042', fullName: 'Emily Carter',    dob: '1992-09-18', address: '10 Wacker Dr, Chicago, IL 60606',       phone: '+1-312-555-6042' },
  { ssnLast4: '7788', fullName: 'James Wilson',    dob: '1983-12-05', address: '55 Beacon St, Boston, MA 02108',        phone: '+1-617-555-7788' },
  { ssnLast4: '8123', fullName: 'Olivia Nguyen',   dob: '1998-02-27', address: '400 Pine St, Seattle, WA 98101',        phone: '+1-206-555-8123' },
  { ssnLast4: '9064', fullName: 'Daniel Johnson',  dob: '1991-06-11', address: '12 Hudson Yards, New York, NY 10001',   phone: '+1-646-555-9064' },
  { ssnLast4: '1050', fullName: 'Grace Thompson',  dob: '1989-04-08', address: '191 Peachtree St, Atlanta, GA 30303',   phone: '+1-404-555-1050' },
  { ssnLast4: '2461', fullName: 'Carlos Mendoza',  dob: '1993-10-19', address: '600 Congress Ave, Austin, TX 78701',    phone: '+1-512-555-2461' },
  { ssnLast4: '3879', fullName: 'Mia Davis',       dob: '1997-08-30', address: '3600 Las Vegas Blvd, Las Vegas, NV 89109', phone: '+1-702-555-3879' },
];

export function findBySsn4(ssn4) {
  const key = String(ssn4 || '').replace(/\D/g, '');
  return CATALOG.find((u) => u.ssnLast4 === key) || null;
}

// Para 4 digitos que NO esten en el catalogo, generamos una identidad ficticia
// determinista (los mismos 4 digitos -> siempre la misma persona ficticia).
const NOMBRES = ['Alex', 'Sam', 'Jordan', 'Taylor', 'Casey', 'Riley', 'Morgan', 'Jamie'];
const APELLIDOS = ['Stone', 'Rivera', 'Walsh', 'Pine', 'Hart', 'Cole', 'Reed', 'Vance'];
const CIUDADES = ['Denver, CO', 'Portland, OR', 'Nashville, TN', 'Tampa, FL', 'Mesa, AZ'];

function hashNum(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

function sinteticoPorSsn4(ssn4) {
  const h = hashNum('s' + ssn4);
  return {
    demo: true,
    exact: false, // no estaba en el catalogo: identidad sintetica
    fullName: `${NOMBRES[h % NOMBRES.length]} ${APELLIDOS[(h >> 3) % APELLIDOS.length]}`,
    dob: `19${80 + (h % 20)}-0${1 + (h % 9)}-1${h % 9}`,
    address: `${100 + (h % 900)} Demo Ave, ${CIUDADES[h % CIUDADES.length]}`,
    ssnLast4: String(ssn4),
  };
}

/**
 * Devuelve los datos de identidad para un telefono verificado.
 * En DEMO, la identidad la decide ssnLast4 (los 4 digitos del SSN).
 * @param {string} phone  telefono (solo prueba posesion; puede ser cualquiera)
 * @param {{ consent: boolean, ssnLast4?: string }} opts
 */
export async function prefillFromPhone(phone, { consent, ssnLast4 } = {}) {
  if (!consent) {
    throw new Error('Falta el consentimiento del usuario para el Pre-Fill.');
  }

  if (PROVE_MODE === 'live') {
    // ─────────────────────────────────────────────────────────────────────
    //  CAMINO B — INTEGRACION REAL (pendiente, a completar por ti)
    //  Aqui iria la llamada autenticada a la API del proveedor, p.ej.:
    //    const res = await fetch(`${PROVE_BASE_URL}/identity/v1/prefill`, {
    //      method: 'POST',
    //      headers: { authorization: `Bearer ${PROVE_API_KEY}`, 'content-type':'application/json' },
    //      body: JSON.stringify({ phoneNumber: phone, last4SSN: ssnLast4, consentGiven: true }),
    //    });
    //    const d = await res.json();
    //    return { demo:false, fullName:d.name, dob:d.dob, address:d.address, ssnLast4 };
    //
    //  NO activo: devolver PII real exige contrato, proposito permitido y
    //  consentimiento. Fallamos de forma segura en vez de inventar/filtrar.
    // ─────────────────────────────────────────────────────────────────────
    throw new Error(
      'PROVE_MODE=live pero la integracion real no esta implementada. ' +
        'Completa prefillFromPhone() con tu contrato y credenciales del proveedor ' +
        'antes de devolver datos reales.'
    );
  }

  // --- Modo demo ---
  const clean4 = String(ssnLast4 || '').replace(/\D/g, '');
  if (clean4.length === 4) {
    const hit = findBySsn4(clean4);
    if (hit) return { demo: true, exact: true, ...hit };
    return sinteticoPorSsn4(clean4); // 4 digitos validos pero fuera del catalogo
  }

  // Sin SSN: elegimos del catalogo de forma determinista por el telefono.
  const u = CATALOG[hashNum(phone) % CATALOG.length];
  return { demo: true, exact: true, ...u };
}
