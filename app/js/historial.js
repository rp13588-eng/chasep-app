// Historial: busca en todas las tarjetas (texto, tipo y rango de días) y las muestra por día, con "Cargar más".
// Pide `GET /cards?vista=historial&...`; la lista y sus filas son las mismas de la bandeja (lista.js).
import { pedir, SinConexion, ErrorApi } from "./api.js";
import { tomarFocoBusqueda } from "./rutas.js";
import { consultaHistorial, errorRango, debeEnfocarBusqueda, textoErrorCarga } from "./logica.js";
import { h } from "./ui.js";
import { listaPorDia, botonCargarMas, mensajePanel } from "./lista.js";

const ESPERA_TEXTO_MS = 350; // lo que se espera tras la última letra antes de buscar

// Lo último del Historial: app.js arma la vista en cada visita, y al abrir una tarjeta y volver sigue donde se
// dejó (filtros y páginas cargadas). Vive lo que la página. { filtros, consulta, cards, siguiente, tipos }
let memoria = null;

/** Historial no modifica nada, así que la vista no cambia en solo lectura. */
export function vistaHistorial() {
  let tipos = null;
  let cards = [];
  let siguiente = null;
  let consulta = null; // los filtros de la búsqueda que trajo `cards` y `siguiente`: "Cargar más" sigue esa
  let cargando = true;
  let cargandoMas = false;
  let error = null; // error de la primera página
  let errorMas = null; // error de "Cargar más": la lista que ya se ve se conserva
  let reintentos = 0;
  let turno = 0;
  let espera = null;

  const campoTexto = h("input", {
    class: "entrada", type: "search", name: "q", placeholder: "Buscar por título, KPI o destino", autocomplete: "off",
    enterkeyhint: "search", "aria-label": "Buscar", maxlength: 200, oninput: programar,
  });
  const campoTipo = h("select", { class: "entrada", "aria-label": "Tipo", onchange: buscar }, h("option", { value: "todos" }, "Todos los tipos"));
  const campoDesde = h("input", { class: "entrada", type: "date", name: "desde", "aria-label": "Desde", onchange: buscar });
  const campoHasta = h("input", { class: "entrada", type: "date", name: "hasta", "aria-label": "Hasta", onchange: buscar });
  const errorFiltro = h("p", { class: "mensaje-error", role: "alert", hidden: true });
  const contenido = h("div", { class: "bandeja-contenido" });
  const formulario = h("form", { class: "panel filtros-historial", role: "search", onsubmit: (e) => { e.preventDefault(); buscar(); } },
    campoTexto,
    h("div", { class: "filtros-fila" },
      h("label", { class: "campo" }, "Tipo", campoTipo),
      h("label", { class: "campo" }, "Desde", campoDesde),
      h("label", { class: "campo" }, "Hasta", campoHasta)),
    errorFiltro);
  const vista = h("section", { class: "vista historial" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, "Historial")),
    formulario,
    contenido);

  const filtros = () => ({ q: campoTexto.value, tipo: campoTipo.value, desde: campoDesde.value, hasta: campoHasta.value });
  const hayFiltros = () => Object.entries(filtros()).some(([k, v]) => v.trim() && !(k === "tipo" && v === "todos"));

  function programar() {
    clearTimeout(espera);
    recordarFiltros(); // si se sale antes de que busque, al volver sigue lo escrito
    espera = setTimeout(() => { if (vista.isConnected) buscar(); }, ESPERA_TEXTO_MS);
  }

  function ponerTipos(lista) {
    tipos = lista;
    const actual = campoTipo.value;
    campoTipo.replaceChildren(
      h("option", { value: "todos" }, "Todos los tipos"),
      ...lista.map((t) => h("option", { value: t.id }, t.nombre)));
    campoTipo.value = [...campoTipo.options].some((o) => o.value === actual) ? actual : "todos";
  }

  /**
   * Primera página con los filtros de hoy, o con `mas` la siguiente de la búsqueda que trajo el cursor (aunque
   * ya se haya escrito otra cosa: esa sale a su tiempo y no se cancela). Una búsqueda nueva descarta la anterior.
   */
  async function cargar({ mas = false } = {}) {
    if (mas && (!siguiente || cargandoMas)) return;
    if (!mas) {
      clearTimeout(espera);
      const mensajeRango = errorRango(campoDesde.value, campoHasta.value);
      errorFiltro.hidden = !mensajeRango;
      errorFiltro.textContent = mensajeRango ?? "";
      if (mensajeRango) {
        turno++;
        cards = [];
        siguiente = null;
        consulta = null;
        cargando = false;
        cargandoMas = false;
        error = null;
        return pintar();
      }
    }
    const pedida = mas ? consulta : filtros();
    const t = ++turno;
    if (mas) {
      cargandoMas = true;
      errorMas = null;
    } else {
      // Una búsqueda nueva no deja a la vista los resultados de la anterior.
      cards = [];
      siguiente = null;
      cargandoMas = false;
      cargando = true;
      error = null;
      errorMas = null;
    }
    pintar();
    try {
      const [r, config] = await Promise.all([
        pedir(consultaHistorial({ ...pedida, cursor: mas ? siguiente : "" })),
        tipos ? null : pedir("/config").catch(() => null),
      ]);
      if (t !== turno) return;
      cards = mas ? cards.concat(r.cards) : r.cards;
      siguiente = r.siguiente;
      consulta = pedida;
      if (config?.tipos) ponerTipos(config.tipos);
      reintentos = 0;
      recordar();
    } catch (err) {
      if (t !== turno) return;
      if (mas) errorMas = err;
      else {
        cards = [];
        siguiente = null;
        error = err;
      }
    }
    cargando = false;
    cargandoMas = false;
    pintar();
  }

  function buscar() {
    reintentos = 0;
    recordarFiltros();
    cargar();
  }

  function recordar() {
    memoria = { filtros: filtros(), consulta, cards, siguiente, tipos };
  }

  function recordarFiltros() {
    memoria = { ...memoria, filtros: filtros() };
  }

  function reintentar() {
    reintentos++;
    cargar();
  }

  function textoError() {
    if (error instanceof ErrorApi && error.estado === 400) return `${error.message}. Revisa los filtros.`;
    return textoErrorCarga("el historial", error instanceof SinConexion, reintentos, false);
  }

  function pintar() {
    if (cargando && !cards.length) return contenido.replaceChildren(mensajePanel("Cargando…"));
    if (error) return contenido.replaceChildren(mensajePanel(textoError(), { alReintentar: error instanceof ErrorApi && error.estado === 400 ? null : reintentar }));
    if (!cards.length) {
      return contenido.replaceChildren(mensajePanel(errorRango(campoDesde.value, campoHasta.value) ? "Corrige el rango de fechas"
        : hayFiltros() ? "Nada coincide con esa búsqueda" : "Todavía no hay envíos"));
    }
    contenido.replaceChildren(...[
      listaPorDia(cards, { tipos }),
      errorMas ? h("p", { class: "nota" }, errorMas instanceof SinConexion ? "Sin conexión: no se pudo cargar más" : "No se pudo cargar más") : null,
      siguiente ? botonCargarMas({ cargando: cargandoMas, alPulsar: () => cargar({ mas: true }) }) : null,
    ].filter(Boolean)); // replaceChildren escribiría "null" por cada hueco
  }

  // iPhone: enfocar sin un toque no abre el teclado, así que solo se enfoca con puntero fino (Mac).
  const pedido = tomarFocoBusqueda();
  const punteroFino = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
  if (debeEnfocarBusqueda({ pedido, punteroFino })) queueMicrotask(() => campoTexto.focus());

  // Al volver: los mismos filtros y, si son los de lo cargado, las mismas páginas sin volver a pedirlas.
  if (memoria) {
    if (memoria.tipos) ponerTipos(memoria.tipos);
    campoTexto.value = memoria.filtros.q;
    campoTipo.value = memoria.filtros.tipo;
    campoDesde.value = memoria.filtros.desde;
    campoHasta.value = memoria.filtros.hasta;
  }
  if (memoria?.consulta && consultaHistorial(memoria.consulta) === consultaHistorial(filtros())) {
    ({ cards, siguiente, consulta } = memoria);
    cargando = false;
    pintar();
  } else cargar();
  return vista;
}
