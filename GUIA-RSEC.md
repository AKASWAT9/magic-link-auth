# Pasar el objetivo Prove por R-Sec (runbook)

Objetivo en vivo: **https://magic-link-auth-d55b.onrender.com/prove**
Es TU sitio, datos ficticios. Flujo estilo Prove/Payfone: identidad (teléfono+SSN4)
→ prefill → "Send code to" → OTP, con IDOR y modo vulnerable/seguro.

## A) Capturar su tráfico con el proxy de R-Sec

1. Arranca R-Sec (panel en `http://localhost:8099`, proxy en `127.0.0.1:8080`).
2. Ya añadí la URL a `config.json` → `ambito.incluir`
   (`magic-link-auth-d55b.onrender.com`). **Reinicia R-Sec** para que la tome.
3. En el navegador pon el proxy HTTP/HTTPS en `127.0.0.1:8080` e instala la CA de
   R-Sec (para leer HTTPS; ver `docs/APRENDE.md`).
4. Abre `…/prove` y recorre el flujo. R-Sec guarda todo en `data/trafico.jsonl`.

## B) Qué debería detectar R-Sec

- **Fuga del prefill (PII):** en `POST /api/verificar-identidad` la respuesta trae
  `nombre`, `direccion`, `dob` ANTES del OTP → el **Extractor** lo marca
  (`ssn/dob/phone/…`). En modo **seguro** viene enmascarado (`A** D***`).
- **IDOR (step-up):** `POST /api/prove/enviar` con `phone_number_id`. Captúralo y en
  **Repetidor** cámbialo `ph_2` → `ph_1` (tu número): en **vulnerable** el código
  llega a TI y además viaja en la respuesta (`codigo`); en **seguro** → `403`.
- **sendCodeTo:** `GET /eapply/sendCode.action` sirve los radios MDC
  (`name="sendCodeTo" value=…` + "ending in XXXX") que tu `provereal.js` ya parsea.
- **Instant Link Auth:** `GET /eapply/instantLinkAuthVerify.action` responde
  `NOTFOUND` hasta el clic; luego `{"status":"SUCCESS","verificationCode":"Green"}`.

## C) Manejarlo desde el panel de R-Sec (modo Real)

`src/scan/provereal.js` ya habla este contrato y parsea el HTML MDC. Solo cambia el
sitio objetivo (base) a la URL de Render:

```
provereal.setBase('https://magic-link-auth-d55b.onrender.com')
```

Luego: verificar → continuar (identifica los números del `sendCodeTo`) → enviar
(IDOR) → fuerza del código / fuerza del SSN → bandeja. Igual que contra `mi-sitio`,
pero por HTTPS y en vivo.

## D) Cambiar vulnerable/seguro

Desde `…/prove` (botón "Cambiar") o `POST /api/modo {"modo":"seguro"|"vulnerable"}`.

## SMS real (opcional)

Por defecto el código sale en la bandeja (ficticio). Para SMS real, en Render →
Environment añade `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`
(usa el `sms.js` de la app).

> Ámbito: solo sitios tuyos o con permiso por escrito. No apuntes R-Sec a sitios
> reales de terceros (ej. el endpoint del banco): fuera de alcance.
