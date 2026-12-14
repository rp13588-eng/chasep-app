// Parámetros financieros (#/financiero, 14-dic-2026; docs/financiero/contrato.md, maqueta aprobada ese día).
// Los 6 indicadores de HyCite Servicios Financieros por territorio, subterritorio, compañía y distribuidor.
// Solo lee GET /financiero; filtros, grupos, comparación y semáforo salen de financiero-logica.js.
import { pedir, SinConexion } from "./api.js";
import { textoErrorCarga } from "./logica.js";
import { h, icono } from "./ui.js";
import { mensajePanel, esqueleto } from "./lista.js";
import {
  normalizar, REDES, INDICADORES, EN_GRUPOS, indicador, periodos, opcionesComparar, kpis, territorio, grupos, loMasPesa,
  distribuidores, mesesFaltantes, mesesConError, textoMeses, serieFinanciamiento, geometriaGrafica, textoInforme, nombreMes,
  fechaCorta, formatear, cartera, millones, AVISO_DUDOSO, QUE_ES_RIESGO, SIN_CLASIFICAR,
} from "./financiero-logica.js";

const REGRESAR = ["M15 6l-6 6 6 6"];
const SVG_NS = "http://www.w3.org/2000/svg";
const VISTAS = [
  { id: "territorio", texto: "Territorio" },
  { id: "sub", texto: "Subterritorio" },
  { id: "compania", texto: "Compañía" },
  { id: "distribuidores", texto: "Distribuidor" },
];
const TITULOS = { territorio: "Parámetros financieros", sub: "Por subterritorio", compania: "Por compañía", distribuidores: "Distribuidores" };
const CLASE = { verde: "v", ambar: "a", rojo: "r" };
const NOMBRE_RED = Object.fromEntries(REDES.map((r) => [r.id, r.nombre]));

/** Un nodo SVG; los colores van por clase (app.css), no por atributo, para que sigan al tema. */
function s(etiqueta, atributos, ...hijos) {
  const el = document.createElementNS(SVG_NS, etiqueta);
  for (const [k, v] of Object.entries(atributos ?? {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const hijo of hijos.flat()) if (hijo) el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  return el;
}

/** Control segmentado (.filtros con .chip, como la bandeja). */
function segmentos(etiqueta, opciones, actual, alElegir, clase = "") {
  return h("div", { class: `filtros ${clase}`.trim(), role: "group", "aria-label": etiqueta },
    opciones.map((o) => h("button", { class: "chip", type: "button", "aria-pressed": String(o.id === actual), onclick: () => alElegir(o.id) }, o.texto)));
}

function selector(etiqueta, opciones, actual, alElegir) {
  return h("label", { class: "campo" }, etiqueta,
    h("select", { onchange: (e) => alElegir(e.target.value) },
      opciones.map((o) => h("option", { value: o.valor, selected: o.valor === actual }, o.texto))));
}

export function vistaFinanciero() {
  let n = null;
  let error = null;
  let reintentos = 0;
  const estado = {
    vista: "territorio", red: "chasep", periodo: null, comparar: "anterior",
    sub: null, compania: null, companiaNombre: null, orden: "cartera", soloRiesgo: false,
  };

  const titulo = h("h1", { class: "titulo" }, TITULOS.territorio);
  const subtitulo = h("span", { class: "subtitulo" }, " ");
  const contenido = h("div", { class: "fin-contenido" });
  const vista = h("section", { class: "vista financiero" },
    h("a", { class: "regresar", href: "#/inicio", "aria-label": "Regresar al inicio" }, icono(REGRESAR, 18), "Inicio"),
    h("header", { class: "encabezado" }, h("span", { class: "marca" }, "CHASEP REPORTES"), titulo, subtitulo),
    contenido);

  async function cargar() {
    contenido.replaceChildren(esqueleto(5));
    try {
      n = normalizar(await pedir("/financiero"));
      error = null;
      reintentos = 0;
    } catch (err) {
      error = err;
    }
    pintar();
  }

  function cambiar(parcial) {
    Object.assign(estado, parcial);
    pintar();
  }

  function pintar() {
    titulo.textContent = TITULOS[estado.vista];
    if (error || !n) {
      subtitulo.textContent = " ";
      contenido.replaceChildren(mensajePanel(textoErrorCarga("los parámetros financieros", error instanceof SinConexion, reintentos, false),
        { alReintentar: () => { reintentos += 1; cargar(); } }));
      return;
    }
    const lista = periodos(n, estado.red);
    if (!lista.includes(estado.periodo)) estado.periodo = lista[0] ?? null;
    const filtros = [
      segmentos("Vista", VISTAS, estado.vista, (id) => cambiar({ vista: id }), "fin-vistas"),
      segmentos("Red", REDES.map((r) => ({ id: r.id, texto: r.nombre })), estado.red, (id) => cambiar({ red: id })),
    ];
    if (!estado.periodo) {
      subtitulo.textContent = " ";
      contenido.replaceChildren(...filtros, mensajePanel(`Aún no hay informes de ${NOMBRE_RED[estado.red]}.`));
      return;
    }
    const fila = h("div", { class: "filtros-fila fin-selects" },
      selector("Mes", lista.map((p) => ({ valor: p, texto: nombreMes(p) })), estado.periodo, (p) => cambiar({ periodo: p })),
      estado.vista === "territorio"
        ? selector("Comparar contra", opcionesComparar(n, estado.red, estado.periodo), estado.comparar, (c) => cambiar({ comparar: c }))
        : null);
    filtros.push(fila);
    const t = territorio(n, estado.red, estado.periodo);
    const cuerpo = estado.vista === "territorio" ? vistaTerritorio(t)
      : estado.vista === "distribuidores" ? vistaDistribuidores(t)
        : vistaGrupos(t);
    contenido.replaceChildren(...filtros, ...cuerpo.filter(Boolean));
  }

  // 1 · Territorio: los 6 KPI contra su meta, lo que no ha llegado y la gráfica de financiamiento.
  function vistaTerritorio(t) {
    subtitulo.textContent = textoInforme(t) || " ";
    const k = kpis(n, estado);
    return [
      t?.faltan.length ? h("p", { class: "fin-nota" }, `Sin ${t.faltan.map((r) => NOMBRE_RED[r]).join(" ni ")} en ese mes: CHASEP Global necesita las dos redes.`) : null,
      h("div", { class: "fin-kpis" }, k.items.map((i) => tarjetaKpi(i, k.etiquetaComparado))),
      estado.red === "global" && Object.keys(t?.aprox ?? {}).length
        ? h("p", { class: "fin-nota" }, "aprox.: HyCite no da la cifra de CHASEP Global; la app junta las dos redes (financiamiento por órdenes; reserva y Mark Up pesadas por la cartera de cada red).") : null,
      notaMeses(),
      avisoDudoso(t),
      panelGrafica(),
    ];
  }

  function tarjetaKpi(i, etiqueta) {
    const comparacion = i.delta
      ? [` · ${etiqueta} ${i.antesTexto} `, h("span", { class: `fin-delta ${i.delta.juicio}` }, `${i.delta.flecha} ${i.delta.juicio}`)]
      : etiqueta ? ` · ${etiqueta} —` : "";
    return h("div", { class: `fin-kpi ${CLASE[i.semaforo] ?? ""}` },
      h("b", {}, i.nombre),
      h("strong", {}, i.texto, i.aprox ? h("small", { class: "fin-aprox" }, " aprox.") : null),
      h("small", {}, i.meta, comparacion),
      i.semaforo ? h("span", { class: "solo-lectores" }, i.semaforo === "verde" ? "Cumple la meta." : i.semaforo === "ambar" ? "Cerca de la meta." : "Lejos de la meta.") : null);
  }

  function notaMeses() {
    const faltan = mesesFaltantes(n, estado.red);
    const partes = estado.red === "global"
      ? Object.entries(faltan).filter(([, l]) => l.length).map(([r, l]) => `${NOMBRE_RED[r]}: ${textoMeses(l)}`)
      : faltan.length ? [textoMeses(faltan)] : [];
    const errores = mesesConError(n, estado.red);
    if (!partes.length && !errores.length) return null;
    return h("p", { class: "fin-nota" },
      partes.length ? [h("b", {}, "No han llegado: "), `${partes.join(" · ")} (pendientes, no error).`] : null,
      errores.length ? [partes.length ? " " : null, h("b", {}, "Llegaron sin poder leerse: "),
        `${errores.map((e) => `${nombreMes(e.periodo)}${estado.red === "global" ? ` (${NOMBRE_RED[e.red]})` : ""}`).join(", ")}.`] : null);
  }

  function avisoDudoso(t) {
    return t?.dist_dudoso ? h("p", { class: "fin-nota fin-aviso" }, h("b", {}, `${nombreMes(t.periodo)}: `), AVISO_DUDOSO) : null;
  }

  function panelGrafica() {
    const serie = serieFinanciamiento(n, estado.red);
    const g = geometriaGrafica(serie, { promedio: n.promedioNacional });
    if (!g) return null;
    const desde = serie[0].periodo.slice(0, 4);
    const hasta = serie.at(-1).periodo.slice(0, 4);
    const svg = s("svg", { viewBox: `0 0 ${g.ancho} ${g.alto}`, class: "fin-grafica", role: "img",
      "aria-label": `Financiamiento por mes de ${nombreMes(serie[0].periodo)} a ${nombreMes(serie.at(-1).periodo)}` },
      g.promedio ? [s("line", { x1: 10, x2: g.ancho - 10, y1: g.promedio.y, y2: g.promedio.y, class: "fin-g-promedio" }),
        s("text", { x: g.ancho - 10, y: g.promedio.y - 3, "text-anchor": "end", class: "fin-g-texto" }, g.promedio.texto)] : null,
      g.tramos.map((tr) => (tr.length > 1
        ? s("polyline", { points: tr.map((p) => `${p.x},${p.y}`).join(" "), class: "fin-g-linea" })
        : s("circle", { cx: tr[0].x, cy: tr[0].y, r: 2.5, class: "fin-g-punto" }))),
      g.huecos.map((p) => s("circle", { cx: p.x, cy: p.y, r: 2.5, class: "fin-g-hueco" })),
      g.anios.map((a) => s("text", { x: a.x, y: g.yAnios, class: "fin-g-texto" }, a.texto)));
    return h("section", { class: "panel fin-panel" },
      h("p", { class: "enc-tit" }, "Financiamiento por mes", h("small", {}, desde === hasta ? desde : `${desde} – ${hasta}`)),
      svg,
      h("p", { class: "fin-pie" }, "Gris = mes que no llegó. Meta 80%, fuera de la gráfica."));
  }

  // 2 · Subterritorio o compañía: tabla con cartera e indicadores. Tocar un sub lleva a sus compañías; una compañía, a sus distribuidores.
  function vistaGrupos(t) {
    const por = estado.vista;
    const sub = por === "compania" ? estado.sub : null;
    const g = grupos(n, { red: estado.red, periodo: estado.periodo, por, sub });
    subtitulo.textContent = `${NOMBRE_RED[estado.red]} · ${nombreMes(estado.periodo)} · cartera en millones MXN`;
    const partes = [];
    if (sub) partes.push(etiquetaFiltro(`Subterritorio: ${sub}`, () => cambiar({ sub: null })));
    partes.push(avisoDudoso(t));
    if (!g.filas.length) {
      partes.push(mensajePanel(t?.dist_dudoso ? "Sin detalle por distribuidor en ese mes." : "Sin detalle por distribuidor en ese mes: solo el territorio."));
      return partes;
    }
    const cols = EN_GRUPOS.map(indicador);
    const tabla = h("table", { class: "fin-tabla" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, por === "sub" ? "Sub" : "Compañía"), h("th", { scope: "col" }, "Cartera"),
        cols.map((c) => h("th", { scope: "col" }, c.corto)))),
      h("tbody", {}, g.filas.map((f) => h("tr", {},
        h("td", {}, h("button", { type: "button", class: "fin-enlace", onclick: () => abrirGrupo(por, f) },
          f.nombre, h("span", { class: "solo-lectores" }, por === "sub" ? ". Ver sus compañías" : ". Ver sus distribuidores"))),
        h("td", {}, millones(f.cxc)),
        cols.map((c) => h("td", { class: CLASE[f.semaforos[c.id]] ?? "" }, celda(f.valores[c.id], c)))))));
    const oficial = t?.valores.financiamiento ?? null;
    partes.push(h("section", { class: "panel fin-panel" }, h("div", { class: "fin-desliza" }, tabla),
      h("p", { class: "fin-pie" },
        "Morosidad y cesiones: promedio pesado por la cartera (cuadra con el total de HyCite). Financiamiento: órdenes financiadas ÷ órdenes totales",
        !sub && oficial !== null && g.financiamientoCalculado !== null && estado.red !== "global"
          ? ` (aprox.: HyCite da ${formatear(oficial, "financiamiento")}, la cuenta da ${formatear(g.financiamientoCalculado, "financiamiento")})` : " (aprox.)",
        ". Reserva y Mark Up: solo por distribuidor y territorio.")));
    const pesa = loMasPesa(g.filas);
    if (pesa.length) {
      partes.push(h("section", { class: "panel fin-panel" },
        h("p", { class: "enc-tit" }, "Lo que más pesa", h("small", {}, nombreMes(estado.periodo))),
        h("ul", { class: "fin-pesa" }, pesa.map((p) => h("li", {}, h("b", {}, p.nombre), h("span", { class: p.tono }, p.texto))))));
    }
    return partes;
  }

  function celda(v, ind) {
    if (v === null || v === undefined) return "—";
    return ind.id === "financiamiento" ? `${Math.round(v)}%` : v.toFixed(1);
  }

  function abrirGrupo(por, f) {
    if (por === "sub") cambiar({ vista: "compania", sub: f.sinClasificar ? SIN_CLASIFICAR : f.clave });
    else cambiar({ vista: "distribuidores", compania: f.clave, companiaNombre: f.nombre });
  }

  function etiquetaFiltro(texto, alQuitar) {
    return h("div", { class: "fin-filtro" }, h("span", {}, texto),
      h("button", { type: "button", class: "fin-quitar", onclick: alQuitar, "aria-label": `Quitar el filtro ${texto}` }, "✕"));
  }

  // 3 · Distribuidores: cartera, indicadores y "EN RIESGO" del correo de fortalecimiento.
  function vistaDistribuidores(t) {
    const d = distribuidores(n, {
      red: estado.red, periodo: estado.periodo, orden: estado.orden, soloRiesgo: estado.soloRiesgo,
      sub: estado.compania === null ? estado.sub : null, compania: estado.compania,
    });
    const fecha = fechaCorta(d.fecha);
    subtitulo.textContent = `${d.conCartera} con cartera · ${d.enRiesgo} en riesgo${fecha ? ` (fortalecimiento ${fecha}${d.calculado ? ", calculado" : ""})` : ""}`;
    const partes = [];
    if (estado.compania !== null) partes.push(etiquetaFiltro(`Compañía: ${estado.companiaNombre ?? estado.compania}`, () => cambiar({ compania: null, companiaNombre: null })));
    else if (estado.sub) partes.push(etiquetaFiltro(`Subterritorio: ${estado.sub}`, () => cambiar({ sub: null })));
    partes.push(h("div", { class: "filtros-fila fin-selects" },
      selector("Mostrar", [{ valor: "todos", texto: "Todos" }, { valor: "riesgo", texto: "Solo en riesgo" }],
        estado.soloRiesgo ? "riesgo" : "todos", (v) => cambiar({ soloRiesgo: v === "riesgo" })),
      selector("Ordenar por", [{ valor: "cartera", texto: "Cartera" }, ...INDICADORES.map((i) => ({ valor: i.id, texto: `${i.nombre} (peor primero)` }))],
        estado.orden, (v) => cambiar({ orden: v }))));
    partes.push(avisoDudoso(t));
    partes.push(d.filas.length
      ? h("section", { class: "panel fin-panel fin-lista" }, d.filas.map(filaDistribuidor))
      : mensajePanel(estado.soloRiesgo ? "Ningún distribuidor en riesgo con estos filtros." : "Sin distribuidores en ese mes."));
    partes.push(h("section", { class: "fin-explica" }, h("p", { class: "enc-tit" }, "¿Qué es \"En riesgo\"?"), h("p", {}, QUE_ES_RIESGO)));
    return partes;
  }

  function filaDistribuidor(f) {
    const v = f.valores;
    const det = [
      f.sub,
      f.nivel,
      `Financ. ${v.financiamiento === null ? "—" : `${Math.round(v.financiamiento)}%`}`,
      `Moros. 0-30 / 31+ ${v.mor030 === null && v.mor31 === null ? "—" : `${celda(v.mor030, indicador("mor030"))} / ${celda(v.mor31, indicador("mor31"))}`}`,
      v.cesiones === null ? null : `Ces. ${formatear(v.cesiones, "cesiones")}`,
      `Reserva ${formatear(v.reserva, "reserva")}`,
      v.markup === null ? null : `Mark Up ${formatear(v.markup, "markup")}`,
    ].filter(Boolean).join(" · ");
    return h("div", { class: "fin-dist" },
      h("span", { class: "fin-dist-nombre" },
        f.nombre ?? f.dist,
        f.nombre ? h("small", {}, ` ${f.dist}`) : null,
        f.enRiesgo ? h("span", { class: "fin-riesgo" }, f.riesgoCalculado ? "EN RIESGO · calc." : "EN RIESGO") : null,
        f.riesgoCalculado ? h("span", { class: "solo-lectores" }, " (calculado: reserva real abajo de 15%)") : null),
      h("span", { class: "fin-dist-cifra" }, cartera(f.cxc)),
      h("span", { class: "fin-dist-det" }, det));
  }

  cargar();
  return vista;
}
