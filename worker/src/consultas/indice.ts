// Índice guardado de lo que hay en la app (sin cifras): va en el system de Pregúntale, así que debe cambiar poco.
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
        `SELECT a.id, a.nombre, (SELECT COUNT(*) FROM oficina_quincenas q WHERE q.sucursal = a.id AND q.ensayo = 0) AS n
         FROM oficina_ajustes a WHERE a.ensayo = 0 ORDER BY a.id`,
      )
      .all<{ id: number; nombre: string; n: number }>(),
  ]);
  const lineas = [base];
  const anios = crec?.years && typeof crec.years === "object" ? Object.keys(crec.years).sort() : [];
  if (anios.length) lineas.push(`- HYCITE MÉXICO (crecimiento por territorio, mes a mes): años ${anios.join(", ")}.`);
  const meses = mesesIcebreakers(ice);
  if (meses.length) lineas.push(`- ICEBREAKERS (por subterritorio): meses ${meses.join(", ")}.`);
  if (fin.results.length) {
    lineas.push(`- FINANCIAMIENTO (por red y periodo): ${fin.results.map((r) => `${r.red} ${r.desde} a ${r.hasta} (${r.n} periodos)`).join("; ")}.`);
  }
  if (suc.results.length) {
    lineas.push(`- OFICINA (sucursales ya activas): ${suc.results.map((s) => `${s.nombre} (${s.n} quincenas)`).join("; ")}.`);
  }
  return lineas.join("\n");
}

/** La huella cambia cuando se carga el histórico, cambia fin_territorio (el cron de financiamiento no toca hist_carga) o hay otra quincena de Oficina fuera de ensayo. */
async function huella(env: Cloudflare.Env): Promise<string> {
  const f = await env.DB
    .prepare("SELECT (SELECT MAX(actualizado) FROM hist_carga) AS carga, (SELECT COUNT(*) FROM oficina_quincenas WHERE ensayo = 0) AS q, (SELECT COUNT(*) FROM fin_territorio) AS fn, (SELECT MAX(periodo) FROM fin_territorio) AS fp")
    .first<{ carga: string | null; q: number; fn: number; fp: string | null }>();
  return `${f?.carga ?? ""}|${f?.q ?? 0}|${f?.fn ?? 0}|${f?.fp ?? ""}`;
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
