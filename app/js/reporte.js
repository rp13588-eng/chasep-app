// Un reporte de la bandeja (#/reporte/<clave>). Si la clave es un tipo (13-dic-2026): solo sus tarjetas que siguen en
// la bandeja, de la más nueva a la más vieja, por día y con "Cargar más", y el botón de su dashboard hasta arriba.
// Si es un grupo de varios tipos (`grupo` de la config): un botón por tipo, y cada uno abre su reporte.
// Se recarga al volver a la app, cada 60 s mientras se ve, al regresar del detalle y cuando cambia una tarjeta.
import { filaDeslizable } from "./deslizar.js";
import { pedir, SinConexion } from "./api.js";
import { analizar } from "./rutas.js";
import { obtener } from "./sesion.js";
import { idsDeReporte, dashboardDeReporte, nombreTipo, limiteRecarga, textoErrorCarga, controlPintado, diaCDMX } from "./logica.js";
import { h, icono } from "./ui.js";
import { listaPorDia, botonCargarMas, mensajePanel, esqueleto, botonReporte, rutaReporte } from "./lista.js";
import { TIPOS_CON_ENCABEZADO, vistaEncabezado } from "./encabezado-logica.js";
import { panelEncabezado } from "./encabezado.js";
import { panelTablero } from "./budget-tablero.js";

const RECARGA_MS = 60000;
const REGRESAR = ["M15 6l-6 6 6 6"];
const DASHBOARD = ["M4 19V5", "M4 19h16", "M8 15v-4", "M12 15V8", "M16 15v-6"];

/** `grupo`: la clave de la ruta, un tipo ("icebreakers") o un grupo ("Reportes CHASEP"). Ver no modifica nada. */
export function vistaReporte({ grupo, soloLectura = false }) {
  let tipos = null;
  let resumen = null; // GET /bandeja/resumen, solo en un grupo de varios tipos
  let encabezado = null; // GET /reporte/encabezado/:tipo (budget, icebreakers y hycite); null si no hay o falló
  let tablero = null; // Dashboard del Budget (26-dic-2026): se arma una vez y conserva sus filtros entre recargas
  let cards = [];
  let siguiente = null;
  let cargando = true;
  let cargandoMas = false;
  let error = null;
  let reintentos = 0;
  let turno = 0;
  const pintado = controlPintado();

  const titulo = h("h1", { class: "titulo" }, grupo);
  const subtitulo = h("span", { class: "subtitulo" }, " ");
  const contenido = h("div", { class: "bandeja-contenido" });
  const vista = h("section", { class: "vista reporte" },
    h("a", { class: "regresar regresar-reporte", href: "#/bandeja", "aria-label": "Regresar a la bandeja" },
      icono(REGRESAR, 18), "Bandeja"),
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      titulo,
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
      const { tipo, ids } = idsDeReporte(grupo, tipos);
      if (!tipo && ids.length > 1) {
        // Un grupo: un botón por tipo (cuántas tiene cada uno en la bandeja).
        const r = await pedir("/bandeja/resumen");
        if (t !== turno) return;
        resumen = r.tipos ?? [];
        cards = [];
        siguiente = null;
      } else if (!ids.length) {
        cards = [];
        siguiente = null;
      } else {
        const base = `/cards?vista=bandeja&tipo=${encodeURIComponent(ids.join(","))}`;
        const conEncabezado = !mas && tipo && TIPOS_CON_ENCABEZADO.includes(tipo);
        const [r, enc] = await Promise.all([
          pedir(mas ? `${base}&limite=30&cursor=${encodeURIComponent(siguiente)}` : `${base}&limite=${limiteRecarga(cards.length)}`),
          conEncabezado ? pedir(`/reporte/encabezado/${encodeURIComponent(tipo)}`).catch(() => null) : null,
        ]);
        if (t !== turno) return;
        if (conEncabezado && enc) {
          // Un encabezado con datos raros no tumba el reporte: sin él, las tarjetas salen igual.
          try { encabezado = vistaEncabezado(enc); } catch { encabezado = null; }
        }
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
    if (pintado.alTerminar(JSON.stringify([diaCDMX(new Date()), cards, siguiente, tipos, resumen, encabezado, error?.name, reintentos]))) pintar();
  }

  function reintentar() {
    reintentos++;
    cargando = true;
    error = null;
    pintado.invalidar();
    pintar();
    cargar();
  }

  function botonesTipos(ahora) {
    const ids = idsDeReporte(grupo, tipos).ids;
    const porTipo = new Map((resumen ?? []).map((f) => [f.tipo, f]));
    const botones = ids
      .map((id) => ({ id, f: porTipo.get(id) }))
      .filter((x) => x.f?.n > 0)
      .sort((a, b) => (Date.parse(b.f.ultima?.fecha ?? "") || 0) - (Date.parse(a.f.ultima?.fecha ?? "") || 0))
      .map(({ id, f }) => botonReporte({ ...f, nombre: nombreTipo(id, tipos) }, ahora, rutaReporte(id)));
    if (!botones.length) return [mensajePanel("No hay tarjetas de este reporte en la bandeja.")];
    return [h("div", { class: "grupos" }, botones)];
  }

  function botonDashboard() {
    const link = dashboardDeReporte(cards);
    if (!link) return null;
    return h("a", { class: "boton boton-dashboard", href: link, target: "_blank", rel: "noopener" },
      icono(DASHBOARD, 18), "Abrir dashboard");
  }

  function dibujarContenido(ahora) {
    const esGrupo = tipos && !idsDeReporte(grupo, tipos).tipo && idsDeReporte(grupo, tipos).ids.length > 1;
    if (esGrupo && resumen) return botonesTipos(ahora);
    if (esGrupo && error) {
      return [mensajePanel(textoErrorCarga("este reporte", error instanceof SinConexion, reintentos), { alReintentar: reintentar })];
    }
    if (esGrupo || (!cards.length && cargando)) return [esqueleto()];
    const enc = encabezado ? panelEncabezado(encabezado) : null;
    // Budget: el dashboard con filtros va hasta arriba de la sección, antes del encabezado y de las tarjetas.
    if (idsDeReporte(grupo, tipos).tipo === "budget" && !tablero) tablero = panelTablero();
    const arriba = tablero ? (enc ? h("div", { class: "bt-arriba" }, tablero.el, enc) : tablero.el) : enc;
    if (!cards.length && error) {
      return [arriba, mensajePanel(textoErrorCarga("este reporte", error instanceof SinConexion, reintentos), { alReintentar: reintentar })].filter(Boolean);
    }
    if (!cards.length) return [arriba, mensajePanel("No hay tarjetas de este reporte en la bandeja.")].filter(Boolean);
    const partes = [];
    if (arriba) partes.push(arriba);
    // El dashboard va hasta arriba, debajo del encabezado (Budget, Icebreakers y HyCite).
    const dashboard = botonDashboard();
    if (dashboard) partes.push(dashboard);
    if (error) partes.push(h("p", { class: "nota" }, error instanceof SinConexion ? "Sin conexión: se ve lo último que se cargó." : "No se pudo actualizar el reporte."));
    partes.push(listaPorDia(cards, { tipos, ahora, envolver: soloLectura ? null : filaDeslizable }));
    if (siguiente) partes.push(botonCargarMas({ cargando: cargandoMas, alPulsar: () => cargar({ mas: true }) }));
    return partes;
  }

  function pintar() {
    const ahora = new Date();
    const { tipo, ids } = tipos ? idsDeReporte(grupo, tipos) : { tipo: null, ids: [] };
    titulo.textContent = tipo ? nombreTipo(tipo, tipos) : grupo;
    // En un tipo, a qué grupo pertenece; en un grupo, que se elige el reporte.
    const del = tipo ? (tipos.find((x) => x.id === tipo)?.grupo ?? "").trim() : "";
    subtitulo.textContent = tipo ? (del || " ") : ids.length > 1 ? "Elige un reporte" : " ";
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
    tablero?.detener();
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
