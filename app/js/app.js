import { aplicarTema } from "./tema.js";
import { obtener, cerrar, alOcultarse, resolverDesbloqueo, latido } from "./sesion.js";
import { h, icono, aviso } from "./ui.js";
import { iniciar, ir, fijarLista } from "./rutas.js";
import { enLocal } from "./config.js";
import { pedir } from "./api.js";
import { vistaBloqueo } from "./bloqueo.js";
import { vistaAlta } from "./alta.js";
import { vistaBandeja } from "./bandeja.js";
import { vistaInicio } from "./inicio.js";
import { vistaResumen } from "./resumen.js";
import { vistaPendientes } from "./pendientes.js";
import { vistaDetalle } from "./detalle.js";
import { vistaReporte } from "./reporte.js";
import { rutaReporte } from "./lista.js";
import { vistaHistorial } from "./historial.js";
import { vistaCorreo } from "./correo.js";
import { vistaEstado } from "./estado.js";
import { vistaAjustes } from "./ajustes.js";
import { vistaFinanciero } from "./financiero.js";
import { vistaLideres } from "./lideres.js";
import { vistaPlaud, vistaBonos } from "./minutas.js";
import { vistaRecordatorios } from "./recordatorios.js";
import { vistaOficina } from "./oficina.js";
import { vistaMisAvisos } from "./mis-avisos.js";
import { pestanaDeRuta } from "./inicio-logica.js";
import { reintentarMarcas, vigilarMarcasPendientes } from "./reenviar.js";
import { vigilarPortal } from "./portal-estado.js";

// Lo primero: el tema (claro, oscuro o el del sistema) antes de pintar cualquier vista. Ver tema.js.
aplicarTema();

// Historial ya no lleva pestaña (13-dic-2026): se llega con "Buscar" de la bandeja y desde el pie del inicio.
const PESTANAS = [
  { ruta: "inicio", etiqueta: "Inicio", trazos: ["M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"] },
  { ruta: "bandeja", etiqueta: "Bandeja", trazos: ["M3 13l3-8h12l3 8", "M3 13v6h18v-6h-5l-2 3h-4l-2-3z"] },
  { ruta: "correo", etiqueta: "Correo", trazos: ["M3 6h18v12H3z", "M3 7l9 6 9-6"] },
  { ruta: "pendientes", etiqueta: "Pendientes", trazos: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M8 12l3 3 5-6"] },
  { ruta: "ajustes", etiqueta: "Ajustes", trazos: ["M4 7h9M17 7h3M4 17h3M11 17h9", "M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"] },
];

const TITULOS = {
  inicio: "Inicio",
  resumen: "Resumen",
  pendientes: "Pendientes",
  recordatorios: "Recordatorios",
  bandeja: "Bandeja",
  tarjeta: "Tarjeta",
  reporte: "Reporte",
  correo: "Correo",
  historial: "Historial",
  estado: "Estado",
  ajustes: "Ajustes",
  financiero: "Parámetros financieros",
  lideres: "Líderes",
  plaud: "Plaud",
  bonos: "Mis bonos",
  "mis-avisos": "Mis avisos",
  oficina: "CHASEP Oficina",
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

// El resumen se abre desde el inicio (marca Inicio) y el estado de los reportes, desde Ajustes (marca Ajustes): ver `pestanaDeRuta`.

function dibujarBarra(ruta) {
  barra.replaceChildren(...PESTANAS.map((p) =>
    h("a", { href: `#/${p.ruta}`, "aria-current": p.ruta === pestanaDeRuta(ruta.nombre) ? "page" : null },
      icono(p.trazos), p.etiqueta)));
}

function entrar() {
  fijarSoloLectura(false);
  reintentarMarcas(); // al desbloquear ya hay sesión: las marcas que quedaron pendientes se guardan
  ir("#/inicio");
}

function entrarSoloLectura() {
  fijarSoloLectura(true);
  aviso("Sin conexión · solo lectura");
  ir("#/inicio");
}

function crearVista(ruta) {
  if (ruta.nombre === "bloqueo") return vistaBloqueo({ alEntrar: entrar, alSoloLectura: entrarSoloLectura });
  if (ruta.nombre === "alta") return vistaAlta({ alEntrar: entrar });
  if (ruta.nombre === "correo") return vistaCorreo({ soloLectura, id: ruta.id });
  if (ruta.nombre === "inicio") return vistaInicio();
  if (ruta.nombre === "resumen") return vistaResumen();
  if (ruta.nombre === "pendientes") return vistaPendientes({ soloLectura });
  if (ruta.nombre === "recordatorios") return vistaRecordatorios({ soloLectura });
  if (ruta.nombre === "historial") return vistaHistorial();
  if (ruta.nombre === "estado") return vistaEstado({ soloLectura });
  if (ruta.nombre === "financiero") return vistaFinanciero();
  if (ruta.nombre === "lideres") return vistaLideres({ soloLectura });
  if (ruta.nombre === "plaud") return vistaPlaud();
  if (ruta.nombre === "bonos") return vistaBonos();
  if (ruta.nombre === "mis-avisos") return vistaMisAvisos({ soloLectura });
  if (ruta.nombre === "oficina") return vistaOficina({ soloLectura, sucursal: ruta.id });
  return vistaAjustes({ soloLectura });
}

// Bandeja, reporte y tarjeta comparten dos paneles. En el izquierdo vive la bandeja (se conserva, oculta, mientras se
// ve un reporte) o un reporte; la tarjeta deja ahí la lista de donde se abrió. En ≥1024 px se ven lado a lado
// (app.css); en el iPhone, uno a la vez.
const MAC = "(min-width: 1024px)";
const ENLISTA = new Set(["bandeja", "tarjeta", "reporte"]);
let correoVivo = null; // la vista del Correo que se ve, para abrir y cerrar correos sin rehacerla
let paneles = null; // { raiz, lista, detalle, bandeja, reporte: { grupo, nodo } | null }
const scrolls = new Map(); // dónde se dejó cada lista en el iPhone ("bandeja" o "reporte:<grupo>")

/** Lo que va en el panel derecho, `#detalle`: el detalle de la tarjeta o, en la bandeja, el marcador. */
function crearDetalle(ruta) {
  if (ruta.nombre === "tarjeta") return vistaDetalle({ id: ruta.id, soloLectura });
  return h("div", { class: "panel panel-vacio" }, h("p", { class: "texto-suave" }, "Elige una tarjeta para verla aquí"));
}

const claveLista = () => (paneles.reporte ? `reporte:${paneles.reporte.grupo}` : "bandeja");

/** Pone en el panel izquierdo la bandeja (grupo null) o el reporte de `grupo`. */
function ponerLista(grupo) {
  if (grupo === (paneles.reporte?.grupo ?? null)) return;
  paneles.reporte?.nodo.remove(); // al salir de la página, el reporte apaga sus recargas solo
  paneles.reporte = grupo === null ? null : { grupo, nodo: vistaReporte({ grupo, soloLectura }) };
  if (paneles.reporte) paneles.lista.append(paneles.reporte.nodo);
  paneles.bandeja.hidden = paneles.reporte !== null;
  paneles.lista.scrollTop = 0;
}

function mostrarPaneles(ruta) {
  const nuevos = !paneles?.raiz.isConnected;
  if (nuevos) {
    const detalle = h("div", { class: "panel-detalle", id: "detalle" });
    const bandeja = vistaBandeja({ soloLectura });
    const lista = h("div", { class: "panel-lista" }, bandeja);
    const raiz = h("div", { class: "dos-paneles" }, lista, detalle);
    paneles = { raiz, lista, detalle, bandeja, reporte: null };
    principal.replaceChildren(raiz);
  }
  const antes = paneles.raiz.dataset.ruta;
  if (antes && antes !== "tarjeta") scrolls.set(claveLista(), window.scrollY);
  if (ruta.nombre === "bandeja") {
    ponerLista(null);
    fijarLista("#/bandeja", "Bandeja");
  } else if (ruta.nombre === "reporte") {
    ponerLista(ruta.id);
    fijarLista(rutaReporte(ruta.id), ruta.id);
  }
  paneles.raiz.dataset.ruta = ruta.nombre;
  paneles.detalle.replaceChildren(crearDetalle(ruta));
  paneles.detalle.scrollTop = 0; // en la Mac el panel derecho tiene su propio scroll
  // En la Mac la lista no se mueve; en el iPhone, al regresar a una lista, vuelve a donde se dejó.
  if (nuevos) window.scrollTo(0, 0);
  else if (!matchMedia(MAC).matches) {
    if (ruta.nombre === "tarjeta" || (ruta.nombre === "reporte" && antes === "bandeja")) window.scrollTo(0, 0);
    else if (antes !== ruta.nombre) window.scrollTo(0, scrolls.get(claveLista()) ?? 0);
  }
}

function mostrar(ruta) {
  const publica = ruta.nombre === "bloqueo" || ruta.nombre === "alta";
  // Equipo recordado: con sesión guardada no hay pantalla de bloqueo. Quien la cierra (Salir, un 401) borra antes la sesión.
  if (ruta.nombre === "bloqueo" && obtener()) return ir("#/inicio");
  if (ruta.nombre === "bloqueo") {
    // Mostrar el bloqueo cierra la sesión local; entrar siempre crea una nueva.
    cerrar();
    fijarSoloLectura(false);
  }
  if (!publica && !obtener() && !soloLectura) return ir("#/bloqueo");
  document.title = `${ruta.nombre === "reporte" ? ruta.id : TITULOS[ruta.nombre]} · CHASEP Reportes`;
  if (ENLISTA.has(ruta.nombre)) mostrarPaneles(ruta);
  else if (ruta.nombre === "correo" && correoVivo?.isConnected) {
    // Entre la lista del correo y un correo abierto la vista se conserva (sección, filtros y dónde iba la lista).
    correoVivo.mostrarRuta(ruta.id);
  } else {
    const vista = crearVista(ruta);
    correoVivo = ruta.nombre === "correo" ? vista : null;
    principal.replaceChildren(vista);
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

// "Entrar al portal": al volver a la app, qué hizo la Mac mini con la orden.
if (obtener()) vigilarPortal();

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
