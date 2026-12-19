// "Entrar al portal": lo que la Mac mini contestó a la última orden (19-dic-2026; `GET /portal/estado`). El Worker
// ya manda cada renglón en palabras; aquí solo se decide cuándo mirarlo y cómo resumirlo. Sin DOM: se prueba con node.
import { ZONA } from "./config.js";

/** Hora (ms) del último toque de "Entrar al portal" en este equipo. */
export const CLAVE_PORTAL = "chasep.portal-pedido";
/** Después de tocarlo, la app mira el resultado mientras no pasen 20 min. */
export const VIGILAR_APP_MS = 20 * 60_000;
/** Mientras algo sigue en espera, se vuelve a preguntar cada 5 s. */
export const CADA_MS = 5000;

/** Lo llama `pedirPortal` al tocar el botón: desde ahí la app vigila lo que conteste la Mac. */
export function anotarToquePortal(ahoraMs = Date.now()) {
  try { globalThis.localStorage?.setItem(CLAVE_PORTAL, String(ahoraMs)); } catch { /* sin localStorage: no se vigila */ }
}

/** ¿Hay un toque reciente que vigilar? `guardado`: lo de localStorage (texto con los ms), o null. */
export function debeVigilar(guardado, ahoraMs) {
  const t = Number(guardado);
  return Boolean(guardado) && Number.isFinite(t) && ahoraMs - t >= 0 && ahoraMs - t < VIGILAR_APP_MS;
}

/** El nivel de todo: falla si algún renglón falla, espera si alguno espera, ok si no. */
export function nivelPortal(lineas) {
  const ls = Array.isArray(lineas) ? lineas : [];
  if (ls.some((l) => l?.nivel === "falla")) return "falla";
  if (ls.some((l) => l?.nivel === "espera")) return "espera";
  return ls.length ? "ok" : "nada";
}

/** La marca de cada renglón. */
export const MARCA = { ok: "✓", espera: "…", falla: "⚠️" };

/** "hoy 10:42" o "14 dic 10:42" (hora de CDMX). */
export function horaOrden(iso, ahoraMs) {
  const t = Date.parse(iso ?? "");
  if (!Number.isFinite(t)) return "";
  const dia = (ms) => new Date(ms).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: ZONA });
  const hora = new Date(t).toLocaleTimeString("es-MX", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: ZONA });
  return `${dia(t) === dia(ahoraMs) ? "hoy" : dia(t).replace(".", "")} ${hora}`;
}
