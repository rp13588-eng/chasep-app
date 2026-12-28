// Deslizar una fila de la Bandeja a la izquierda (28-dic-2026): abre un botón atrás ("Hecho" en un aviso, "Reenviado"
// en una tarjeta por reenviar) para marcarla sin abrirla. Vertical: scroll. Tocar fuera o deslizar a la derecha la cierra.
import { h } from "./ui.js";
import { pedir, SinConexion } from "./api.js";
import { aviso } from "./ui.js";
import { esPortal, esPrivado } from "./logica.js";
import { avisoDeshacer } from "./pendientes.js";

const ANCHO = 104;
const UMBRAL = 52;
let abierta = null;

/** Qué ofrece deslizar esta tarjeta: "Hecho", "Reenviado" o null (privada, del portal, ya hecha o reenviada). */
export function accionDeslizar(c) {
  if (!c || esPortal(c) || esPrivado(c) || c.cerrada) return null;
  if (c.estado === "aviso") return c.hecho_en ? null : "Hecho";
  if (c.estado === "por_reenviar" && (c.destinos ?? []).length) return "Reenviado";
  return null;
}

function cerrar() {
  if (!abierta) return;
  abierta.classList.remove("abierta");
  abierta.querySelector(".desliza-frente")?.style.removeProperty("transform");
  abierta = null;
}

if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => { if (abierta && !abierta.contains(e.target)) cerrar(); });
}

const emitir = (d) => globalThis.dispatchEvent(new CustomEvent("chasep:tarjeta", { detail: d }));

async function marcar(c, accion, fila) {
  const ruta = `/cards/${encodeURIComponent(c.id)}`;
  fila.classList.add("marcando");
  try {
    const d = await pedir(ruta, { metodo: "PATCH", cuerpo: accion === "Hecho" ? { hecho: true } : { todos: true } });
    emitir(d);
    if (accion === "Hecho") {
      avisoDeshacer("Hecho · salió de la bandeja", () => pedir(ruta, { metodo: "PATCH", cuerpo: { hecho: false } }).then(emitir, () => aviso("No se pudo deshacer")));
    } else {
      aviso("Marcado como reenviado");
    }
  } catch (err) {
    fila.classList.remove("marcando");
    cerrar();
    aviso(err instanceof SinConexion ? "Sin conexión: no se guardó" : "No se pudo guardar");
  }
}

/** Envuelve la fila `frente` (un <a class="fila">) con el botón de atrás, o la deja igual si no aplica. */
export function filaDeslizable(c, frente) {
  const accion = accionDeslizar(c);
  if (!accion) return frente;
  frente.classList.add("desliza-frente");
  const fila = h("div", { class: "fila-desliza" },
    h("button", {
      class: `desliza-accion${accion === "Hecho" ? " hecho" : ""}`, type: "button", tabindex: "-1",
      "aria-label": `${accion}: ${c.titulo}`, onclick: () => marcar(c, accion, fila),
    }, accion === "Hecho" ? "✓ Hecho" : "✓ Reenviado"),
    frente);
  let inicio = null;
  let movida = false;
  let dx = 0;
  const base = () => (fila.classList.contains("abierta") ? -ANCHO : 0);
  frente.addEventListener("dragstart", (e) => e.preventDefault());
  frente.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (abierta && abierta !== fila) cerrar();
    inicio = { x: e.clientX, y: e.clientY, id: e.pointerId, desde: base() };
    movida = false;
    dx = 0;
  });
  frente.addEventListener("pointermove", (e) => {
    if (!inicio || e.pointerId !== inicio.id) return;
    const x = e.clientX - inicio.x;
    if (!movida) {
      if (Math.abs(e.clientY - inicio.y) > 10 && Math.abs(e.clientY - inicio.y) > Math.abs(x)) { inicio = null; return; }
      if (Math.abs(x) < 10) return;
      movida = true;
      fila.classList.add("deslizando");
      try { frente.setPointerCapture?.(e.pointerId); } catch { /* eventos simulados: sin captura */ }
    }
    dx = Math.min(0, Math.max(-ANCHO - 24, inicio.desde + x));
    frente.style.setProperty("transform", `translateX(${dx}px)`);
  });
  const soltar = () => {
    if (!inicio) return;
    inicio = null;
    fila.classList.remove("deslizando");
    if (!movida) return;
    if (dx <= -UMBRAL) {
      fila.classList.add("abierta");
      frente.style.setProperty("transform", `translateX(${-ANCHO}px)`);
      abierta = fila;
    } else {
      fila.classList.remove("abierta");
      frente.style.removeProperty("transform");
      if (abierta === fila) abierta = null;
    }
  };
  frente.addEventListener("pointerup", soltar);
  frente.addEventListener("pointercancel", () => { movida = false; soltar(); });
  // Un deslizado no es un toque: no abre la tarjeta. Tocar una fila abierta solo la cierra.
  frente.addEventListener("click", (e) => {
    if (movida) { e.preventDefault(); e.stopPropagation(); movida = false; return; }
    if (fila.classList.contains("abierta")) { e.preventDefault(); e.stopPropagation(); cerrar(); }
  }, true);
  return fila;
}
