// Service worker de CHASEP Reportes. scripts/publicar-app.sh reemplaza __VERSION__ por el SHA del commit.
const VERSION = "__VERSION__";
// Sin versión es la vista previa local (el script de publicación no corre): ahí el shell va primero a la red, para ver
// cada cambio sin limpiar la caché a mano. El sed del script cambia la primera aparición del marcador en
// cada línea, así que esta comparación no puede escribirlo literal (en Pages también daría verdadero).
const SIN_VERSION = VERSION.startsWith("__");
const SHELL = `shell-${VERSION}`;
const CACHE_API = "api-v1";
const CACHE_ARCHIVOS = "archivos-v1";

const ORIGENES_API = ["https://chasep-reportes.chasep13588.workers.dev", "http://localhost:8787"];
const MAX_DETALLES = 50;
const MAX_ARCHIVOS = 300;
const MAX_IMAGEN = 2 * 1024 * 1024;
// La red primero se rinde antes que la página (api.js: 10 s): así la página alcanza a recibir la copia. El
// límite cubre la respuesta completa (cabeceras y cuerpo): el SW lee el cuerpo dentro de ese tiempo.
const LIMITE_RED_MS = 8000;

const ARCHIVOS_SHELL = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "css/app.css",
  "js/ajustes.js",
  "js/alta.js",
  "js/app.js",
  "js/api.js",
  "js/bandeja.js",
  "js/bloqueo.js",
  "js/bonos-llave.js",
  "js/bonos-pin-logica.js",
  "js/bonos-pin.js",
  "js/config.js",
  "js/detalle.js",
  "js/dispositivos.js",
  "js/estado.js",
  "js/historial.js",
  "js/inicio.js",
  "js/inicio-logica.js",
  "js/lista.js",
  "js/logica.js",
  "js/reenviar.js",
  "js/reporte.js",
  "js/resumen.js",
  "js/resumen-logica.js",
  "js/pendientes.js",
  "js/pendientes-logica.js",
  "js/pregunta.js",
  "js/pregunta-logica.js",
  "js/organigrama.js",
  "js/comparativo.js",
  "js/correo.js",
  "js/correo-logica.js",
  "js/rutas.js",
  "js/sesion.js",
  "js/tema.js",
  "js/tema-temprano.js",
  "js/ui.js",
  "js/ventas-logica.js",
  "js/encabezado.js",
  "js/encabezado-logica.js",
  "js/secciones-logica.js",
  "js/financiero.js",
  "js/financiero-logica.js",
  "js/lideres.js",
  "js/minutas.js",
  "js/minutas-logica.js",
  "js/recordatorios.js",
  "js/recordatorios-logica.js",
  "js/mis-avisos.js",
  "js/mis-avisos-logica.js",
  "js/seguimientos.js",
  "js/seguimientos-logica.js",
  "js/lideres-logica.js",
  "js/oficina.js",
  "js/oficina-logica.js",
  "js/plaud.js", "js/plaud-logica.js", "js/deslizar.js",
  "js/vigia-logica.js",
  "js/widgets-logica.js",
  "js/budget-hoja.js",
  "js/budget-hoja-logica.js",
  "js/budget-tablero.js", "js/budget-tablero-logica.js",
  "js/portal-estado.js", "js/portal-logica.js",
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
  "icons/emblema.png",
  "icons/emblema-chasep.svg",
  "icons/emblema-chasep-oscuro.svg",
  "icons/mosaico-arriba.svg",
  "icons/mosaico-abajo.svg",
  "icons/mosaico-derecha.svg",
  "icons/icon-180.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
];

// Todo lo que entra al shell se pide sin la caché HTTP: las rutas no llevan hash y el navegador podría
// reusar una copia vieja, con lo que el shell nuevo guardaría archivos viejos (o una mezcla).
self.addEventListener("install", (e) => {
  const pedidos = ARCHIVOS_SHELL.map((u) => new Request(u, { cache: "reload" }));
  e.waitUntil(precargar(pedidos).then(() => self.skipWaiting()));
});

// Como addAll (todo o nada, y un estado que no sea 2xx falla), pero cada respuesta redirigida se guarda como una
// copia limpia. Cloudflare Pages manda `/index.html` a `/` con un 308: guardada tal cual (`redirected: true`), el
// navegador rechaza esa copia como respuesta a una navegación y la app no abriría sin conexión.
async function precargar(pedidos) {
  const cache = await caches.open(SHELL);
  const respuestas = await Promise.all(
    pedidos.map(async (p) => {
      const r = await fetch(p);
      if (!r.ok) throw new TypeError(`no se pudo precargar ${p.url} (${r.status})`);
      return r.redirected ? copiaLimpia(r) : r;
    }),
  );
  await Promise.all(pedidos.map((p, i) => cache.put(p, respuestas[i])));
}

/** Una `Response` nueva con el mismo cuerpo, estado y cabeceras, pero sin la marca de redirigida. */
async function copiaLimpia(r) {
  return new Response(await r.arrayBuffer(), { status: r.status, statusText: r.statusText, headers: r.headers });
}

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const nombre of await caches.keys()) {
        if (nombre.startsWith("shell-") && nombre !== SHELL) await caches.delete(nombre);
      }
      // Lo que una versión anterior guardó y ya no se guarda (búsquedas, Historial, páginas siguientes).
      try {
        const api = await caches.open(CACHE_API);
        for (const k of await api.keys()) if (!seGuarda(new URL(k.url))) await api.delete(k);
      } catch { /* sin caché: nada que limpiar */ }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);

  if (ORIGENES_API.includes(url.origin)) {
    // La tarjeta que devuelve un PATCH (pie, marca, visto) pasa a ser la copia sin conexión.
    if (req.method === "PATCH" && DETALLE.test(url.pathname)) e.respondWith(patchTarjeta(e, req, url));
    else if (req.method !== "GET") return;
    else if (/^\/(cards(\/[^/]+)?|config|estado)$/.test(url.pathname)) e.respondWith(redPrimero(e, req, url));
    else if (url.pathname.startsWith("/f/")) e.respondWith(archivo(e, req, url));
    return;
  }

  if (req.method === "GET" && url.origin === self.location.origin) e.respondWith(SIN_VERSION ? shellLocal(e, req) : shell(req));
});

/**
 * Escribe en la caché fuera del camino de la respuesta: si falla (la cuota llena del iPhone),
 * la respuesta de red ya se entregó. Lo que lea `trabajo` debe ser un clon tomado antes.
 */
function enSegundoPlano(e, trabajo) {
  const tarea = trabajo().catch(() => {});
  try {
    e.waitUntil(tarea);
  } catch {
    /* un navegador que solo acepta waitUntil durante el despacho: la escritura sigue igual */
  }
}

/** Lo guardado en una caché, o `undefined` (también si la caché no se puede abrir). */
async function guardada(nombre, req, opciones) {
  try {
    return await (await caches.open(nombre)).match(req, opciones);
  } catch {
    return undefined;
  }
}

// Pages: el shell sale primero de la caché de su versión.
async function shell(req) {
  const hallado = await guardada(SHELL, req, { ignoreSearch: true });
  if (hallado) return hallado;
  try {
    return await fetch(req);
  } catch (err) {
    return respaldoShell(req, err);
  }
}

// Vista previa local: primero la red, sin la caché HTTP (lo que llega también se guarda en el shell), y sin red, la copia.
// Una navegación se vuelve a armar desde su URL (un Request de navegación no acepta opciones en todos los navegadores),
// con `redirect: "manual"` como la navegación misma.
async function shellLocal(e, req) {
  const pedido = req.mode === "navigate"
    ? new Request(req.url, { cache: "no-cache", redirect: "manual" })
    : new Request(req, { cache: "no-cache" });
  let r;
  try {
    r = await fetch(pedido);
  } catch (err) {
    return (await guardada(SHELL, req, { ignoreSearch: true })) ?? respaldoShell(req, err);
  }
  if (r.ok) {
    const copia = r.clone();
    enSegundoPlano(e, async () => (await caches.open(SHELL)).put(req, copia));
  }
  return r;
}

async function respaldoShell(req, err) {
  if (req.mode === "navigate") {
    const inicio = await guardada(SHELL, "index.html");
    if (inicio) return inicio;
  }
  throw err;
}

// Clave de caché sin cabeceras: la sesión cambia pero la URL identifica el recurso.
const clave = (url) => new Request(url.origin + url.pathname + url.search);
const DETALLE = /^\/cards\/[^/]+$/;

// Orden de las copias de la API: cada petición toma un número al salir y su respuesta solo se guarda si no hay
// ya una copia de una petición que salió después. Así un GET lento que salió antes que un PATCH no lo pisa, y la
// copia nunca es más vieja que lo que vio la app. Las escrituras de una misma clave terminan en ese orden.
let salidas = 0;
const guardadas = new Map(); // url de la clave → número de la petición cuya respuesta se guardó
const escrituras = new Map(); // url de la clave → la última escritura en curso

function guardarApi(e, k, r, n) {
  if (n < (guardadas.get(k.url) ?? 0)) return;
  guardadas.set(k.url, n);
  const copia = r.clone();
  const esDetalle = DETALLE.test(new URL(k.url).pathname);
  const escritura = (escrituras.get(k.url) ?? Promise.resolve())
    .then(async () => {
      const c = await caches.open(CACHE_API);
      if (esDetalle) await c.delete(k); // al volver a guardarse pasa al final de la lista
      await c.put(k, copia);
      if (esDetalle) await recortar(c, MAX_DETALLES, (u) => DETALLE.test(new URL(u).pathname));
    })
    .catch(() => {})
    .finally(() => { if (escrituras.get(k.url) === escritura) escrituras.delete(k.url); });
  escrituras.set(k.url, escritura);
  enSegundoPlano(e, () => escritura);
}

/**
 * ¿Se guarda copia de esta respuesta? La primera página de la bandeja por filtro, los detalles, la config y el estado.
 * El Historial, las búsquedas (`q`) y las páginas siguientes (`cursor`) no: cada una sería otra entrada y
 * api-v1 crecería sin tope.
 */
function seGuarda(url) {
  if (url.pathname === "/portal/estado") return false; // lo que contestó la Mac: una copia vieja diría algo falso
  if (url.pathname === "/pregunta/uso") return false; // el gasto de hoy: una copia vieja diría otra cifra
  // Mis bonos (21-dic-2026): lo que pide la contraseña nunca se guarda en el equipo, ni la copia de antes de pedirla.
  if (url.pathname.startsWith("/bonos/") || url.pathname.startsWith("/cards/bonos-")) return false;
  if (url.pathname === "/correo/filtro") return false; // se lee para cambiarlo: una copia vieja borraría lo de después
  if (url.pathname !== "/cards") return true;
  const p = url.searchParams;
  return p.get("vista") !== "historial" && !p.has("q") && !p.has("cursor");
}

const limite = (ms) => (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
  ? AbortSignal.timeout(ms) : undefined);

// Estados que no aceptan cuerpo, ni vacío: `new Response("", { status: 204 })` lanza.
const SIN_CUERPO = [101, 103, 204, 205, 304];

async function redPrimero(e, req, url) {
  const k = clave(url);
  const n = ++salidas;
  const guardable = seGuarda(url) && !req.headers.has("X-Bonos-Llave");
  let r;
  try {
    const red = await fetch(req, { signal: limite(LIMITE_RED_MS) });
    if (red.type === "opaque" || red.type === "opaqueredirect") return red; // sin cuerpo que leer
    // La misma señal corta el cuerpo: se lee aquí, dentro del límite, y no cuando la página lo pida (ya sin copia).
    const cuerpo = SIN_CUERPO.includes(red.status) ? null : await red.arrayBuffer();
    r = new Response(cuerpo, { status: red.status, statusText: red.statusText, headers: red.headers });
  } catch (err) {
    const copia = guardable ? await guardada(CACHE_API, k, { ignoreVary: true }) : undefined;
    if (copia) return copia;
    throw err;
  }
  if (r.ok && guardable) guardarApi(e, k, r, n);
  return r;
}

// Un PATCH nunca se contesta con la copia: sin red, falla. Su respuesta buena es la tarjeta más nueva.
async function patchTarjeta(e, req, url) {
  const n = ++salidas;
  const r = await fetch(req);
  if (r.ok && seGuarda(url) && !req.headers.has("X-Bonos-Llave")) guardarApi(e, clave(url), r, n);
  return r;
}

// Borra las entradas más antiguas que cumplan `filtro` hasta dejar `max`.
async function recortar(cache, max, filtro) {
  const claves = (await cache.keys()).filter((k) => filtro(k.url));
  for (const k of claves.slice(0, Math.max(0, claves.length - max))) await cache.delete(k);
}

/** Bytes que declara la respuesta (`Content-Length`), o null si no lo trae. */
function largoDeclarado(r) {
  const largo = r.headers.get("Content-Length");
  return largo !== null && /^\d+$/.test(largo) ? Number(largo) : null;
}

// Los archivos de /f/ no cambian: las imágenes de hasta 2 MB van primero a la caché; lo demás (PDF, HTML), solo por red.
async function archivo(e, req, url) {
  const k = clave(url);
  const copia = await guardada(CACHE_ARCHIVOS, k, { ignoreVary: true });
  if (copia) return copia;
  // Un <img> sin crossorigin pide sin CORS y su respuesta sería opaca (sin tipo ni tamaño): solo esa se pide con CORS.
  // Lo demás (la precarga, PDF, HTML) va tal cual: una sola petición, con su Range y sus cabeceras.
  const imagen = req.mode === "no-cors" && req.destination === "image";
  const r = await fetch(imagen ? new Request(url.href, { mode: "cors", credentials: "omit" }) : req);
  if (r.status !== 200 || r.type === "opaque" || url.search !== "") return r;
  if (!(r.headers.get("Content-Type") ?? "").startsWith("image/")) return r;
  const largo = largoDeclarado(r);
  if (largo !== null && largo > MAX_IMAGEN) return r;
  const guardar = r.clone();
  enSegundoPlano(e, async () => {
    // Sin Content-Length, se mide el cuerpo.
    if (largo === null && (await guardar.clone().blob()).size > MAX_IMAGEN) return;
    const c = await caches.open(CACHE_ARCHIVOS);
    await c.put(k, guardar);
    await recortar(c, MAX_ARCHIVOS, () => true);
  });
  return r;
}

// ---------- Avisos (Fase 2) ----------
// En iOS cada push tiene que mostrar un aviso: si el payload no se entiende, igual sale uno genérico.

self.addEventListener("push", (e) => {
  let d = null;
  try {
    d = e.data ? e.data.json() : null;
  } catch {
    d = null;
  }
  const titulo = d?.titulo || "CHASEP Reportes";
  const tareas = [
    self.registration.showNotification(titulo, {
      body: d?.cuerpo || "",
      tag: d?.tag || "chasep",
      renotify: true, // si reemplaza a uno con el mismo tag (la tarjeta cambió), vuelve a sonar
      data: { url: d?.url || "#/" },
      icon: "icons/icon-192.png",
      badge: "icons/icon-192.png",
    }),
  ];
  const nav = self.navigator;
  if (typeof d?.badge === "number" && nav) {
    if (d.badge > 0 && nav.setAppBadge) tareas.push(nav.setAppBadge(d.badge).catch(() => {}));
    if (d.badge === 0 && nav.clearAppBadge) tareas.push(nav.clearAppBadge().catch(() => {}));
  }
  e.waitUntil(Promise.all(tareas));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "#/";
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (ventanas.length > 0) {
      // La app abierta cambia de ruta sola (app.js escucha este mensaje).
      await ventanas[0].focus();
      ventanas[0].postMessage({ tipo: "abrir", url });
      return;
    }
    await self.clients.openWindow(new URL(url, self.registration.scope).href);
  })());
});
