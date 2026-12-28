// Acciones Plaud: la sección "Lo que te pidieron" del detalle (lógica en plaud-logica.js). Cada entregable se abre,
// se copia o se comparte con la hoja del sistema, y cada acción puede pasar a Pendientes. Nada sale solo.
import { pedir, SinConexion } from "./api.js";
import { h, aviso } from "./ui.js";
import { copiarTexto } from "./reenviar.js";
import { accionesDe, resumenAcciones, separarAcciones, resumenPrevistas } from "./plaud-logica.js";

/** Las secciones ("Listo para lanzar" y "Lo que te pidieron"), o null si la tarjeta no trae acciones. */
export function seccionAcciones(card, alCambiar = () => {}) {
  const { previstas, pedidos } = separarAcciones(accionesDe(card));
  if (!previstas.length && !pedidos.length) return null;
  const secciones = [];
  if (previstas.length) {
    secciones.push(h("section", { class: "panel detalle-seccion acciones-plaud previstas", "aria-label": "Listo para lanzar" },
      h("div", { class: "detalle-seccion-arriba" },
        h("h2", { class: "detalle-seccion-titulo" }, "Listo para lanzar"),
        h("span", { class: "detalle-seccion-nota" }, resumenPrevistas(previstas))),
      h("p", { class: "accion-intro" }, "Nadie te lo pidió, pero lo vas a necesitar: ya está preparado. Tú decides si sale."),
      previstas.map((a) => filaPrevista(a, card, alCambiar))));
  }
  if (pedidos.length) {
    secciones.push(h("section", { class: "panel detalle-seccion acciones-plaud", "aria-label": "Lo que te pidieron" },
      h("div", { class: "detalle-seccion-arriba" },
        h("h2", { class: "detalle-seccion-titulo" }, "Lo que te pidieron"),
        h("span", { class: "detalle-seccion-nota" }, resumenAcciones(pedidos))),
      pedidos.map((a) => filaAccion(a, card, alCambiar))));
  }
  return h("div", { class: "acciones-plaud-grupo" }, secciones);
}

/** Una acción prevista: lo que es, por qué, su entregable y "Lanzar" (la hoja de compartir; nada sale solo). */
function filaPrevista(a, card, alCambiar) {
  const lanzable = a.listo && (a.archivos.length || a.borrador);
  return h("article", { class: `accion prevista${a.hecho ? " hecha" : ""}` },
    h("div", { class: "accion-arriba" },
      h("p", { class: "accion-texto" }, a.texto),
      a.listo ? null : h("span", { class: "chip-accion falta" }, "Falta")),
    a.porQue ? h("p", { class: "accion-detalle" }, a.porQue) : null,
    a.detalle ? h("p", { class: "accion-detalle" }, a.detalle) : null,
    a.falta ? h("p", { class: "accion-falta" }, a.falta) : null,
    a.archivos.map((f) => h("div", { class: "accion-archivo" },
      h("span", { class: "accion-archivo-nombre" }, f.nombre),
      h("a", { class: "boton-chico", href: f.url, target: "_blank", rel: "noopener" }, "Abrir"))),
    a.borrador ? h("pre", { class: "accion-borrador" }, a.borrador) : null,
    h("div", { class: "accion-botones" },
      lanzable ? h("button", { class: "boton accion-lanzar", type: "button", onclick: () => compartir(a) }, "Lanzar") : null,
      a.borrador ? h("button", { class: "boton-chico", type: "button", onclick: () => copiar(a) }, "Copiar texto") : null,
      h("button", { class: "boton-chico", type: "button", onclick: (ev) => aPendientes(a, ev.currentTarget) }, "A Pendientes"),
      botonHecho(a, card, alCambiar)));
}

function filaAccion(a, card, alCambiar) {
  return h("article", { class: `accion${a.listo ? " lista" : ""}${a.hecho ? " hecha" : ""}` },
    h("div", { class: "accion-arriba" },
      h("p", { class: "accion-texto" }, a.texto),
      a.hecho ? h("span", { class: "chip-accion hecha" }, "✓ Hecho")
        : h("span", { class: `chip-accion ${a.listo ? "lista" : "falta"}` }, a.listo ? "Listo para revisar" : "Falta")),
    a.detalle ? h("p", { class: "accion-detalle" }, a.detalle) : null,
    a.falta ? h("p", { class: "accion-falta" }, a.falta) : null,
    a.archivos.map((f) => h("div", { class: "accion-archivo" },
      h("span", { class: "accion-archivo-nombre" }, f.nombre),
      h("a", { class: "boton-chico", href: f.url, target: "_blank", rel: "noopener" }, "Abrir"))),
    a.borrador ? h("pre", { class: "accion-borrador" }, a.borrador) : null,
    h("div", { class: "accion-botones" },
      a.borrador ? h("button", { class: "boton-chico", type: "button", onclick: () => copiar(a) }, "Copiar texto") : null,
      a.listo && (a.archivos.length || a.borrador) ? h("button", { class: "boton-chico", type: "button", onclick: () => compartir(a) }, "Compartir…") : null,
      h("button", { class: "boton-chico", type: "button", onclick: (ev) => aPendientes(a, ev.currentTarget) }, "A Pendientes"),
      botonHecho(a, card, alCambiar)));
}

/** "Hecho" palomea la acción (se guarda en el servidor, por su texto); ya hecha, "Deshacer". */
function botonHecho(a, card, alCambiar) {
  return h("button", {
    class: `boton-chico${a.hecho ? "" : " boton-hecho-chico"}`, type: "button",
    onclick: (ev) => palomearAccion(a, card, !a.hecho, ev.currentTarget, alCambiar),
  }, a.hecho ? "Deshacer" : "✓ Hecho");
}

async function palomearAccion(a, card, hecho, boton, alCambiar) {
  boton.disabled = true;
  try {
    const d = await pedir(`/cards/${encodeURIComponent(card.id)}`, { metodo: "PATCH", cuerpo: { accion: { texto: a.texto, hecho } } });
    alCambiar(d);
  } catch (err) {
    boton.disabled = false;
    aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : "No se pudo guardar");
  }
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
