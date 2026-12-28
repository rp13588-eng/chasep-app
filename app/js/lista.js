// Piezas compartidas por la Bandeja y el Historial: lista por día, filas, "Cargar más" y mensajes.
// No importa la red ni las demás vistas: solo arma nodos con los datos que recibe.
import {
  agruparPorDia, progresoDestinos, textoDestinos, textoHora, textoFecha, nombreTipo, cambioTrasReenvio, esPortal, marcasAMano, textoAMano,
  textoCuentaGrupo, textoMarcaGrupo,
} from "./logica.js";
import { h, icono, cifras } from "./ui.js";

export const TRAZOS_LISTA = {
  campana: ["M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z", "M10 20a2 2 0 0 0 4 0"],
  documento: ["M7 3h7l5 5v13H7z", "M14 3v5h5"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  flecha: ["M9 6l6 6-6 6"],
};

export const rutaTarjeta = (id) => `#/tarjeta/${encodeURIComponent(id)}`;
/** Un reporte: el id de su tipo (solo sus tarjetas) o el nombre de un grupo de varios tipos (un botón por tipo). */
export const rutaReporte = (clave) => `#/reporte/${encodeURIComponent(clave)}`;

/**
 * El botón de un reporte (bandeja y grupos): nombre, cuántas tarjetas, la última y, si hay, cuántas por reenviar o
 * nuevas. `g`: { nombre, n, nuevos, por_reenviar, ultima }; `href`: a dónde lleva.
 */
export function botonReporte(g, ahora, href) {
  const marca = textoMarcaGrupo(g);
  return h("a", { class: "boton-grupo", href },
    h("span", { class: "boton-grupo-arriba" },
      h("span", { class: "boton-grupo-nombre" }, g.nombre),
      icono(TRAZOS_LISTA.flecha, 16)),
    h("span", { class: "boton-grupo-cuenta" }, textoCuentaGrupo(g, ahora)),
    g.ultima ? h("span", { class: "boton-grupo-ultima" }, g.ultima.titulo) : null,
    marca ? h("span", { class: `boton-grupo-marca${g.por_reenviar > 0 ? " marca-pendiente" : ""}` },
      h("span", { class: "punto", "aria-hidden": "true" }), marca) : null);
}

/** La pastilla "Cambió después de reenviar" (sin aria-hidden: el texto lo leen los lectores de pantalla). */
export const etiquetaCambio = () => h("span", { class: "etiqueta-cambio" }, "Cambió después de reenviar");

/** Bloque de la bandeja con las tarjetas por reenviar que cambiaron. Sin `cambiadas` (o vacío) no hay bloque. */
export function avisoCambiadas(cambiadas, ahora = new Date()) {
  if (!Array.isArray(cambiadas) || !cambiadas.length) return null;
  // El h2 ya da el nombre a la sección: sin aria-label repetido.
  return h("section", { class: "aviso-cambiadas" },
    h("h2", { class: "aviso-cambiadas-titulo" }, "Cambiaron después de reenviarse"),
    h("ul", { class: "aviso-cambiadas-lista" }, cambiadas.map((c) =>
      h("li", {},
        h("a", { href: rutaTarjeta(c.id) }, c.titulo),
        h("span", { class: "aviso-cambiadas-hora" }, ` · ${textoFecha(c.cambio_tras_reenvio, ahora)}`)))));
}

export function miniatura(c, tamano) {
  return h("img", { class: `mini mini-${tamano}`, src: c.miniatura, alt: "", loading: "lazy", width: tamano, height: tamano });
}

/** Lista por día (diseño B): la Bandeja en modo lista y el Historial. */
export function listaPorDia(cards, { tipos = null, ahora = new Date(), envolver = null } = {}) {
  return h("div", { class: "lista" }, agruparPorDia(cards, ahora).map((g) =>
    h("section", { class: "grupo-dia" },
      h("h2", { class: "grupo-titulo" }, g.etiqueta),
      // `envolver` (la Bandeja, 28-dic-2026: deslizar.js) puede envolver cada fila, p. ej. para deslizarla.
      g.cards.map((c) => (envolver ? envolver(c, filaLista(c, tipos)) : filaLista(c, tipos))))));
}

function filaLista(c, tipos) {
  const p = progresoDestinos(c);
  const parcial = p.hechos > 0 && p.hechos < p.total ? p.texto : "";
  // Ya reenviada: si algún destino se marcó a mano ("Marcar como enviado"), el Historial lo dice. Va primero:
  // el renglón se corta a una línea y los nombres de los grupos son largos.
  const aMano = c.estado === "reenviada" && !esPortal(c) ? textoAMano(c) : "";
  const sub = [aMano, parcial, textoDestinos(c, "Para")].filter(Boolean).join(" · ");
  const pendiente = c.estado === "por_reenviar";
  return h("a", { class: `fila${pendiente ? " pendiente" : ""}${c.roja ? " roja" : ""}`, href: rutaTarjeta(c.id), "data-id": c.id },
    c.miniatura ? miniatura(c, 48)
      : h("span", { class: "mini mini-48 mini-icono", "aria-hidden": "true" }, icono(c.estado === "aviso" ? TRAZOS_LISTA.campana : TRAZOS_LISTA.documento)),
    h("span", { class: "fila-textos" },
      // El punto de nuevo, junto al tipo como en el mosaico (el del lado es "por reenviar").
      h("span", { class: "fila-arriba" },
        h("span", { class: "tipo" }, nombreTipo(c.tipo, tipos)),
        c.nuevo ? [h("span", { class: "punto" }), h("span", { class: "sr" }, "Nuevo")] : null),
      h("span", { class: "fila-titulo" }, c.titulo),
      cambioTrasReenvio(c) ? etiquetaCambio() : null,
      sub ? h("span", { class: "fila-sub" }, sub) : null,
      c.kpi ? h("span", { class: "fila-kpi" }, cifras(c.kpi)) : null,
      c.cerrada ? h("span", { class: "fila-kpi" }, "🔒 Con contraseña") : null,
      // Un aviso sin kpi: el Worker manda las primeras líneas de su pie, para leerlo sin abrir la tarjeta.
      c.resumen ? h("span", { class: "resumen-aviso" }, c.resumen) : null),
    h("span", { class: "fila-lado" },
      h("span", { class: "fila-hora" }, textoHora(c.fecha)),
      c.estado === "reenviada" ? [h("span", { class: "verde" }, icono(TRAZOS_LISTA.check, 16)), h("span", { class: "sr" }, esPortal(c) ? "Hecha" : marcasAMano(c).todas ? "Marcado a mano" : "Reenviado")] : null,
      pendiente ? [h("span", { class: "punto" }), h("span", { class: "sr" },
        esPortal(c) ? (c.roja ? "Atrasada, pendiente" : "Pendiente") : c.roja ? "Atrasada, por reenviar" : "Por reenviar")] : null));
}

/** "Cargar más": desactivado y con "Cargando…" mientras pide la página siguiente. */
export function botonCargarMas({ cargando, alPulsar }) {
  return h("button", { class: "boton-mas", type: "button", disabled: cargando, onclick: alPulsar },
    cargando ? "Cargando…" : "Cargar más");
}

/** Panel con un mensaje (vacío, cargando, error) y, si hay `alReintentar`, el botón Reintentar. */
export function mensajePanel(texto, { alReintentar = null } = {}) {
  return h("div", { class: "panel panel-mensaje" },
    h("p", { class: "texto-suave" }, texto),
    alReintentar ? h("button", { class: "boton", type: "button", onclick: alReintentar }, "Reintentar") : null);
}

/** Panel de carga: barras grises que laten (sin animación si el sistema pide menos movimiento).
 *  Los lectores de pantalla oyen "Cargando…". */
export function esqueleto(filas = 3) {
  const n = Math.max(1, Math.floor(Number(filas)) || 1);
  return h("div", { class: "panel esqueleto" },
    h("span", { class: "solo-lectores", role: "status" }, "Cargando…"),
    Array.from({ length: n }, () => h("div", { class: "esqueleto-barra", "aria-hidden": "true" })));
}
