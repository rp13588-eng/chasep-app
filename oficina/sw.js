// Service worker de CHASEP Oficina. scripts/publicar-oficina.sh reemplaza __VERSION__ por el SHA del commit.
// Guarda la app (para abrir sin conexión) pero nunca lo que viene del Worker: sin red, la captura no se guarda y la app
// dice "Sin conexión, intenta de nuevo".
const VERSION = "__VERSION__";
const SIN_VERSION = VERSION.startsWith("__");
const SHELL = `oficina-${VERSION}`;
const ARCHIVOS = [
  "./", "index.html", "manifest.webmanifest", "css/oficina.css", "fonts/outfit.woff2", "fonts/plus-jakarta-sans.woff2",
  "icons/emblema.png", "icons/icon-192.png",
  "js/app.js", "js/api.js", "js/avisos.js", "js/catalogo.js", "js/config.js", "js/distribuidores.js", "js/entrar.js",
  "js/gastos.js", "js/logica.js", "js/quincena.js", "js/ui.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return; // el Worker va directo a la red
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    if (SIN_VERSION) {
      // Vista previa local: red primero, para ver cada cambio.
      try { return await fetch(e.request); } catch { return (await cache.match(e.request, { ignoreSearch: true })) ?? Response.error(); }
    }
    return (await cache.match(e.request, { ignoreSearch: true })) ?? fetch(e.request);
  })());
});

self.addEventListener("push", (e) => {
  let d = null;
  try { d = e.data ? e.data.json() : null; } catch { d = null; }
  e.waitUntil(self.registration.showNotification(d?.titulo || "CHASEP Oficina", {
    body: d?.cuerpo || "", tag: d?.tag || "oficina", renotify: true, data: { url: d?.url || "#/" }, icon: "icons/icon-192.png", badge: "icons/icon-192.png",
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = e.notification.data?.url || "#/";
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (ventanas.length) { await ventanas[0].focus(); ventanas[0].postMessage({ tipo: "abrir", url }); return; }
    await self.clients.openWindow(new URL(url, self.registration.scope).href);
  })());
});
