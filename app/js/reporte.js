// Un reporte de la bandeja (#/reporte/<grupo>): las tarjetas de sus tipos que siguen en la bandeja, de la más nueva a
// la más vieja, por día y con "Cargar más". Qué tipos forman cada grupo lo dice la config (`grupo` de cada tipo).
// Se recarga al volver a la app, cada 60 s mientras se ve, al regresar del detalle y cuando cambia una tarjeta.
import { pedir, SinConexion } from "./api.js";
import { analizar } from "./rutas.js";
import { obtener } from "./sesion.js";
import { tiposDeGrupo, nombreTipo, limiteRecarga, textoErrorCarga, controlPintado, diaCDMX } from "./logica.js";
import { h, icono } from "./ui.js";
import { listaPorDia, botonCargarMas, mensajePanel } from "./lista.js";

const RECARGA_MS = 60000;
const REGRESAR = ["M15 6l-6 6 6 6"];

/** `grupo`: el nombre del botón (p. ej. "Reportes CHASEP"). Ver la lista no modifica nada: no cambia en solo lectura. */
export function vistaReporte({ grupo, soloLectura = false }) {
  let tipos = null;
  let cards = [];
  let siguiente = null;
  let cargando = true;
  let cargandoMas = false;
  let error = null;
  let reintentos = 0;
  let turno = 0;
  const pintado = controlPintado();

  const subtitulo = h("span", { class: "subtitulo" }, " ");
  const contenido = h("div", { class: "bandeja-contenido" });
  const vista = h("section", { class: "vista reporte" },
    h("a", { class: "regresar regresar-reporte", href: "#/bandeja", "aria-label": "Regresar a la bandeja" },
      icono(REGRESAR, 18), "Bandeja"),
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, grupo),
      subtitulo),
    contenido);

  async function cargar({ mas = false } = {}) {
    if (mas && (!siguiente || cargandoMas)) return;
    const t = ++turno;
    cargandoMas = mas;
    if (mas) { pintado.alEmpezarMas(); pintar(); }
    try {
      if (!tipos) {
        const config = await pedir("/config");
        if (t !== turno) return;
        tipos = Array.isArray(config?.tipos) ? config.tipos : [];
      }
      const ids = tiposDeGrupo(grupo, tipos);
      if (!ids.length) {
        cards = [];
        siguiente = null;
      } else {
        const base = `/cards?vista=bandeja&tipo=${encodeURIComponent(ids.join(","))}`;
        const r = await pedir(mas
          ? `${base}&limite=30&cursor=${encodeURIComponent(siguiente)}`
          : `${base}&limite=${limiteRecarga(cards.length)}`);
        if (t !== turno) return;
        cards = mas ? cards.concat(r.cards) : r.cards;
        siguiente = r.siguiente;
      }
      error = null;
      reintentos = 0;
    } catch (err) {
      if (t !== turno) return;
      error = err;
    }
    cargando = false;
    cargandoMas = false;
    if (pintado.alTerminar(JSON.stringify([diaCDMX(new Date()), cards, siguiente, tipos, error?.name, reintentos]))) pintar();
  }

  function reintentar() {
    reintentos++;
    cargando = true;
    error = null;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function dibujarContenido(ahora) {
    if (!cards.length && cargando) return [mensajePanel("Cargando…")];
    if (!cards.length && error) {
      return [mensajePanel(textoErrorCarga("este reporte", error instanceof SinConexion, reintentos), { alReintentar: reintentar })];
    }
    if (!cards.length) return [mensajePanel("No hay tarjetas de este reporte en la bandeja.")];
    const partes = [];
    if (error) partes.push(h("p", { class: "nota" }, error instanceof SinConexion ? "Sin conexión: se ve lo último que se cargó." : "No se pudo actualizar el reporte."));
    partes.push(listaPorDia(cards, { tipos, ahora }));
    if (siguiente) partes.push(botonCargarMas({ cargando: cargandoMas, alPulsar: () => cargar({ mas: true }) }));
    return partes;
  }

  function pintar() {
    const ahora = new Date();
    // Los tipos que junta el botón: así se sabe qué entra en él.
    const ids = tipos ? tiposDeGrupo(grupo, tipos) : [];
    subtitulo.textContent = ids.length > 1 ? ids.map((id) => nombreTipo(id, tipos)).join(" · ") : " ";
    contenido.replaceChildren(...dibujarContenido(ahora));
    marcarSeleccion();
  }

  function marcarSeleccion() {
    const r = analizar(globalThis.location.hash);
    const id = r.nombre === "tarjeta" ? r.id : null;
    for (const el of contenido.querySelectorAll("[data-id]")) {
      if (el.dataset.id === id) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
    }
  }

  // Recargas, igual que la bandeja: se apagan solas cuando la vista sale de la página.
  const seVe = () => !document.hidden && vista.offsetParent !== null;
  const reloj = setInterval(() => {
    if (!vista.isConnected) return limpiar();
    if (seVe() && !cargandoMas) cargar();
  }, RECARGA_MS);
  function alVolver() {
    if (!vista.isConnected) return limpiar();
    if (seVe() && !cargandoMas && (soloLectura || obtener())) cargar();
  }
  function alCambiarRuta() {
    if (!vista.isConnected) return limpiar();
    marcarSeleccion();
    if (analizar(globalThis.location.hash).nombre === "reporte" && !cargandoMas) cargar();
  }
  function alCambiarTarjeta() {
    if (!vista.isConnected) return limpiar();
    cargar();
  }
  function limpiar() {
    clearInterval(reloj);
    turno++;
    document.removeEventListener("visibilitychange", alVolver);
    globalThis.removeEventListener("hashchange", alCambiarRuta);
    globalThis.removeEventListener("chasep:tarjeta", alCambiarTarjeta);
  }
  document.addEventListener("visibilitychange", alVolver);
  globalThis.addEventListener("hashchange", alCambiarRuta);
  globalThis.addEventListener("chasep:tarjeta", alCambiarTarjeta);

  pintar();
  cargar();
  return vista;
}
