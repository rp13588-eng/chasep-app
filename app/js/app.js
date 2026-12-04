import { obtener } from "./sesion.js";
import { h, icono } from "./ui.js";
import { iniciar, ir } from "./rutas.js";

const PESTANAS = [
  { ruta: "bandeja", etiqueta: "Bandeja", trazos: ["M3 13l3-8h12l3 8", "M3 13v6h18v-6h-5l-2 3h-4l-2-3z"] },
  { ruta: "historial", etiqueta: "Historial", trazos: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", "M12 7v5l3 2"] },
  { ruta: "ajustes", etiqueta: "Ajustes", trazos: ["M4 7h9M17 7h3M4 17h3M11 17h9", "M15 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z", "M9 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"] },
];

const TITULOS = {
  bandeja: "Bandeja",
  tarjeta: "Tarjeta",
  historial: "Historial",
  ajustes: "Ajustes",
  bloqueo: "Desbloquear",
  alta: "Alta de este equipo",
};

const principal = document.querySelector("#principal");
const barra = document.querySelector("#barra");

// Las demás tareas (7.2 a 7.5) reemplazan estas vistas; por ahora cada ruta es un marcador.
function vistaMarcador(ruta) {
  return h("section", { class: "vista" },
    h("header", { class: "encabezado" },
      h("span", { class: "marca" }, "CHASEP REPORTES"),
      h("h1", { class: "titulo" }, TITULOS[ruta.nombre])),
    h("div", { class: "panel" }, h("p", { class: "texto-suave" }, "En construcción")));
}

function dibujarBarra(ruta) {
  barra.replaceChildren(...PESTANAS.map((p) =>
    h("a", { href: `#/${p.ruta}`, "aria-current": p.ruta === (ruta.nombre === "tarjeta" ? "bandeja" : ruta.nombre) ? "page" : null },
      icono(p.trazos), p.etiqueta)));
}

function mostrar(ruta) {
  const publica = ruta.nombre === "bloqueo" || ruta.nombre === "alta";
  if (!publica && !obtener()) return ir("#/bloqueo");
  document.title = `${TITULOS[ruta.nombre]} · CHASEP Reportes`;
  principal.replaceChildren(vistaMarcador(ruta));
  barra.hidden = publica;
  if (!publica) dibujarBarra(ruta);
  window.scrollTo(0, 0);
}

globalThis.addEventListener("chasep:bloquear", () => ir("#/bloqueo"));

iniciar(mostrar);

if ("serviceWorker" in navigator) {
  const habiaControlador = Boolean(navigator.serviceWorker.controller);
  let recargado = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // La primera instalación también reclama la página: solo se recarga al actualizar una versión.
    if (!habiaControlador || recargado) return;
    recargado = true;
    location.reload();
  });
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
