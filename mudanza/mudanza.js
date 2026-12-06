// Limpia lo que la app vieja dejó en este origen y manda a la nueva. El origen lo comparten otras páginas
// (reportes-chasep): solo se borra lo de la app (sus claves, su service worker y sus cachés).
const DESTINO = "https://chasep-app.pages.dev/";
const CACHES_APP = /^(shell-[0-9a-f]{7,40}|api-v1|archivos-v1)$/;

function limpiarAlmacenes() {
  try { sessionStorage.removeItem("chasep.sesion"); } catch { /* sin almacenamiento */ }
  for (const clave of ["chasep.marcas-pendientes", "chasep.vista"]) {
    try { localStorage.removeItem(clave); } catch { /* sin almacenamiento */ }
  }
}

async function quitarServiceWorkers() {
  const alcance = `${location.origin}/chasep-app/`;
  for (const r of await navigator.serviceWorker.getRegistrations()) {
    if (r.scope.startsWith(alcance)) await r.unregister();
  }
}

async function borrarCaches() {
  for (const nombre of await caches.keys()) {
    if (CACHES_APP.test(nombre)) await caches.delete(nombre);
  }
}

async function mudar() {
  limpiarAlmacenes();
  // Cada paso por separado: si uno falla, los demás y la redirección siguen.
  try { await quitarServiceWorkers(); } catch { /* sin service workers */ }
  try { await borrarCaches(); } catch { /* sin caché */ }
  location.replace(DESTINO);
}

mudar();
