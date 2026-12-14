// Ayudantes de DOM. El texto de datos siempre entra como nodo de texto: nunca innerHTML.
import { tramosCifras } from "./logica.js";
const SVG_NS = "http://www.w3.org/2000/svg";

/** Un texto con sus cifras en color (tramosCifras): nodos para meter en h(). */
export function cifras(texto) {
  return tramosCifras(texto).map((t) => (t.tono ? h("span", { class: `cifra cifra-${t.tono}` }, t.texto) : t.texto));
}

/** h("div", { class: "x", onclick: fn, "aria-label": "…" }, "texto", otroNodo) */
export function h(etiqueta, atributos, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style") throw new Error("Sin estilos en línea: usa clases (CSP style-src 'self')");
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  agregar(el, hijos);
  return el;
}

/** Aplana listas de cualquier hondura (un flatMap olvidado no debe pintar "[object HTMLSpanElement]"). */
export const aplanar = (hijos) => hijos.flat(Infinity);

function agregar(el, hijos) {
  for (const hijo of aplanar(hijos)) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
}

/** Ícono de trazo (viewBox 24) a partir de los atributos `d` de sus trazos. */
export function icono(trazos, tamano = 22) {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({
    width: tamano, height: tamano, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
  })) svg.setAttribute(k, v);
  for (const d of trazos) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}

let temporizador = null;

/** Aviso corto abajo de la pantalla; se quita solo. */
export function aviso(texto) {
  document.querySelector(".aviso")?.remove();
  clearTimeout(temporizador);
  const el = h("div", { class: "aviso", role: "status" }, texto);
  document.body.append(el);
  temporizador = setTimeout(() => el.remove(), 3000);
}
