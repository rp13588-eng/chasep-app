// Hoja del Budget estilo Wallet (26-dic-2026): arriba del detalle de una tarjeta budget. Las imágenes van en pila
// (tocar pasa a la siguiente), luego el resumen de CHASEP con el ritmo, las alertas y el cambio contra el corte
// anterior (`GET /budget/corte?fecha=`), y los botones Dashboard, Explicación y PDF. El reenviar con ✓ sigue abajo.
import { pedir } from "./api.js";
import { h } from "./ui.js";
import { enlaceSeguro, visorArchivos } from "./logica.js";
import { textoPila, siguiente, fechaDeTarjeta, resumenCorte } from "./budget-hoja-logica.js";

export const esBudget = (card) => card?.tipo === "budget";

/**
 * La hoja de una tarjeta budget. `abrir(url)` abre un archivo; `alExplicacion()` lleva a "Qué cambió". Devuelve
 * `{ el, actualizar(card) }`: actualizar repinta la pila y los botones si cambiaron los archivos o el link.
 */
export function hojaBudget({ abrir, alExplicacion }) {
  let card = null;
  let i = 0;
  let clave = null;
  let fecha = null;
  const pila = h("div", { class: "wallet-pila" });
  const resumen = h("div", { class: "wallet-resumen", "aria-live": "polite" });
  const botones = h("div", { class: "wallet-botones" });
  const el = h("section", { class: "wallet", "aria-label": "Budget" }, pila, resumen, botones);

  function pintarPila() {
    const { imagenes } = visorArchivos(card);
    pila.hidden = !imagenes.length;
    if (!imagenes.length) return pila.replaceChildren();
    if (i >= imagenes.length) i = 0;
    const atras = imagenes.slice(1, 3).length;
    const frente = h("button", {
      class: "wallet-frente", type: "button",
      "aria-label": imagenes.length > 1 ? `Imagen ${i + 1} de ${imagenes.length}: toca para la siguiente` : "Abrir imagen",
      onclick: () => {
        if (imagenes.length < 2) return abrir(imagenes[0].url);
        i = siguiente(i, imagenes.length);
        pintarPila();
      },
    }, h("img", { src: imagenes[i].url, alt: imagenes[i].nombre }));
    pila.replaceChildren(...[
      h("div", { class: `wallet-cartas atras-${atras}` }, frente),
      imagenes.length > 1 ? h("div", { class: "wallet-pie-pila" },
        h("div", { class: "wallet-puntos", "aria-hidden": "true" }, imagenes.map((_, k) => h("i", { class: k === i ? "activo" : "" }))),
        h("span", {}, textoPila(i, imagenes.length)),
        h("button", { class: "boton-chico", type: "button", onclick: () => abrir(imagenes[i].url) }, "Ver grande")) : null].filter(Boolean));
  }

  function pintarBotones() {
    const link = enlaceSeguro(card.link);
    const pdf = (card.lista_archivos ?? []).find((a) => /\.pdf$/i.test(a.nombre));
    botones.replaceChildren(...[
      link ? h("a", { class: "wallet-boton", href: link, target: "_blank", rel: "noopener" }, "Dashboard") : null,
      h("button", { class: "wallet-boton", type: "button", onclick: alExplicacion }, "Explicación"),
      pdf ? h("button", { class: "wallet-boton", type: "button", onclick: () => abrir(pdf.url) }, "PDF") : null].filter(Boolean));
  }

  function pintarResumen(r) {
    if (!r) return resumen.replaceChildren();
    resumen.replaceChildren(h("div", {},
      h("div", { class: "wallet-cabeza" },
        h("p", { class: "w-etiqueta" }, `CHASEP · corte ${r.corte}`),
        r.estado ? h("span", { class: `wallet-estado ${r.estado.clase}` }, r.estado.texto) : null),
      h("p", { class: "wallet-pct" }, r.pct, h("small", {}, ` · ${r.compras} de ${r.meta}`)),
      r.ritmo ? h("p", { class: "w-nota" }, `Ritmo ${r.ritmo} de lo esperado (${r.esperado} del mes al día del corte)`) : null,
      r.alertas.map((a) => h("div", { class: `wallet-alerta ${a.clase}` }, h("b", {}, a.titulo), h("span", {}, a.nombres.join(" · ")))),
      r.cambios.length ? h("div", { class: "wallet-cambios" },
        h("p", { class: "w-etiqueta" }, `Cambio vs ${r.anterior}`),
        r.cambios.map((c) => h("div", { class: "wallet-cambio" }, h("span", {}, c.sub), h("b", { class: c.clase }, c.texto)))) : null));
  }

  async function cargarResumen() {
    try {
      pintarResumen(resumenCorte(await pedir(`/budget/corte?fecha=${encodeURIComponent(fecha)}`)));
    } catch {
      pintarResumen(null); // sin el resumen, la hoja sigue con la pila y los botones
    }
  }

  function actualizar(c) {
    card = c;
    const nueva = JSON.stringify([(c.lista_archivos ?? []).map((a) => a.url), c.link ?? null]);
    if (nueva !== clave) {
      clave = nueva;
      pintarPila();
      pintarBotones();
    }
    const f = fechaDeTarjeta(c);
    if (f && f !== fecha) {
      fecha = f;
      cargarResumen();
    }
  }

  return { el, actualizar };
}
