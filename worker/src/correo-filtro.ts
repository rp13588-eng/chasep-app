/**
 * Filtro de correos de Gmail (19-dic-2026): qué remitentes y dominios no entran a la app. Solo cambia lo que la app
 * muestra y clasifica; en Gmail no se toca nada. Se guarda en `config.correo_filtro` (la lista real no va al repo).
 *
 * Reglas, en orden: 1) remitente en `remitentes_no` → no entra; 2) remitente en `remitentes_si` → entra; 3) dominio
 * exacto (lo de después de @; un subdominio cuenta aparte) en `dominios_no` → no entra; 4) todo lo demás entra,
 * también los remitentes nuevos.
 *
 * Dónde se aplica: las secciones Trabajo, Publicidad y Avisos (no Pendientes: la estrella la puso él), Importantes
 * (lo filtrado no se clasifica, así que no da push ni pendiente) y lo ya clasificado en D1 (`correo_importancia.filtrado`,
 * migración 0025), que leen Importantes, Pendientes, el resumen, Pregúntale y Mis avisos. iCloud no se filtra.
 */
import { analizarRemitente } from "./gmail";

export const CLAVE_FILTRO = "correo_filtro";
export const MAX_FILTRO = 300; // entre las tres listas; la búsqueda de Gmail tiene que caber en la URL
const DOMINIO = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const CORREO = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

export type FiltroCorreo = { dominios_no: string[]; remitentes_no: string[]; remitentes_si: string[] };
export const filtroVacio = (): FiltroCorreo => ({ dominios_no: [], remitentes_no: [], remitentes_si: [] });

/** "Nombre <a@B.com>" o "a@b.com" → "a@b.com", en minúsculas. */
const limpio = (correo: string) => analizarRemitente(correo).correo;
const dominioDe = (correo: string) => correo.slice(correo.lastIndexOf("@") + 1);

/** ¿Entra a la app un correo de este remitente? */
export function entra(remitente: string, f: FiltroCorreo): boolean {
  const c = limpio(remitente);
  if (f.remitentes_no.includes(c)) return false;
  if (f.remitentes_si.includes(c)) return true;
  return !f.dominios_no.includes(dominioDe(c));
}

/**
 * Términos para quitar lo filtrado en la búsqueda de Gmail, o null si no hay nada que quitar. Un dominio con algún
 * remitente en `remitentes_si` no se quita aquí (Gmail no sabe hacer la excepción): lo quita `entra` después.
 * `from:dominio` de Gmail también quita subdominios; por eso, tras la búsqueda, `entra` decide con el dominio exacto
 * (un subdominio no listado se pierde solo si Gmail lo junta, lo que no pasa con los de la selección del 19-dic).
 */
export function exclusionGmail(f: FiltroCorreo): string | null {
  const con = new Set(f.remitentes_si.map(dominioDe));
  const quitar = [...f.remitentes_no, ...f.dominios_no.filter((d) => !con.has(d))];
  return quitar.length ? `-from:(${quitar.join(" OR ")})` : null;
}

/** Valida y normaliza el cuerpo de `PUT /correo/filtro`. Devuelve el filtro o el texto del error. */
export function validarFiltro(cuerpo: unknown): FiltroCorreo | { error: string; campo: string } {
  const o = (cuerpo ?? {}) as Record<string, unknown>;
  const f = filtroVacio();
  for (const campo of ["dominios_no", "remitentes_no", "remitentes_si"] as const) {
    const lista = o[campo] ?? [];
    if (!Array.isArray(lista)) return { error: `${campo} debe ser una lista`, campo };
    for (const x of lista) {
      let v = typeof x === "string" ? x.trim().toLowerCase() : "";
      if (campo === "dominios_no") v = v.replace(/^@/, "");
      const bien = campo === "dominios_no" ? DOMINIO.test(v) : CORREO.test(v);
      if (!bien) return { error: `No válido: ${String(x).slice(0, 60)}`, campo };
      if (!f[campo].includes(v)) f[campo].push(v);
    }
  }
  if (f.dominios_no.length + f.remitentes_no.length + f.remitentes_si.length > MAX_FILTRO) {
    return { error: `Hasta ${MAX_FILTRO} entre dominios y remitentes`, campo: "cuerpo" };
  }
  // Un remitente no puede estar en las dos listas: gana el último cambio, que la app manda solo en una.
  f.remitentes_si = f.remitentes_si.filter((r) => !f.remitentes_no.includes(r));
  return f;
}

/** El filtro guardado. Roto o ausente: vacío (todo entra). */
export async function leerFiltro(env: Cloudflare.Env): Promise<FiltroCorreo> {
  const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE_FILTRO).first<{ valor: string }>();
  try {
    const v = JSON.parse(fila?.valor ?? "{}") as Partial<FiltroCorreo>;
    const lista = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
    return { dominios_no: lista(v.dominios_no), remitentes_no: lista(v.remitentes_no), remitentes_si: lista(v.remitentes_si) };
  } catch {
    return filtroVacio();
  }
}

/**
 * Guarda el filtro y marca lo ya clasificado de Gmail (`filtrado`): 1 si su remitente ya no entra, 0 si vuelve a
 * entrar. Tres consultas a D1.
 */
export async function guardarFiltro(env: Cloudflare.Env, f: FiltroCorreo, ahoraIso: string): Promise<void> {
  const remitentes = (
    await env.DB.prepare("SELECT DISTINCT de_correo FROM correo_importancia WHERE mensaje NOT LIKE 'ic-%'").all<{ de_correo: string }>()
  ).results.map((r) => r.de_correo);
  const fuera = remitentes.filter((r) => !entra(r, f));
  await env.DB.batch([
    env.DB
      .prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = ?2, actualizado = ?3")
      .bind(CLAVE_FILTRO, JSON.stringify(f), ahoraIso),
    env.DB
      .prepare("UPDATE correo_importancia SET filtrado = (de_correo IN (SELECT value FROM json_each(?))) WHERE mensaje NOT LIKE 'ic-%'")
      .bind(JSON.stringify(fuera)),
  ]);
}
