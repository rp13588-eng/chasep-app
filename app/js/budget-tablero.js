// Dashboard del Budget (26-dic-2026), hasta arriba de la sección Budget (#/reporte/budget). Lee GET /budget/tablero:
// los mismos cortes que alimentan la sección y los distribuidores del Sheet del budget. Ver no modifica nada.
import { pedir, SinConexion } from "./api.js";
import { h } from "./ui.js";
import {
  DIAS, PERIODOS, GRUPOS, ORDENES, opcionesMeses, filtrarCortes, subsDelGrupo, filaElegida, avance, serie, geometria,
  ranking, listaDistribuidores, filaDistribuidor, filaDeDistribuidor, textoLeido, avisoDistribuidores, nombreMes,
} from "./budget-tablero-logica.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const RECARGA_MS = 5 * 60_000;
const VISIBLES = 12;
// Cerca del ritmo va en plata (como su barra), no en ámbar: nada que parezca dorado.
const CLASE_ESTADO = { ritmo: "si", cerca: "plata", atrasado: "no" };

function s(etiqueta, atributos, ...hijos) {
  const el = document.createElementNS(SVG_NS, etiqueta);
  for (const [k, v] of Object.entries(atributos ?? {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  for (const hijo of hijos.flat()) if (hijo) el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  return el;
}

const segmentos = (etiqueta, opciones, actual, alElegir) =>
  h("div", { class: "filtros bt-filtros", role: "group", "aria-label": etiqueta },
    opciones.map((o) => h("button", { class: "chip", type: "button", "aria-pressed": String(o.id === actual), onclick: () => alElegir(o.id) }, o.texto)));

const selector = (etiqueta, opciones, actual, alElegir) =>
  h("label", { class: "campo" }, etiqueta,
    h("select", { onchange: (e) => alElegir(e.target.value || null) },
      opciones.map((o) => h("option", { value: o.valor ?? "", selected: (o.valor ?? null) === (actual ?? null) }, o.texto))));

const chipEstado = (estado) => (estado ? h("span", { class: `chip-estado ${CLASE_ESTADO[estado.clase] ?? ""}` }, estado.texto) : null);

/** Barra del % con la raya de lo esperado (CSP: el ancho y la raya van por style.setProperty, no por atributo). */
function barra(ancho, clase, esperado) {
  const relleno = h("i", { class: `w-barra-${clase ?? "cerca"}` });
  relleno.style.setProperty("width", `${ancho}%`);
  const el = h("div", { class: `w-barra${esperado !== null && esperado !== undefined ? " con-raya" : ""}` }, relleno);
  if (esperado !== null && esperado !== undefined) el.style.setProperty("--esperado", `${Math.min(100, esperado)}%`);
  return el;
}

export function panelTablero() {
  let datos = null;
  let error = null;
  let cargando = true;
  let verTodos = false;
  const f = { dia: "todos", periodo: "semana", mes: null, grupo: "global", sub: null, dist: null, orden: "asc" };
  const el = h("section", { class: "panel bt", "aria-label": "Dashboard del budget" });

  async function cargar() {
    try {
      datos = await pedir("/budget/tablero");
      error = null;
    } catch (e) {
      error = e;
    }
    cargando = false;
    pintar();
  }

  function cambiar(cambio) {
    Object.assign(f, cambio);
    if ("grupo" in cambio || "sub" in cambio) { f.dist = null; verTodos = false; }
    if ("periodo" in cambio && cambio.periodo === "mes") f.mes = null;
    pintar();
  }

  function pintar() {
    if (cargando && !datos) return el.replaceChildren(h("p", { class: "enc-tit" }, "Dashboard del budget"), h("p", { class: "nota" }, "Cargando…"));
    if (!datos) {
      return el.replaceChildren(h("p", { class: "enc-tit" }, "Dashboard del budget"),
        h("p", { class: "nota" }, error instanceof SinConexion ? "Sin conexión: no se pudo cargar el dashboard." : "No se pudo cargar el dashboard."),
        h("button", { class: "boton-chico", type: "button", onclick: () => { cargando = true; pintar(); cargar(); } }, "Reintentar"));
    }
    const cortes = filtrarCortes(datos.cortes, f);
    const actual = cortes.at(-1) ?? null;
    const subs = subsDelGrupo(datos.cortes.at(-1), f.grupo);
    if (f.sub && !subs.some((x) => x.sub === f.sub)) f.sub = null;
    const dist = datos.distribuidores ?? { filas: [] };
    const lista = listaDistribuidores(dist.filas, { sub: f.sub, orden: f.orden, subsGrupo: subs.map((x) => x.sub) });
    const elegido = f.dist ? (dist.filas ?? []).find((d) => `${d.sub}|${d.id ?? d.nombre}` === f.dist) ?? null : null;
    if (f.dist && !elegido) f.dist = null;

    const filtros = h("div", { class: "bt-controles" },
      segmentos("Día del corte", DIAS, f.dia, (dia) => cambiar({ dia })),
      segmentos("Periodo", PERIODOS, f.periodo, (periodo) => cambiar({ periodo })),
      segmentos("Grupo", GRUPOS, f.grupo, (grupo) => cambiar({ grupo })),
      h("div", { class: "filtros-fila fin-selects bt-selects" },
        f.periodo === "semana" ? selector("Mes", opcionesMeses(datos.cortes).map((o) => ({ ...o, texto: o.texto.replace(/^(\S{3})\S*/, "$1") })), f.mes ?? actual?.fecha.slice(0, 7) ?? null, (mes) => cambiar({ mes })) : null,
        selector("Subterritorio", [{ valor: null, texto: "Todos" }, ...subs.map((x) => ({ valor: x.sub, texto: x.nombre }))], f.sub, (sub) => cambiar({ sub })),
        selector("Distribuidor", [{ valor: null, texto: "Todos" }, ...[...lista].sort((a, b) => a.nombre.localeCompare(b.nombre))
          .map((d) => ({ valor: `${d.sub}|${d.id ?? d.nombre}`, texto: d.id ? `${d.id} ${d.nombre}` : d.nombre }))], f.dist, (d) => cambiar({ dist: d }))));

    el.replaceChildren(
      h("div", { class: "bt-cabeza" },
        h("p", { class: "enc-tit" }, "Dashboard del budget",
          h("small", {}, actual ? `${f.periodo === "mes" ? "Cierre de mes" : nombreMes(actual.fecha)} · corte ${actual.corte}` : "Sin cortes")),
        error ? h("p", { class: "nota" }, "No se pudo actualizar: se ve lo último que se cargó.") : null),
      filtros,
      bloqueAvance(actual, elegido),
      elegido ? null : bloqueTendencia(cortes),
      elegido ? null : bloqueRanking(actual),
      bloqueDistribuidores(dist, lista));
  }

  function bloqueAvance(actual, elegido) {
    const fila = elegido ? filaDeDistribuidor(elegido) : filaElegida(actual, f);
    const esperado = elegido ? datos.hoy_esperado : actual?.esperado;
    const a = avance(fila, esperado);
    if (!a) return h("div", { class: "bt-bloque" }, h("p", { class: "nota" }, "Ese corte no trae datos de lo que elegiste."));
    return h("div", { class: "bt-bloque bt-avance" },
      h("p", { class: "bt-titulo" }, "Avance vs meta"),
      h("div", { class: "bt-avance-arriba" },
        h("span", { class: "bt-nombre" }, a.nombre),
        chipEstado(a.estado)),
      h("p", { class: "bt-pct" }, a.pct, h("small", {}, " de la meta")),
      barra(a.ancho, a.estado?.clase, esperado ?? null),
      h("p", { class: "bt-cifras" },
        h("span", {}, h("b", {}, "Real "), a.real), h("span", {}, h("b", {}, "Budget "), a.meta),
        a.falta ? h("span", {}, h("b", {}, "Falta "), a.falta) : h("span", { class: "bt-cumplio" }, "Cumplió")),
      h("p", { class: "fin-pie" }, [
        a.esperado ? `A la fecha se espera el ${a.esperado} (raya)` : null,
        a.ritmo ? `ritmo ${a.ritmo}` : null,
        elegido ? textoLeido(datos.distribuidores?.leido) ?? "Del Sheet del budget" : null,
      ].filter(Boolean).join(" · ")));
  }

  function bloqueTendencia(cortes) {
    const puntos = serie(cortes, f, f.periodo);
    const g = geometria(puntos);
    if (!g) return h("div", { class: "bt-bloque" }, h("p", { class: "bt-titulo" }, "Cómo se mueve"),
      h("p", { class: "nota" }, "Hace falta más de un corte con datos para la línea."));
    const svg = s("svg", { viewBox: `0 0 ${g.ancho} ${g.alto}`, class: "fin-grafica bt-grafica", role: "img",
      "aria-label": `Cumplimiento por ${f.periodo === "mes" ? "mes" : "corte"}: ${puntos.map((p) => `${p.etiqueta} ${p.pct ?? "sin dato"}%`).join(", ")}` },
      s("line", { x1: 12, x2: g.ancho - 12, y1: g.meta, y2: g.meta, class: "bt-g-meta" }),
      s("text", { x: g.ancho - 12, y: g.meta - 3, "text-anchor": "end", class: "fin-g-texto" }, "Meta 100%"),
      g.esperado.length > 1 ? s("polyline", { points: g.esperado.map((p) => `${p.x},${p.y}`).join(" "), class: "fin-g-promedio" }) : null,
      s("polyline", { points: g.linea.map((p) => `${p.x},${p.y}`).join(" "), class: "fin-g-linea" }),
      g.linea.map((p) => s("circle", { cx: p.x, cy: p.y, r: 3, class: "fin-g-punto" })),
      g.linea.at(-1) ? s("text", { x: g.linea.at(-1).x - 4, y: g.linea.at(-1).y + 16, "text-anchor": "end", class: "bt-g-valor" }, g.linea.at(-1).texto) : null,
      g.etiquetas.map((e) => s("text", { x: e.x, y: g.yEtiquetas, "text-anchor": "middle", class: "fin-g-texto" }, e.texto)));
    return h("div", { class: "bt-bloque" },
      h("p", { class: "bt-titulo" }, "Cómo se mueve", h("small", {}, f.periodo === "mes" ? "cierre de cada mes" : "corte a corte")),
      svg,
      h("p", { class: "fin-pie" }, "Línea azul: % de la meta. Punteada: lo que se espera a esa fecha."));
  }

  function bloqueRanking(actual) {
    const r = ranking(actual, f.grupo);
    if (!r.length) return null;
    return h("div", { class: "bt-bloque" },
      h("p", { class: "bt-titulo" }, "Ranking de subterritorios", h("small", {}, actual ? `corte ${actual.corte}` : "")),
      h("div", { class: "bt-ranking" }, r.map((x, i) => h("button", {
        class: `w-sub bt-sub${f.sub === x.sub ? " activo" : ""}`, type: "button", "aria-pressed": String(f.sub === x.sub),
        onclick: () => cambiar({ sub: f.sub === x.sub ? null : x.sub }),
      }, h("span", { class: "w-sub-nombre" }, `${i + 1}. ${x.nombre}`), barra(x.ancho, x.estado?.clase, actual?.esperado ?? null), h("b", {}, x.pct)))),
      h("p", { class: "fin-pie" }, "Toca un subterritorio para ver solo ese."));
  }

  function bloqueDistribuidores(dist, lista) {
    const aviso = avisoDistribuidores(dist.error);
    const titulo = h("p", { class: "bt-titulo" }, "Distribuidores", h("small", {}, f.sub ? subsNombre(f.sub) : GRUPOS.find((g) => g.id === f.grupo)?.texto ?? ""));
    if (!lista.length) {
      return h("div", { class: "bt-bloque" }, titulo, h("p", { class: "nota" }, aviso ?? "Sin distribuidores para lo que elegiste."));
    }
    const filas = (verTodos ? lista : lista.slice(0, VISIBLES)).map((d) => filaDistribuidor(d, datos.hoy_esperado));
    return h("div", { class: "bt-bloque" },
      titulo,
      segmentos("Orden por cumplimiento", ORDENES, f.orden, (orden) => cambiar({ orden })),
      aviso ? h("p", { class: "fin-nota fin-aviso" }, aviso) : null,
      h("div", { class: "fin-lista" }, filas.map((x) => h("button", {
        class: `fin-dist bt-dist${f.dist === x.clave ? " activo" : ""}`, type: "button", "aria-pressed": String(f.dist === x.clave),
        onclick: () => cambiar({ dist: f.dist === x.clave ? null : x.clave }),
      },
      h("span", { class: "fin-dist-nombre" }, x.nombre, h("small", {}, x.detalle ? ` · ${x.detalle}` : "")),
      h("span", { class: "fin-dist-cifra" }, x.pct),
      h("div", { class: "fin-dist-det bt-dist-det" }, barra(x.ancho, x.estado?.clase, datos.hoy_esperado), x.cifras)))),
      lista.length > VISIBLES
        ? h("button", { class: "boton-chico bt-mas", type: "button", onclick: () => { verTodos = !verTodos; pintar(); } },
          verTodos ? "Ver menos" : `Ver los ${lista.length}`)
        : null,
      h("p", { class: "fin-pie" }, [textoLeido(dist.leido), "al momento, con lo que se espera hoy"].filter(Boolean).join(" · ")));
  }

  const subsNombre = (sub) => datos.cortes.at(-1)?.filas.find((x) => x.sub === sub)?.nombre ?? sub;

  const reloj = setInterval(() => {
    if (!el.isConnected) return;
    if (!document.hidden) cargar();
  }, RECARGA_MS);
  const detener = () => clearInterval(reloj);

  pintar();
  cargar();
  return { el, detener };
}
