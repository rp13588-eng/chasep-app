// Ayudantes de DOM. El texto de datos siempre entra como nodo de texto: nunca innerHTML.

/** h("div", { class: "x", onclick: fn }, "texto", otroNodo) */
export function h(etiqueta, atributos, ...hijos) {
  const el = document.createElement(etiqueta);
  for (const [k, v] of Object.entries(atributos ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "style") throw new Error("Sin estilos en línea: usa clases (CSP style-src 'self')");
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const hijo of hijos.flat(Infinity)) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    el.append(hijo instanceof Node ? hijo : document.createTextNode(String(hijo)));
  }
  return el;
}

let temporizador = null;
/** Aviso corto abajo de la pantalla; se quita solo. */
export function aviso(texto) {
  document.querySelector(".aviso")?.remove();
  clearTimeout(temporizador);
  const el = h("div", { class: "aviso", role: "status" }, texto);
  document.body.append(el);
  temporizador = setTimeout(() => el.remove(), 3500);
}

/** El texto de un error para ella. */
export function textoError(e) {
  if (e?.name === "SinConexion") return "Sin conexión, intenta de nuevo";
  if (e?.estado === 409 && e.cuerpo?.error === "aprobada") return "Alejandro ya aprobó esta quincena: ya no se puede cambiar";
  if (e?.estado === 409) return "No se pudo: alguien la cambió. Vuelve a abrirla.";
  if (e?.estado === 400) return "Revisa los datos";
  return "Algo salió mal, intenta de nuevo";
}

/** Hoja que sube desde abajo, con velo. Devuelve la función para cerrarla. */
export function hoja(titulo, ...contenido) {
  const velo = h("div", { class: "velo" });
  const cerrar = () => { velo.remove(); el.remove(); };
  velo.addEventListener("click", cerrar);
  const el = h("div", { class: "hoja", role: "dialog", "aria-label": titulo }, h("h4", null, titulo), contenido);
  document.body.append(velo, el);
  el.querySelector("input, select, textarea")?.focus();
  return cerrar;
}

/** Campo con etiqueta. */
export const campo = (etiqueta, control) => h("label", { class: "campo" }, h("small", null, etiqueta), control);

export const icono = {
  quincena: "M4 5h16v14H4zM4 9h16M9 5V3M15 5V3",
  gastos: "M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  distribuidores: "M3 21V9l9-6 9 6v12M9 21v-6h6v6",
  catalogo: "M4 6h16M4 12h16M4 18h10",
};
export function svgIcono(d) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  for (const [k, v] of Object.entries({ width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", d);
  svg.append(p);
  return svg;
}

/** Reemplaza la pantalla. Acepta listas y omite null/false (replaceChildren los pintaría como texto). */
export function pintar(...hijos) {
  document.getElementById("principal").replaceChildren(...hijos.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false));
}
