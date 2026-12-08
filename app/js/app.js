import { obtener, cerrar, alOcultarse, resolverDesbloqueo, latido } from "./sesion.js";
import { h, icono, aviso } from "./ui.js";
import { iniciar, ir } from "./rutas.js";
import { enLocal } from "./config.js";
import { pedir } from "./api.js";
import { vistaBloqueo } from "./bloqueo.js";
import { vistaAlta } from "./alta.js";
import { vistaBandeja } from "./bandeja.js";
import { vistaDetalle } from "./detalle.js";
import { vistaHistorial } from "./historial.js";
import { vistaEstado } from "./estado.js";
import { vistaAjustes } from "./ajustes.js";
import { reintentarMarcas, vigilarMarcasPendientes } from "./reenviar.js";

const PESTANAS = [
  { ruta: "bandeja", etiqueta: "Bandeja", trazos: ["M3 13l3-8h12l3 8", "M3 13v6h18v-6h-5l-2 3h-4l-2-3z"] },
  { ruta: "historial", etiqueta: "Historial", trazos: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2"] },
  { ruta: "estado", etiqueta: "Estado", trazos: ["M3 12h4l3-8 4 16 3-8h4"] },
  { ruta: "ajustes", etiqueta: "Ajustes", trazos: ["M4 7h9M17 7h3M4 17h3M11 17h9", "M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"] },
];

const TITULOS = {
  bandeja: "Bandeja",
  tarjeta: "Tarjeta",
  historial: "Historial",
  estado: "Estado",
  ajustes: "Ajustes",
  bloqueo: "Desbloquear",
  alta: "Alta de este equipo",
};

const principal = document.querySelector("#principal");
const barra = document.querySelector("#barra");

// Entró sin red con la passkey local: solo ve la copia guardada, sin sesión del Worker.
let soloLectura = false;
export const estaEnSoloLectura = () => soloLectura;

const banda = h("div", { class: "banda-sin-conexion", role: "status", hidden: true }, "Sin conexión · solo lectura");
document.body.append(banda);

function fijarSoloLectura(valor) {
  soloLectura = valor;
  banda.hidden = !valor;
}

function dibujarBarra(ruta) {
  barra.replaceChildren(...PESTANAS.map((p) =>
    h("a", { href: `#/${p.ruta}`, "aria-current": p.ruta === (ruta.nombre === "tarjeta" ? "bandeja" : ruta.nombre) ? "page" : null },
      icono(p.trazos), p.etiqueta)));
}

function entrar() {
  fijarSoloLectura(false);
  reintentarMarcas(); // al desbloquear ya hay sesión: las marcas que quedaron pendientes se guardan
  ir("#/bandeja");
}

function entrarSoloLectura() {
  fijarSoloLectura(true);
  aviso("Sin conexión · solo lectura");
  ir("#/bandeja");
}

function crearVista(ruta) {
  if (ruta.nombre === "bloqueo") return vistaBloqueo({ alEntrar: entrar, alSoloLectura: entrarSoloLectura });
  if (ruta.nombre === "alta") return vistaAlta({ alEntrar: entrar });
  if (ruta.nombre === "historial") return vistaHistorial();
  if (ruta.nombre === "estado") return vistaEstado({ soloLectura });
  return vistaAjustes({ soloLectura });
}

// Bandeja y tarjeta comparten dos paneles, y la bandeja se conserva al abrir una tarjeta.
// En ≥1024 px se ven lado a lado (app.css); en el iPhone, uno a la vez.
const MAC = "(min-width: 1024px)";
let paneles = null; // { raiz, detalle }
let scrollBandeja = 0;

/** Lo que va en el panel derecho, `#detalle`: el detalle de la tarjeta o, en la bandeja, el marcador. */
function crearDetalle(ruta) {
  if (ruta.nombre === "tarjeta") return vistaDetalle({ id: ruta.id, soloLectura });
  return h("div", { class: "panel panel-vacio" }, h("p", { class: "texto-suave" }, "Elige una tarjeta para verla aquí"));
}

function mostrarPaneles(ruta) {
  const nuevos = !paneles?.raiz.isConnected;
  if (nuevos) {
    const detalle = h("div", { class: "panel-detalle", id: "detalle" });
    const raiz = h("div", { class: "dos-paneles" }, h("div", { class: "panel-lista" }, vistaBandeja({ soloLectura })), detalle);
    paneles = { raiz, detalle };
    principal.replaceChildren(raiz);
  }
  const antes = paneles.raiz.dataset.ruta;
  if (antes === "bandeja" && ruta.nombre === "tarjeta") scrollBandeja = window.scrollY;
  paneles.raiz.dataset.ruta = ruta.nombre;
  paneles.detalle.replaceChildren(crearDetalle(ruta));
  paneles.detalle.scrollTop = 0; // en la Mac el panel derecho tiene su propio scroll
  // En la Mac la bandeja no se mueve; en el iPhone, al regresar, vuelve a donde se dejó.
  if (nuevos) window.scrollTo(0, 0);
  else if (!matchMedia(MAC).matches) {
    if (ruta.nombre === "tarjeta") window.scrollTo(0, 0);
    else if (antes === "tarjeta") window.scrollTo(0, scrollBandeja);
  }
}

function mostrar(ruta) {
  const publica = ruta.nombre === "bloqueo" || ruta.nombre === "alta";
  // Equipo recordado: con sesión guardada no hay pantalla de bloqueo. Quien la cierra (Salir, un 401) borra antes la sesión.
  if (ruta.nombre === "bloqueo" && obtener()) return ir("#/bandeja");
  if (ruta.nombre === "bloqueo") {
    // Mostrar el bloqueo cierra la sesión local; entrar siempre crea una nueva.
    cerrar();
    fijarSoloLectura(false);
  }
  if (!publica && !obtener() && !soloLectura) return ir("#/bloqueo");
  document.title = `${TITULOS[ruta.nombre]} · CHASEP Reportes`;
  if (ruta.nombre === "bandeja" || ruta.nombre === "tarjeta") mostrarPaneles(ruta);
  else {
    principal.replaceChildren(crearVista(ruta));
    window.scrollTo(0, 0);
  }
  barra.hidden = publica;
  if (!publica) dibujarBarra(ruta);
}

function bloquear() {
  if (enLocal && obtener()) return;
  cerrar();
  fijarSoloLectura(false);
  ir("#/bloqueo");
}

globalThis.addEventListener("chasep:bloquear", bloquear);

// La hora en que se ocultó la app vive en localStorage: sobrevive si iOS la cierra en segundo plano.
// Al volver, o al abrirla en frío: con sesión guardada entra directo; la entrada sin red dura 15 min (BLOQUEO_MS).
const esPublica = () => ["bloqueo", "alta"].includes(location.hash.replace(/^#\//, ""));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return alOcultarse();
  if (enLocal && obtener()) return; // vista previa en localhost: sin bloqueo
  const estado = resolverDesbloqueo(Date.now(), { latir: !esPublica() });
  if (estado === "solo-lectura") fijarSoloLectura(true);
  if (estado === null && !esPublica()) bloquear();
});
globalThis.addEventListener("pagehide", () => alOcultarse());
// Latido: mientras esta ventana sigue visible y desbloqueada, las demás ventanas lo ven y no cierran la sesión.
setInterval(() => { if (!document.hidden) latido(); }, 30000);

// Apertura en frío: sin sesión guardada (y sin solo lectura vigente) se borra lo guardado y `mostrar` lleva al bloqueo.
if (!enLocal) {
  if (resolverDesbloqueo(Date.now(), { latir: !esPublica() }) === "solo-lectura") fijarSoloLectura(true);
}

iniciar(mostrar);

// Marcas ✓ que no se guardaron al compartir: se reintentan al volver la red, al volver a la app y ahora.
vigilarMarcasPendientes();
reintentarMarcas();

// Una sesión que quedó guardada puede haber vencido: si el Worker responde 401, `pedir` bloquea la app.
if (obtener() && !enLocal) pedir("/salud-sesion").catch(() => {});

if ("serviceWorker" in navigator) {
  const habiaControlador = Boolean(navigator.serviceWorker.controller);
  let recargado = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // La primera instalación también reclama la página: solo se recarga al actualizar una versión.
    if (!habiaControlador || recargado) return;
    recargado = true;
    location.reload();
  });
  // Al tocar un aviso con la app abierta, el service worker pide abrir la tarjeta (sw.js, notificationclick).
  navigator.serviceWorker.addEventListener("message", (e) => {
    const url = e.data?.tipo === "abrir" ? e.data.url : null;
    if (typeof url === "string" && url.startsWith("#/")) location.hash = url;
  });
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
