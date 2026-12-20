// Índice guardado de lo que hay en la app (sin cifras): va en el system de Pregúntale, así que debe cambiar poco.
import { CHASEP, MEJAB, nombreHycite, sinDirectorHycite } from "../encabezados";
import { indiceHistorico } from "../historico";
import { ahoraISO } from "../util";

const CLAVE = "pregunta_indice";

async function leerJson(env: Cloudflare.Env, ruta: string): Promise<any | null> {
  try {
    const obj = await env.ARCHIVOS.get(ruta);
    return obj ? JSON.parse(await obj.text()) : null;
  } catch {
    return null;
  }
}

const MAX_DIRECTORES_INDICE = 80;

/** Los directores de HyCite México del año más reciente, para que Claude reconozca sus nombres (sin cifras). */
export function directoresHycite(j: any): string {
  const anios = j?.years && typeof j.years === "object" ? Object.keys(j.years).filter((a) => /^\d{4}$/.test(a)).sort() : [];
  const lista = anios.length ? j.years[anios.at(-1)!]?.T : null;
  if (!Array.isArray(lista)) return "";
  const nombres = lista
    .map((x: any) => ({ id: String(x?.id ?? ""), nombre: nombreHycite(x).replace(/[\[\]<>]/g, "").slice(0, 60) }))
    .filter((t) => t.nombre && !sinDirectorHycite(t))
    .slice(0, MAX_DIRECTORES_INDICE)
    .map((t) => (t.id === CHASEP ? `${t.nombre} (CHASEP)` : t.id === MEJAB ? `${t.nombre} (MEJAB)` : t.nombre));
  return nombres.length ? `Directores (${anios.at(-1)}): ${nombres.join("; ")}.` : "";
}

/** Meses de icebreakers.json: las claves anidadas de `cum` (año → número de mes), como AAAA-MM y en orden numérico. */
function mesesIcebreakers(j: any): string[] {
  const cum = j?.cum;
  if (!cum || typeof cum !== "object") return [];
  const out: [number, number][] = [];
  for (const [a, meses] of Object.entries(cum)) {
    if (!meses || typeof meses !== "object") continue;
    for (const m of Object.keys(meses)) if (/^\d+$/.test(a) && /^\d+$/.test(m)) out.push([Number(a), Number(m)]);
  }
  return out.sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(([a, m]) => `${a}-${String(m).padStart(2, "0")}`);
}

async function armarTexto(env: Cloudflare.Env): Promise<string> {
  const [base, crec, ice, fin, suc] = await Promise.all([
    indiceHistorico(env),
    leerJson(env, "historico/crecimiento.json"),
    leerJson(env, "historico/icebreakers.json"),
    env.DB.prepare("SELECT red, MIN(periodo) AS desde, MAX(periodo) AS hasta, COUNT(*) AS n FROM fin_territorio GROUP BY red ORDER BY red").all<{ red: string; desde: string; hasta: string; n: number }>(),
    env.DB
      .prepare(
        // De una sucursal en ensayo solo cuentan sus quincenas del histórico (lo mismo que consulta la herramienta oficina).
        `SELECT a.id, a.nombre, a.ensayo,
                (SELECT COUNT(*) FROM oficina_quincenas q WHERE q.sucursal = a.id AND q.ensayo = 0 AND (q.cargada = 1 OR a.ensayo = 0)) AS n
           FROM oficina_ajustes a ORDER BY a.id`,
      )
      .all<{ id: number; nombre: string; ensayo: number; n: number }>(),
  ]);
  const lineas = [base];
  const anios = crec?.years && typeof crec.years === "object" ? Object.keys(crec.years).sort() : [];
  if (anios.length) {
    const dir = directoresHycite(crec);
    lineas.push(`- HYCITE MÉXICO (compras por director de todo México, mes a mes; hycite_mexico): años ${anios.join(", ")}.${dir ? ` ${dir}` : ""}`);
  }
  const meses = mesesIcebreakers(ice);
  if (meses.length) lineas.push(`- ICEBREAKERS (por subterritorio): meses ${meses.join(", ")}.`);
  if (fin.results.length) {
    lineas.push(`- FINANCIAMIENTO (por red y periodo): ${fin.results.map((r) => `${r.red} ${r.desde} a ${r.hasta} (${r.n} periodos)`).join("; ")}.`);
  }
  const conQuincenas = suc.results.filter((s) => s.n > 0);
  if (conQuincenas.length) {
    lineas.push(`- OFICINA (quincenas por sucursal): ${conQuincenas.map((s) => `${s.nombre} (${s.n} quincenas${s.ensayo ? ", en ensayo: solo del histórico" : ""})`).join("; ")}.`);
  }
  return lineas.join("\n");
}

/**
 * La huella cambia cuando se carga el histórico, cambia fin_territorio (el cron de financiamiento no toca hist_carga), hay otra
 * quincena de Oficina fuera de ensayo, una sucursal entra o sale de ensayo, o se sube otro crecimiento.json (trae los directores
 * de HyCite).
 */
async function huella(env: Cloudflare.Env): Promise<string> {
  const crec = await env.ARCHIVOS.head("historico/crecimiento.json").catch(() => null);
  const f = await env.DB
    .prepare("SELECT (SELECT MAX(actualizado) FROM hist_carga) AS carga, (SELECT COUNT(*) FROM oficina_quincenas WHERE ensayo = 0) AS q, (SELECT GROUP_CONCAT(id || ':' || ensayo) FROM oficina_ajustes) AS oe, (SELECT COUNT(*) FROM fin_territorio) AS fn, (SELECT MAX(periodo) FROM fin_territorio) AS fp")
    .first<{ carga: string | null; q: number; oe: string | null; fn: number; fp: string | null }>();
  return `${f?.carga ?? ""}|${f?.q ?? 0}|${f?.oe ?? ""}|${f?.fn ?? 0}|${f?.fp ?? ""}|${crec?.etag ?? ""}`;
}

export async function indiceGuardado(env: Cloudflare.Env): Promise<string> {
  const h = await huella(env);
  const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE).first<{ valor: string }>();
  try {
    const v = JSON.parse(fila?.valor ?? "") as { huella?: string; texto?: string };
    if (v.huella === h && typeof v.texto === "string") return v.texto;
  } catch {
    // roto o ausente: se rehace
  }
  const texto = await armarTexto(env);
  await env.DB
    .prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?, ?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado")
    .bind(CLAVE, JSON.stringify({ huella: h, texto }), ahoraISO())
    .run();
  return texto;
}
