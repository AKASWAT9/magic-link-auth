# Twilio en el lab (SMS real) — y cómo dejarlo desconectado

El lab (`sms.js`) ya está **cableado para Twilio** y arranca **desconectado (modo
DEMO)** por defecto. No tienes que tocar código: el modo lo deciden 3 variables de
entorno.

## Estado por defecto: DESCONECTADO (demo)
Si **no** están las 3 variables de Twilio:
- `SMS_PROVIDER = demo`, `SMS_IS_REAL = false`.
- Los códigos salen por la consola del servidor / la bandeja en pantalla (no se envía SMS real, no cuesta nada).
- Es el estado actual. Para "Twilio desconectado" no hay que hacer nada.

## Conectar Twilio (lo haces tú — ver por qué abajo)
1. Crea una cuenta en <https://www.twilio.com/try-twilio> (verifica tu email y tu
   teléfono; el trial pide verificación por SMS).
2. En la consola de Twilio consigue:
   - **Account SID** y **Auth Token** (Dashboard).
   - Un **número** emisor (Phone Numbers → compra/activa uno; en trial solo puedes
     enviar a números verificados por ti).
3. Define estas 3 variables de entorno:

   | Variable | Valor |
   |----------|-------|
   | `TWILIO_ACCOUNT_SID` | el Account SID (empieza por `AC...`) |
   | `TWILIO_AUTH_TOKEN`  | el Auth Token |
   | `TWILIO_FROM`        | tu número Twilio en formato E.164, p. ej. `+13025551234` |

   - **En Render** (lab en la nube): servicio `magic-link-auth` → *Environment* →
     *Add Environment Variable* (las tres) → *Save* (redeploy automático).
   - **En local**: expórtalas antes de `npm start` (o ponlas en tu `.env` si usas uno).

Con las 3 presentes, al arrancar verás `SMS: Twilio (real)` y el código **ya no se
revela** en la respuesta del modo demo (`SMS_DEMO_REVEAL` se apaga solo).

## Probar con el "modo Twilio" de /prove
El panel/lab tiene un modo pensado justo para esto:
1. Conecta Twilio (3 variables, arriba).
2. Fija tu número real verificado como `telReal`:
   `POST /api/config {"telReal":"+1XXXXXXXXXX"}` (o env `MISITIO_TEL_REAL`).
3. En `/prove`, usa **ese** número con **cualquier** SSN4 → carga el prefill demo,
   llega un **SMS real** a tu teléfono y validas el **código verdadero**.

Para volver a desconectar: quita las 3 variables (o deja `telReal` vacío para salir
del modo Twilio sin tocar las credenciales).

## ¿Por qué no te creé la cuenta?
Crear una cuenta de Twilio exige **aceptar sus Términos**, introducir tus **datos
personales** y pasar **verificación por email y SMS** (y, para un número real, datos
de pago). Esos pasos son tuyos por seguridad: no acepto términos legales ni manejo
códigos de verificación o credenciales en tu nombre. Por eso lo dejo **cableado y
documentado**: en cuanto pegues las 3 variables, funciona sin cambiar nada más.
