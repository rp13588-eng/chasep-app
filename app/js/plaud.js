// Acciones Plaud: la sección "Lo que te pidieron" del detalle (lógica en plaud-logica.js). Cada entregable se abre,
// se copia o se comparte con la hoja del sistema, y cada acción puede pasar a Pendientes. Nada sale solo.
import { pedir, SinConexion } from "./api.js";
import { h, aviso } from "./ui.js";
import { copiarTexto } from "./reenviar.js";
import { accionesDe, resumenAcciones } from "./plaud-logica.js";

/** La sección, o null si la tarjeta no trae acciones. */
export function seccionAcciones(card) {
  const acciones = accionesDe(card);
  if (!acciones.length) return null;
  return h("section", { class: "panel detalle-seccion acciones-plaud", "aria-label": "Lo que te pidieron" },
    h("div", { class: "detalle-seccion-arriba" },
      h("h2", { class: "detalle-seccion-titulo" }, "Lo que te pidieron"),
      h("span", { class: "detalle-seccion-nota" }, resumenAcciones(acciones))),
    acciones.map(filaAccion));
}

function filaAccion(a) {
  return h("article", { class: `accion${a.listo ? " lista" : ""}` },
    h("div", { class: "accion-arriba" },
      h("p", { class: "accion-texto" }, a.texto),
      h("span", { class: `chip-accion ${a.listo ? "lista" : "falta"}` }, a.listo ? "Listo para revisar" : "Falta")),
    a.detalle ? h("p", { class: "accion-detalle" }, a.detalle) : null,
    a.falta ? h("p", { class: "accion-falta" }, a.falta) : null,
    a.archivos.map((f) => h("div", { class: "accion-archivo" },
      h("span", { class: "accion-archivo-nombre" }, f.nombre),
      h("a", { class: "boton-chico", href: f.url, target: "_blank", rel: "noopener" }, "Abrir"))),
    a.borrador ? h("pre", { class: "accion-borrador" }, a.borrador) : null,
    h("div", { class: "accion-botones" },
      a.borrador ? h("button", { class: "boton-chico", type: "button", onclick: () => copiar(a) }, "Copiar texto") : null,
      a.listo && (a.archivos.length || a.borrador) ? h("button", { class: "boton-chico", type: "button", onclick: () => compartir(a) }, "Compartir…") : null,
      h("button", { class: "boton-chico", type: "button", onclick: (ev) => aPendientes(a, ev.currentTarget) }, "A Pendientes")));
}

function copiar(a) {
  copiarTexto(a.borrador).then((ok) => aviso(ok ? "Texto copiado" : "No se pudo copiar"));
}

/** La hoja de compartir del sistema con los archivos del entregable y su texto: Alejandro elige a quién, o cancela. */
async function compartir(a) {
  try {
    const files = await Promise.all(a.archivos.map(async (f) => {
      const blob = await (await fetch(f.url)).blob();
      return new File([blob], f.nombre, { type: f.mime || blob.type });
    }));
    const datos = { files, ...(a.borrador ? { text: a.borrador } : {}) };
    if (!navigator.share || (files.length && !navigator.canShare?.({ files }))) {
      if (a.borrador) copiar(a);
      if (a.archivos[0]) window.open(a.archivos[0].url, "_blank", "noopener");
      return;
    }
    await navigator.share(datos);
  } catch (err) {
    if (err?.name !== "AbortError") aviso("No se pudo abrir la hoja de compartir");
  }
}

async function aPendientes(a, boton) {
  boton.disabled = true;
  try {
    await pedir("/pendientes", { metodo: "POST", cuerpo: { texto: a.texto.slice(0, 200), ...(a.fecha ? { fecha_limite: a.fecha } : {}) } });
    boton.textContent = "En Pendientes ✓";
  } catch (err) {
    boton.disabled = false;
    aviso(err instanceof SinConexion ? "Sin conexión: no se agregó" : "No se pudo agregar a Pendientes");
  }
}
