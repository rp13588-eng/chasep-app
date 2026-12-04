// Service worker de CHASEP Reportes. El workflow de Pages reemplaza __VERSION__ por el SHA del commit.
const VERSION = "__VERSION__";
const SHELL = `shell-${VERSION}`;
const CACHE_API = "api-v1";
const CACHE_ARCHIVOS = "archivos-v1";

const ORIGENES_API = ["https://chasep-reportes.chasep13588.workers.dev", "http://localhost:8787"];
const MAX_DETALLES = 50;
const MAX_ARCHIVOS = 300;
const MAX_IMAGEN = 2 * 1024 * 1024;

const ARCHIVOS_SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "js/alta.js",
  "js/app.js",
  "js/api.js",
  "js/bandeja.js",
  "js/bloqueo.js",
  "js/config.js",
  "js/logica.js",
  "js/reenviar.js",
  "js/rutas.js",
  "js/sesion.js",
  "js/ui.js",
  "vendor/simplewebauthn-browser/helpers/base64URLStringToBuffer.js",
  "vendor/simplewebauthn-browser/helpers/browserSupportsPasskeys.js",
  "vendor/simplewebauthn-browser/helpers/browserSupportsWebAuthn.js",
  "vendor/simplewebauthn-browser/helpers/browserSupportsWebAuthnAutofill.js",
  "vendor/simplewebauthn-browser/helpers/bufferToBase64URLString.js",
  "vendor/simplewebauthn-browser/helpers/getBrowserCapabilities.js",
  "vendor/simplewebauthn-browser/helpers/identifyAuthenticationError.js",
  "vendor/simplewebauthn-browser/helpers/identifyRegistrationError.js",
  "vendor/simplewebauthn-browser/helpers/identifySignalError.js",
  "vendor/simplewebauthn-browser/helpers/isValidDomain.js",
  "vendor/simplewebauthn-browser/helpers/platformAuthenticatorIsAvailable.js",
  "vendor/simplewebauthn-browser/helpers/toAuthenticatorAttachment.js",
  "vendor/simplewebauthn-browser/helpers/toPublicKeyCredentialDescriptor.js",
  "vendor/simplewebauthn-browser/helpers/webAuthnAbortService.js",
  "vendor/simplewebauthn-browser/helpers/webAuthnError.js",
  "vendor/simplewebauthn-browser/index.js",
  "vendor/simplewebauthn-browser/methods/sendSignal.js",
  "vendor/simplewebauthn-browser/methods/startAuthentication.js",
  "vendor/simplewebauthn-browser/methods/startRegistration.js",
  "vendor/simplewebauthn-browser/types/dom.js",
  "vendor/simplewebauthn-browser/types/index.js",
  "fonts/outfit.woff2",
  "fonts/plus-jakarta-sans.woff2",
  "icons/icono.svg",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ARCHIVOS_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const nombre of await caches.keys()) {
        if (nombre.startsWith("shell-") && nombre !== SHELL) await caches.delete(nombre);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (ORIGENES_API.includes(url.origin)) {
    if (/^\/(cards(\/[^/]+)?|config)$/.test(url.pathname)) e.respondWith(redPrimero(req, url));
    else if (url.pathname.startsWith("/f/")) e.respondWith(archivo(req, url));
    return;
  }

  if (url.origin === self.location.origin) e.respondWith(shell(req));
});

async function shell(req) {
  const c = await caches.open(SHELL);
  const hallado = await c.match(req, { ignoreSearch: true });
  if (hallado) return hallado;
  try {
    return await fetch(req);
  } catch (err) {
    if (req.mode === "navigate") {
      const inicio = await c.match("index.html");
      if (inicio) return inicio;
    }
    throw err;
  }
}

// Clave de caché sin cabeceras: la sesión cambia pero la URL identifica el recurso.
const clave = (url) => new Request(url.origin + url.pathname + url.search);

async function redPrimero(req, url) {
  const c = await caches.open(CACHE_API);
  try {
    const r = await fetch(req);
    if (r.ok) {
      const k = clave(url);
      const esDetalle = /^\/cards\/[^/]+$/.test(url.pathname);
      if (esDetalle) await c.delete(k); // al volver a guardarse pasa al final de la lista
      await c.put(k, r.clone());
      if (esDetalle) await recortar(c, MAX_DETALLES, (u) => /^\/cards\/[^/]+$/.test(new URL(u).pathname));
    }
    return r;
  } catch (err) {
    const guardada = await c.match(clave(url), { ignoreVary: true });
    if (guardada) return guardada;
    throw err;
  }
}

// Borra las entradas más antiguas que cumplan `filtro` hasta dejar `max`.
async function recortar(cache, max, filtro) {
  const claves = (await cache.keys()).filter((k) => filtro(k.url));
  for (const k of claves.slice(0, Math.max(0, claves.length - max))) await cache.delete(k);
}

// Los archivos de /f/ no cambian: las imágenes de hasta 2 MB van primero a la caché; PDF y HTML, solo por red.
async function archivo(req, url) {
  const c = await caches.open(CACHE_ARCHIVOS);
  const k = clave(url);
  const guardada = await c.match(k, { ignoreVary: true });
  if (guardada) return guardada;
  let r;
  try {
    // Con CORS se puede leer el tipo y el tamaño; <img> sin crossorigin pediría una respuesta opaca.
    r = await fetch(url.href, { mode: "cors", credentials: "omit" });
  } catch {
    return fetch(req);
  }
  if (!r.ok || !(r.headers.get("Content-Type") ?? "").startsWith("image/")) return r;
  const blob = await r.clone().blob();
  if (blob.size <= MAX_IMAGEN && url.search === "") {
    await c.put(k, r.clone());
    await recortar(c, MAX_ARCHIVOS, () => true);
  }
  return r;
}
