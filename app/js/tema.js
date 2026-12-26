// Modo claro / oscuro (14-dic-2026): Ajustes › Apariencia guarda la preferencia en este equipo (localStorage).
// "auto" sigue al sistema (prefers-color-scheme) y cambia al instante cuando el sistema cambia.
// js/tema-temprano.js (script clásico en <head>) pone data-tema antes del primer pintado; después app.js llama a
// `aplicarTema()`, que manda desde ahí. app.css trae la paleta de `:root[data-tema="oscuro"]`.
// Sin DOM al importar: los tests lo cargan en Node.

export const CLAVE_TEMA = "chasep.tema";
export const OPCIONES_TEMA = [["auto", "Automático"], ["claro", "Claro"], ["oscuro", "Oscuro"]];
const VALIDOS = new Set(OPCIONES_TEMA.map(([v]) => v));
// La barra de estado del sistema (meta theme-color) va del color de --fondo de cada tema (app.css).
export const COLOR_BARRA = { claro: "#E9EDF3", oscuro: "#0A1A3F" };
const CONSULTA_OSCURO = "(prefers-color-scheme: dark)";

const almacenPorDefecto = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** "auto" | "claro" | "oscuro". Un valor raro, vacío o un almacén que lanza cuentan como "auto". */
export function leerTema(almacen = almacenPorDefecto()) {
  try {
    const v = almacen?.getItem(CLAVE_TEMA);
    return VALIDOS.has(v) ? v : "auto";
  } catch {
    return "auto";
  }
}

/** Guarda la preferencia (un valor raro se guarda como "auto"). Si el almacén falla, no pasa nada. */
export function guardarTema(valor, almacen = almacenPorDefecto()) {
  try { almacen?.setItem(CLAVE_TEMA, VALIDOS.has(valor) ? valor : "auto"); } catch { /* Safari privado o cuota llena */ }
}

/** El tema que se pinta: la preferencia fija o, en "auto" (o un valor raro), el del sistema. */
export function temaEfectivo(pref, prefiereOscuro) {
  if (pref === "claro" || pref === "oscuro") return pref;
  return prefiereOscuro ? "oscuro" : "claro";
}

// El oyente del sistema mientras la preferencia es "auto"; se quita antes de poner otro (no se apilan).
let oyente = null; // { mql, fn }

function pintar(doc, tema) {
  doc.documentElement.setAttribute("data-tema", tema);
  // Todas: index.html trae una de media oscura (para la carga) y la de siempre; la elección gana en las dos.
  for (const meta of doc.querySelectorAll?.('meta[name="theme-color"]') ?? []) meta.setAttribute("content", COLOR_BARRA[tema]);
}

/**
 * Pone `data-tema` en <html> con el tema efectivo y el color de la barra del sistema. Con "auto" escucha
 * al sistema; con claro u oscuro deja de escucharlo. Devuelve el tema efectivo.
 */
export function aplicarTema(doc = document, win = window) {
  let almacen = null;
  try { almacen = win.localStorage; } catch { /* sin almacén: auto */ }
  const pref = leerTema(almacen);
  const mql = typeof win.matchMedia === "function" ? win.matchMedia(CONSULTA_OSCURO) : null;
  if (oyente) {
    oyente.mql.removeEventListener("change", oyente.fn);
    oyente = null;
  }
  if (pref === "auto" && mql) {
    const fn = (e) => pintar(doc, temaEfectivo("auto", e.matches));
    mql.addEventListener("change", fn);
    oyente = { mql, fn };
  }
  const tema = temaEfectivo(pref, Boolean(mql?.matches));
  pintar(doc, tema);
  return tema;
}
