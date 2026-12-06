// Lo que el service worker viejo encuentra al buscar actualización en /chasep-app/sw.js: se borra a sí mismo,
// borra las cachés de la app (y solo esas, el origen es compartido) y lleva las ventanas a la página de mudanza.
const CACHES_APP = /^(shell-[0-9a-f]{7,40}|api-v1|archivos-v1)$/;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const nombre of await caches.keys()) {
        if (CACHES_APP.test(nombre)) await caches.delete(nombre);
      }
      await self.registration.unregister();
      // Las ventanas que controlaba van a la raíz de la app vieja, que ahora es la página de mudanza (una ruta
      // interna daría 404 en GitHub Pages).
      const inicio = self.registration.scope;
      for (const ventana of await self.clients.matchAll({ type: "window" })) {
        try { await ventana.navigate(inicio); } catch { /* ventana cerrada */ }
      }
    })(),
  );
});
