// Rutas por hash: #/inicio (por defecto, 13-dic-2026), #/resumen (el de las 6:00), #/pendientes, #/recordatorios (los de iCloud), #/bandeja, #/tarjeta/<id>, #/reporte/<grupo>, #/correo, #/correo/<id del correo>, #/historial, #/estado, #/ajustes, #/financiero (Parámetros financieros), #/lideres, #/plaud y #/bonos (accesos rápidos del Inicio), #/oficina y #/oficina/<sucursal> (CHASEP Oficina), #/bloqueo y #/alta.
const SIMPLES = new Set(["inicio", "resumen", "pendientes", "recordatorios", "bandeja", "correo", "historial", "estado", "ajustes", "financiero", "lideres", "plaud", "bonos", "mis-avisos", "oficina", "bloqueo", "alta"]);

/** "#/tarjeta/abc" -> { nombre: "tarjeta", id: "abc" }. Lo desconocido cae en el inicio. */
export function analizar(hash) {
  const partes = String(hash ?? "").replace(/^#\/?/, "").split("/").filter(Boolean);
  const [nombre, id] = partes;
  if ((nombre === "tarjeta" || nombre === "reporte" || nombre === "correo" || nombre === "oficina") && id) {
    try { return { nombre, id: decodeURIComponent(id) }; } catch { /* id mal codificado */ }
  }
  if (SIMPLES.has(nombre)) return { nombre, id: null };
  return { nombre: "inicio", id: null };
}

export function ir(hash) {
  if (globalThis.location.hash === hash) globalThis.dispatchEvent(new HashChangeEvent("hashchange"));
  else globalThis.location.hash = hash;
}

/** Llama a `alCambiar(ruta)` ahora y en cada cambio de hash. */
export function iniciar(alCambiar) {
  const leer = () => alCambiar(analizar(globalThis.location.hash));
  globalThis.addEventListener("hashchange", leer);
  leer();
}

// El botón de buscar de la bandeja lleva a Historial con el foco en el texto; Historial lo consulta al montarse.
let focoBusqueda = false;
export function irABuscar() {
  focoBusqueda = true;
  ir("#/historial");
}
export function tomarFocoBusqueda() {
  const v = focoBusqueda;
  focoBusqueda = false;
  return v;
}

// La lista de donde se abrió la tarjeta (la bandeja o un reporte): el "Regresar" del detalle vuelve ahí.
let lista = { hash: "#/bandeja", etiqueta: "Bandeja" };
export const listaActual = () => lista;
export function fijarLista(hash, etiqueta) {
  lista = { hash, etiqueta };
}
