// "Entrar al portal": al volver a la app después de tocarlo, un cuadro dice qué hizo la Mac mini (Chrome al frente,
// corte arrancado o lo que falló) y se actualiza solo mientras algo siga en espera. Ajustes › Portal Hycite usa
// `panelEstadoPortal` para la última vez. Si algo falla, el Worker además manda un push (`portal-vigia.ts`).
import { pedir } from "./api.js";
import { h } from "./ui.js";
import { CADA_MS, CLAVE_PORTAL, MARCA, debeVigilar, horaOrden, nivelPortal } from "./portal-logica.js";

let temporizador = null;
let cerradoEn = null;   // el pedido cuyo cuadro ya se cerró a mano: no vuelve a salir

const guardado = () => { try { return localStorage.getItem(CLAVE_PORTAL); } catch { return null; } };
const olvidar = () => { try { localStorage.removeItem(CLAVE_PORTAL); } catch { /* sin localStorage */ } };

function renglones(lineas) {
  return h("ul", { class: "portal-lineas" },
    ...lineas.map((l) => h("li", { class: `portal-linea portal-${l.nivel}` },
      h("span", { class: "portal-marca", "aria-hidden": "true" }, MARCA[l.nivel] ?? ""), h("span", {}, l.texto))));
}

function quitarCuadro() {
  document.querySelector(".aviso-portal")?.remove();
}

function pintarCuadro(estado) {
  quitarCuadro();
  const cerrar = h("button", { class: "aviso-portal-cerrar", type: "button", "aria-label": "Cerrar" }, "✕");
  cerrar.addEventListener("click", () => {
    cerradoEn = estado.pedido;
    clearTimeout(temporizador);
    quitarCuadro();
  });
  document.body.append(h("div", { class: `aviso-portal aviso-portal-${nivelPortal(estado.lineas)}`, role: "status" },
    h("div", { class: "aviso-portal-cabeza" }, h("b", {}, "Entrar al portal"), cerrar),
    renglones(estado.lineas)));
}

/** Pregunta y pinta; si algo sigue en espera, vuelve a preguntar en 5 s (solo con la app a la vista). */
async function mirar() {
  clearTimeout(temporizador);
  if (document.hidden || !debeVigilar(guardado(), Date.now())) return;
  let estado;
  try {
    estado = await pedir("/portal/estado");
  } catch {
    temporizador = setTimeout(mirar, CADA_MS);  // sin red: se reintenta
    return;
  }
  if (!estado?.pedido || estado.pedido === cerradoEn || !estado.lineas?.length) return;
  pintarCuadro(estado);
  if (estado.pendiente) temporizador = setTimeout(mirar, CADA_MS);
  else olvidar();  // todo contestado: ya no se vigila; el cuadro queda hasta que lo cierre
}

/** Una vez al arrancar la app: mira ahora y cada vez que vuelve a la vista. */
export function vigilarPortal() {
  document.addEventListener("visibilitychange", () => { if (!document.hidden) mirar(); });
  mirar();
}

/** Para Ajustes › Portal Hycite: la última orden y qué pasó. Se llena solo; sin datos queda vacío. */
export function panelEstadoPortal() {
  const caja = h("div", { class: "portal-ultima", "aria-live": "polite" });
  pedir("/portal/estado").then((estado) => {
    if (!estado?.pedido) return;
    caja.append(h("p", { class: "portal-ultima-hora" }, `Última vez: ${horaOrden(estado.pedido, Date.now())}`),
      renglones(estado.lineas ?? []));
  }).catch(() => {});
  return caja;
}
