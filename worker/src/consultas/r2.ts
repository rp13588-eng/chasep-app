// Lectura de los JSON de R2 (historico/*.json) para las consultas de Pregúntale, una sola vez por pregunta, y el formato común
// de las tablas de HyCite, Icebreakers y Radiografía. Solo lectura.
import { calcularIcebreakers, URL_ICEBREAKERS } from "../encabezados";
import { dinero } from "../historico";

/** Lo ya leído en esta pregunta: nombre → promesa del JSON (o null). Dos consultas con el mismo cache leen R2 una sola vez. */
export type CacheR2 = Map<string, Promise<unknown>>;
export type NombreR2 = "crecimiento" | "icebreakers" | "radiografia";

async function deR2(env: Cloudflare.Env, nombre: NombreR2): Promise<any | null> {
  try {
    const obj = await env.ARCHIVOS.get(`historico/${nombre}.json`);
    return obj ? JSON.parse(await obj.text()) : null;
  } catch {
    return null;
  }
}

/** Icebreakers: primero el data.json público del dashboard (caché de 10 min, como el encabezado); si falla o viene raro, la copia de R2. */
async function deIcebreakers(env: Cloudflare.Env): Promise<any | null> {
  try {
    const r = await fetch(URL_ICEBREAKERS, { cf: { cacheTtl: 600 }, signal: AbortSignal.timeout(4000) } as RequestInit);
    if (r.ok) {
      const d = await r.json();
      if (calcularIcebreakers(d)) return d;
    }
  } catch {
    // sin dashboard: se usa la copia
  }
  return deR2(env, "icebreakers");
}

export function leerJson(env: Cloudflare.Env, cache: CacheR2, nombre: NombreR2): Promise<any | null> {
  let p = cache.get(nombre);
  if (!p) {
    p = nombre === "icebreakers" ? deIcebreakers(env) : deR2(env, nombre);
    cache.set(nombre, p);
  }
  return p as Promise<any | null>;
}

// ---------- Formato común ----------
export const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const mayusc = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const entero = (n: number) => Math.round(n).toLocaleString("en-US");
export const difDinero = (n: number) => (Math.round(n) < 0 ? `-${dinero(-n)}` : dinero(n));
export const difEntero = (n: number) => (Math.round(n) < 0 ? `-${entero(-n)}` : entero(n));
