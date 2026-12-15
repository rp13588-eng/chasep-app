// CHASEP Oficina: entrada y rutas. #/ quincena · #/nomina · #/gastos · #/distribuidores · #/catalogo
import { cerrarSesion, equipo, guardarSucursal, pedir, sucursal, token } from "./api.js";
import { pantallaAlta, pantallaPin } from "./entrar.js";
import { pantallaCatalogo } from "./catalogo.js";
import { pantallaDistribuidores } from "./distribuidores.js";
import { pantallaGastos } from "./gastos.js";
import { pantallaNomina, pantallaQuincena } from "./quincena.js";
import { h, icono, svgIcono } from "./ui.js";

const RUTAS = {
  "#/": pantallaQuincena,
  "#/nomina": pantallaNomina,
  "#/gastos": pantallaGastos,
  "#/distribuidores": pantallaDistribuidores,
  "#/catalogo": pantallaCatalogo,
};
const PESTANAS = [["#/", "Quincena", icono.quincena], ["#/gastos", "Gastos", icono.gastos], ["#/distribuidores", "Distribuidores", icono.distribuidores], ["#/catalogo", "Catálogo", icono.catalogo]];

const barra = document.getElementById("barra");
const tira = document.getElementById("sucursales");

// Las sucursales de este equipo, una vez por sesión. Con más de una, arriba va el selector.
let sucursales = null;
async function pintarSucursales() {
  if (!sucursales) {
    try { sucursales = (await pedir("/oficina/sucursales")).sucursales; } catch { return; }
  }
  tira.hidden = sucursales.length < 2;
  if (tira.hidden) return;
  const actual = sucursal() ?? sucursales[0].id;
  tira.replaceChildren(...sucursales.map((x) => h("button", {
    type: "button", class: "chip", "aria-pressed": String(x.id === actual),
    onclick: () => { if (x.id !== actual) { guardarSucursal(x.id); mostrar(); } },
  }, x.nombre)));
}
function pintarBarra(ruta) {
  barra.hidden = false;
  barra.replaceChildren(...PESTANAS.map(([r, t, d]) => h("a", { href: r, "aria-current": (ruta === r || (r === "#/" && ruta === "#/nomina")) ? "page" : null }, svgIcono(d), t)));
}

function mostrar() {
  if (!equipo()) { barra.hidden = true; tira.hidden = true; return pantallaAlta(mostrar); }
  if (!token()) { barra.hidden = true; tira.hidden = true; sucursales = null; return pantallaPin(mostrar); }
  pintarSucursales();
  const ruta = RUTAS[location.hash] ? location.hash : "#/";
  pintarBarra(ruta);
  document.querySelectorAll(".hoja, .velo").forEach((x) => x.remove());
  window.scrollTo(0, 0);
  RUTAS[ruta]();
}

addEventListener("hashchange", mostrar);
addEventListener("oficina:bloquear", () => { cerrarSesion(); mostrar(); });
addEventListener("oficina:sucursal", () => { sucursales = null; mostrar(); });
addEventListener("oficina:sucursales", () => { sucursales = null; mostrar(); });
// Tras 15 min en segundo plano vuelve a pedir el PIN (la sesión del Worker dura 12 h).
let ocultaDesde = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) ocultaDesde = Date.now();
  else if (ocultaDesde && Date.now() - ocultaDesde > 15 * 60_000 && token()) { cerrarSesion(); mostrar(); }
});
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.tipo === "abrir") location.hash = e.data.url.replace(/^.*#/, "#"); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
mostrar();
