// Encabezados de reporte (14-dic-2026): el DOM de lo que arma encabezado-logica.js. Solo pinta: no carga ni cambia nada.
// También pinta las filas de totales y el ranking del bloque HyCite del Inicio.
import { h } from "./ui.js";

/** Una barra de avance; el ancho va por CSSOM (la CSP no deja `style` en el HTML). */
export function barra(ancho, clase = "enc-barra") {
  if (ancho === null || ancho === undefined) return null;
  const i = h("i", {});
  i.style.setProperty("width", `${ancho}%`);
  return h("div", { class: clase, "aria-hidden": "true" }, i);
}

const cifraPct = (c) => h("span", { class: "enc-num" }, c.texto, " ", h("em", { class: `enc-pct ${c.clase}` }, c.pct));

/** Filas de totales sobre fondo azul marino: nombre, cifra con su % y, abajo, el año anterior. */
export function filasTotales(totales) {
  return totales.map((t) => h("div", { class: "enc-fila" },
    h("span", { class: "enc-nombre" }, t.nombre), cifraPct(t), t.antes ? h("span", { class: "enc-det" }, t.antes) : null));
}

/** Tabla del ranking de HyCite (lugar, nombre, año, %); CHASEP y MEJAB resaltados. */
export function tablaRanking(filas, { encabezado = true } = {}) {
  return h("table", { class: "enc-tabla enc-ranking" },
    encabezado ? h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Territorio"), h("th", { scope: "col" }, "Año"), h("th", { scope: "col" }, "%"))) : null,
    h("tbody", {}, filas.map((f) => h("tr", { class: f.propio ? "propio" : null },
      h("td", {}, f.lugar ? h("span", { class: "enc-lugar" }, `${f.lugar} · `) : null, f.nombre),
      h("td", {}, f.monto),
      h("td", { class: f.clase }, f.pct)))));
}

function cuerpoBudget(v) {
  const partes = [];
  if (v.total) {
    partes.push(h("div", { class: "enc-total" },
      h("p", { class: "enc-tit" }, v.total.nombre, h("small", {}, "compromiso vs archivado")),
      h("div", { class: "enc-fila" }, h("span", { class: "enc-nombre" }, v.total.texto), h("span", { class: "enc-num" }, v.total.pct),
        barra(v.total.ancho))));
  }
  if (v.filas.length) {
    partes.push(h("div", { class: "enc-panel" },
      h("p", { class: "enc-tit" }, "Por subterritorio", h("small", {}, "archivado / compromiso")),
      v.filas.map((f) => h("div", { class: "enc-fila" },
        h("span", { class: "enc-nombre" }, f.nombre), h("span", { class: `enc-num ${f.clase}` }, f.pct),
        barra(f.ancho), h("span", { class: "enc-det" }, f.detalle)))));
  }
  return partes;
}

function tablaIce(filas) {
  const celda = (c) => h("td", {}, c.texto, " ", h("em", { class: `enc-pct ${c.clase}` }, c.pct));
  return h("table", { class: "enc-tabla" },
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "Subterritorio"), h("th", { scope: "col" }, "Mes"), h("th", { scope: "col" }, "Año"))),
    h("tbody", {}, filas.map((f) => h("tr", {}, h("td", {}, f.nombre), celda(f.mes), celda(f.anio)))));
}

function cuerpoIcebreakers(v) {
  return [
    h("div", { class: "enc-total" }, h("p", { class: "enc-tit" }, "CHASEP + MEJAB", h("small", {}, v.comparado)), filasTotales(v.totales)),
    v.filas.length
      ? h("div", { class: "enc-panel" }, h("p", { class: "enc-tit" }, "Por subterritorio", h("small", {}, "actual · % vs año pasado")),
        tablaIce(v.filas), h("p", { class: "enc-nota" }, v.nota))
      : null,
  ];
}

function cuerpoHycite(v) {
  return [
    h("div", { class: "enc-total" }, h("p", { class: "enc-tit" }, "Todo México", h("small", {}, "vs año pasado")), filasTotales(v.totales)),
    v.filas.length
      ? h("div", { class: "enc-panel" }, h("p", { class: "enc-tit" }, "Directores de territorio", h("small", {}, `${v.filas.filter((f) => f.lugar).length} · por el año`)),
        tablaRanking(v.filas), h("p", { class: "enc-nota" }, v.nota))
      : null,
  ];
}

const CUERPOS = { budget: cuerpoBudget, icebreakers: cuerpoIcebreakers, hycite: cuerpoHycite };

/** El encabezado de un reporte (Budget, Icebreakers o HyCite), arriba de sus tarjetas. */
export function panelEncabezado(v) {
  return h("section", { class: "encabezado-reporte", "aria-label": "Resumen del reporte" },
    v.subtitulo ? h("p", { class: "enc-sub" }, v.subtitulo) : null,
    CUERPOS[v.tipo](v));
}
