// Comparativo (13-dic-2026, fase 2 de Pregúntale a Claude): la tabla que calculó el Worker con el histórico ("Damaro
// contra Forza", "noviembre contra octubre", una compañía sola). Se ve en la app con su barra por fila y se comparte como
// imagen PNG con la hoja de iOS: Alejandro elige a quién. Nada se envía solo.
import { h, aviso } from "./ui.js";

const AZUL = "#1E5EFF";
const NAVY = "#0E2350";
const PLATA = "#5B6880";
const LINEA = "#D9DFE8";
const PLATA_CLARO = "#C3CBD8";

/** Clase de color de una celda: crecimiento positivo, negativo o neutro. */
export function claseCelda(texto) {
  if (/^\+\d/.test(texto)) return "sube";
  if (/^-\d/.test(texto)) return "baja";
  return "";
}

/** Ancho relativo de la barra de cada fila (0–1), con la más alta en 1. Sin barras: null. */
export function anchos(filas) {
  const max = Math.max(0, ...filas.map((f) => (typeof f.barra === "number" ? f.barra : 0)));
  return filas.map((f) => (max > 0 && typeof f.barra === "number" ? Math.max(0, f.barra) / max : null));
}

/** Nombre del archivo PNG: "comparativo-compras-hycite-por-subterritorio.png". */
export function nombreImagen(titulo) {
  const base = titulo.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `comparativo-${base || "reporte"}.png`;
}

/** Píxeles máximos del canvas: iOS no dibuja uno de más de ~16.7 millones (queda en blanco). */
export const MAX_PIXELES = 16_000_000;

/** La escala del dibujo: la pedida (2) si cabe; en tablas grandes, la mayor que deja ancho × alto bajo MAX_PIXELES. */
export function escalaSegura(ancho, alto, escala = 2) {
  const tope = Math.sqrt(MAX_PIXELES / (ancho * alto));
  return tope >= escala ? escala : Math.floor(tope * 100) / 100;
}

/** Dibuja el comparativo en un canvas (para compartir como imagen). Devuelve un Blob PNG. */
export function dibujar(t, { escala: pedida = 2, fecha = new Date() } = {}) {
  const columnas = t.columnas;
  const ancho = Math.max(640, 220 + (columnas.length - 1) * 120);
  const filaAlto = 44;
  const arriba = 96;
  const pie = 34 + (t.nota ? 22 : 0) + t.faltan.length * 22;
  const alto = arriba + 36 + t.filas.length * filaAlto + pie;
  const escala = escalaSegura(ancho, alto, pedida);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(ancho * escala);
  canvas.height = Math.ceil(alto * escala);
  const c = canvas.getContext("2d");
  c.scale(escala, escala);
  c.fillStyle = "#FFFFFF";
  c.fillRect(0, 0, ancho, alto);
  c.fillStyle = NAVY;
  c.fillRect(0, 0, ancho, 6);
  c.font = "700 13px 'Plus Jakarta Sans', sans-serif";
  c.fillStyle = PLATA;
  c.fillText("CHASEP REPORTES", 24, 34);
  c.font = "700 22px 'Outfit', sans-serif";
  c.fillStyle = NAVY;
  c.fillText(t.titulo, 24, 66);
  c.font = "500 12px 'Plus Jakarta Sans', sans-serif";
  c.fillStyle = PLATA;
  c.textAlign = "right";
  c.fillText(fecha.toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }), ancho - 24, 34);
  // Encabezados
  const x0 = 24;
  const anchoGrupo = 196;
  const anchoCol = (ancho - 48 - anchoGrupo) / Math.max(1, columnas.length - 1);
  let y = arriba + 16;
  c.font = "700 11px 'Plus Jakarta Sans', sans-serif";
  c.textAlign = "left";
  c.fillText(columnas[0].toUpperCase(), x0, y);
  c.textAlign = "right";
  columnas.slice(1).forEach((col, i) => c.fillText(col.toUpperCase(), x0 + anchoGrupo + anchoCol * (i + 1), y));
  y += 14;
  c.fillStyle = LINEA;
  c.fillRect(x0, y, ancho - 48, 1);
  const barras = anchos(t.filas);
  t.filas.forEach((f, i) => {
    const base = y + i * filaAlto;
    if (barras[i] !== null) {
      c.fillStyle = "rgba(30,94,255,0.10)";
      c.fillRect(x0, base + 8, (anchoGrupo - 12) * barras[i], filaAlto - 16);
    }
    c.textAlign = "left";
    c.font = "700 14px 'Plus Jakarta Sans', sans-serif";
    c.fillStyle = NAVY;
    c.fillText(f.grupo.length > 24 ? `${f.grupo.slice(0, 23)}…` : f.grupo, x0 + 6, base + 28);
    c.textAlign = "right";
    f.celdas.forEach((celda, j) => {
      const k = claseCelda(celda);
      c.font = `${k ? 700 : 600} 14px 'Plus Jakarta Sans', sans-serif`;
      c.fillStyle = k === "sube" ? AZUL : k === "baja" ? "#C0392B" : NAVY;
      c.fillText(celda, x0 + anchoGrupo + anchoCol * (j + 1), base + 28);
    });
    c.fillStyle = LINEA;
    c.fillRect(x0, base + filaAlto, ancho - 48, 1);
  });
  y += t.filas.length * filaAlto + 26;
  c.textAlign = "left";
  c.font = "500 12px 'Plus Jakarta Sans', sans-serif";
  c.fillStyle = PLATA;
  for (const linea of [t.nota, ...t.faltan].filter(Boolean)) {
    c.fillText(linea, x0, y);
    y += 22;
  }
  c.fillStyle = PLATA_CLARO;
  c.fillRect(0, alto - 4, ancho, 4);
  return new Promise((listo) => canvas.toBlob((b) => listo(b), "image/png"));
}

export function vistaComparativo(t) {
  const barras = anchos(t.filas);
  async function compartir() {
    try {
      await document.fonts?.ready;
      const blob = await dibujar(t);
      const archivo = new File([blob], nombreImagen(t.titulo), { type: "image/png" });
      const datos = { files: [archivo] };
      if (navigator.canShare?.(datos)) await navigator.share(datos);
      else window.open(URL.createObjectURL(blob), "_blank", "noopener");
    } catch (err) {
      if (err?.name !== "AbortError") aviso("No se pudo armar la imagen");
    }
  }
  return h("div", { class: "comparativo" },
    h("p", { class: "comparativo-titulo" }, t.titulo),
    h("div", { class: "comparativo-tabla", role: "table", "aria-label": t.titulo },
      h("div", { class: "comparativo-fila comparativo-encabezado", role: "row" },
        t.columnas.map((col) => h("span", { role: "columnheader" }, col))),
      t.filas.map((f, i) => {
        const fila = h("div", { class: "comparativo-fila", role: "row" },
          h("span", { class: "comparativo-grupo", role: "cell" }, f.grupo),
          f.celdas.map((celda) => h("span", { role: "cell", class: claseCelda(celda) }, celda)));
        // Por CSSOM (la CSP no deja estilos en línea): el ancho de la barra de fondo.
        fila.style.setProperty("--barra", `${barras[i] === null ? 0 : Math.round(barras[i] * 100)}%`);
        return fila;
      })),
    [t.nota, ...t.faltan].filter(Boolean).map((linea) => h("p", { class: "comparativo-nota" }, linea)),
    h("div", { class: "pregunta-entrega-botones" },
      h("button", { class: "boton", type: "button", onclick: compartir }, "Compartir como imagen")));
}
