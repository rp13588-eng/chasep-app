// Histórico para comparativos (13-dic-2026; docs/superpowers/specs/2026-12-13-historico-comparativos-design.md).
// La Mac mini sube el histórico con PUT /ingest/historico (token de ingesta): compras y ventas del portal Hycite por
// distribuidor y mes, la estructura (subterritorio, compañía, red), los cortes de budget por subterritorio y, tal cual,
// Icebreakers, Radiografía y Crecimiento (R2). Los nombres viven solo en D1/R2, nunca en el repo.
// `comparar` hace las cuentas de un comparativo que pidió Claude (Claude nunca calcula): suma por grupo y periodo y
// dice qué falta en vez de inventarlo.
import { Hono } from "hono";
import { exigirIngest } from "./ingest";
import { ahoraISO } from "./util";

type Ambiente = { Bindings: Cloudflare.Env };

export const FUENTES_R2 = ["icebreakers", "radiografia", "crecimiento"] as const;
const MAX_FILAS = 20_000;
const MAX_GRUPOS = 12;
const MAX_PERIODOS = 6;

const texto = (v: unknown, max = 120) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");
/** "$1,234.5", "92.3%", "" → número o null. */
export function numero(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const t = v.trim();
  // "1,25" es coma decimal (los miles llevan tres cifras: "1,250").
  const limpio = (/^-?\d+,\d{1,2}$/.test(t) ? t.replace(",", ".") : t).replace(/[$,%\s]/g, "");
  if (!limpio || limpio === "-" || limpio === "—") return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}
const num0 = (v: unknown) => numero(v) ?? 0;
/** Un porcentaje del Sheet del budget: "87.6%" o, en cortes viejos, la fracción "0.876". Siempre en puntos (87.6). */
export function porcentajeSheet(v: unknown): number | null {
  const n = numero(v);
  if (n === null) return null;
  const conSigno = typeof v === "string" && v.includes("%");
  if (!conSigno && Math.abs(n) <= 5) return Math.round(n * 10000) / 100;
  // Cortes de jul–sep: el Sheet perdió el punto decimal ("626" por 62.6). No se adivina: queda sin dato ("—").
  return !conSigno && Math.abs(n) > 300 ? null : n;
}
export const MES = /^\d{6}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Para comparar nombres: mayúsculas, sin acentos ni espacios dobles. */
export const clave = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();

export const NOMBRES_MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
export const nombreMes = (mes: string) => `${NOMBRES_MES[Number(mes.slice(4, 6)) - 1]} ${mes.slice(0, 4)}`;
export const mesAnterior = (mes: string) => `${Number(mes.slice(0, 4)) - 1}${mes.slice(4)}`;
export const dinero = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
export const porcentaje = (n: number | null, signo = true) =>
  n === null ? "—" : `${signo && n > 0 ? "+" : ""}${(Math.round(n * 10) / 10).toFixed(1)}%`;
export const crecimiento = (actual: number, anterior: number) => (anterior > 0 ? (actual / anterior - 1) * 100 : null);

// ---------------------------------------------------------------------------------------------------------------------
// Carga

type CuerpoHycite = {
  fuente: "hycite";
  fecha_corte?: unknown;
  subs?: unknown;
  companias?: unknown;
  dists?: unknown;
  meses?: unknown;
};

async function cargarHycite(env: Cloudflare.Env, c: CuerpoHycite): Promise<{ resumen: string } | { error: string }> {
  const fechaCorte = texto(c.fecha_corte, 10);
  if (!FECHA.test(fechaCorte)) return { error: "fecha_corte no válida" };
  const lista = (v: unknown) => (Array.isArray(v) ? v : []);
  const subs = lista(c.subs).map((s) => s as Record<string, unknown>).filter((s) => texto(s?.sub));
  const companias = lista(c.companias).map((s) => s as Record<string, unknown>).filter((s) => texto(s?.id));
  const dists = lista(c.dists).map((s) => s as Record<string, unknown>).filter((s) => texto(s?.dist));
  const meses = lista(c.meses).map((m) => m as Record<string, unknown>).filter((m) => MES.test(texto(m?.mes)));
  if (!meses.length) return { error: "faltan meses" };
  const filas = meses.reduce((n, m) => n + lista(m.compras).length + lista(m.ventas).length, 0);
  if (filas > MAX_FILAS) return { error: `más de ${MAX_FILAS} filas` };

  const db = env.DB;
  const st: D1PreparedStatement[] = [
    db.prepare("DELETE FROM hist_hycite"),
    db.prepare("DELETE FROM hist_mes"),
    db.prepare("DELETE FROM hist_sub"),
    db.prepare("DELETE FROM hist_compania"),
    db.prepare("DELETE FROM hist_dist"),
  ];
  st.push(
    db.prepare(`INSERT INTO hist_sub (sub, red, lider) SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]') FROM json_each(?)`)
      .bind(JSON.stringify(subs.map((s) => [clave(texto(s.sub)), clave(texto(s.red)) || "CHASEP", texto(s.lider) || null]))),
    db.prepare(`INSERT OR REPLACE INTO hist_compania (id, nombre, sub, lider) SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?)`)
      .bind(JSON.stringify(companias.map((s) => [texto(s.id), texto(s.nombre) || texto(s.id), clave(texto(s.sub)) || null, texto(s.lider) || null]))),
    db.prepare(`INSERT OR REPLACE INTO hist_dist (dist, nombre, sub, compania) SELECT json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]') FROM json_each(?)`)
      .bind(JSON.stringify(dists.map((s) => [texto(s.dist), texto(s.nombre) || null, clave(texto(s.sub)) || null, texto(s.compania) || null]))),
  );
  for (const m of meses) {
    const mes = texto(m.mes);
    const al = FECHA.test(texto(m.al, 10)) ? texto(m.al, 10) : fechaCorte;
    st.push(db.prepare("INSERT OR REPLACE INTO hist_mes (mes, al, parcial) VALUES (?, ?, ?)").bind(mes, al, m.parcial ? 1 : 0));
    const compras = lista(m.compras).filter(Array.isArray).map((f) => [texto(f[0]), num0(f[1]), num0(f[2]), num0(f[4]), num0(f[5])]);
    const ventas = lista(m.ventas).filter(Array.isArray).map((f) => [texto(f[0]), num0(f[1]), num0(f[2])]);
    st.push(
      db.prepare(
        `INSERT INTO hist_hycite (mes, dist, m, p, pm, pp) SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]'), json_extract(value,'$[3]'), json_extract(value,'$[4]') FROM json_each(?2) WHERE true
         ON CONFLICT (mes, dist) DO UPDATE SET m = m + excluded.m, p = p + excluded.p, pm = pm + excluded.pm, pp = pp + excluded.pp`,
      ).bind(mes, JSON.stringify(compras.filter((f) => f[0]))),
      db.prepare(
        `INSERT INTO hist_hycite (mes, dist, v, pv) SELECT ?1, json_extract(value,'$[0]'), json_extract(value,'$[1]'), json_extract(value,'$[2]') FROM json_each(?2) WHERE true
         ON CONFLICT (mes, dist) DO UPDATE SET v = v + excluded.v, pv = pv + excluded.pv`,
      ).bind(mes, JSON.stringify(ventas.filter((f) => f[0]))),
    );
  }
  await db.batch(st);
  const orden = meses.map((m) => texto(m.mes)).sort();
  return { resumen: `${orden.length} meses (${nombreMes(orden[0])} a ${nombreMes(orden.at(-1)!)}), ${dists.length} distribuidores, al ${fechaCorte}` };
}

/** Filas como las del Sheet del corte: [corte, fecha, mes, tri, sub, banda, lider, meta, archivado, avance, compras, pronóstico, delta, volumen, conversión, semáforo]. */
export async function cargarBudget(env: Cloudflare.Env, filas: unknown, reemplazar: boolean): Promise<{ resumen: string } | { error: string }> {
  if (!Array.isArray(filas) || !filas.length) return { error: "faltan filas" };
  if (filas.length > MAX_FILAS) return { error: `más de ${MAX_FILAS} filas` };
  const limpias = filas
    .filter(Array.isArray)
    .filter((f) => texto(f[0], 8) && FECHA.test(texto(f[1], 10)) && texto(f[4]))
    .map((f) => [
      texto(f[0], 8), texto(f[1], 10), clave(texto(f[4])), texto(f[5]) || null, texto(f[6]) || null,
      numero(f[7]), numero(f[8]), porcentajeSheet(f[9]), numero(f[10]), porcentajeSheet(f[11]), numero(f[12]), numero(f[13]), numero(f[14]), texto(f[15]) || null,
    ]);
  if (!limpias.length) return { error: "ninguna fila válida" };
  const st: D1PreparedStatement[] = reemplazar ? [env.DB.prepare("DELETE FROM hist_budget")] : [];
  st.push(
    env.DB.prepare(
      `INSERT OR REPLACE INTO hist_budget (corte, fecha, sub, banda, lider, meta, archivado, avance, compras, pronostico, delta, volumen, conversion, semaforo)
       SELECT ${Array.from({ length: 14 }, (_, i) => `json_extract(value,'$[${i}]')`).join(", ")} FROM json_each(?)`,
    ).bind(JSON.stringify(limpias)),
  );
  await env.DB.batch(st);
  const total = await env.DB.prepare("SELECT count(DISTINCT fecha || corte) AS n, min(fecha) AS desde, max(fecha) AS hasta FROM hist_budget").first<{ n: number; desde: string; hasta: string }>();
  return { resumen: `${total?.n ?? 0} cortes (${total?.desde} a ${total?.hasta})` };
}

export const historico = new Hono<Ambiente>();

historico.put("/ingest/historico", exigirIngest, async (c) => {
  const cuerpo = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const fuente = texto(cuerpo?.fuente, 20);
  let r: { resumen: string } | { error: string };
  if (fuente === "hycite") r = await cargarHycite(c.env, cuerpo as CuerpoHycite);
  else if (fuente === "budget") r = await cargarBudget(c.env, cuerpo?.filas, cuerpo?.reemplazar === true);
  else if ((FUENTES_R2 as readonly string[]).includes(fuente)) {
    if (cuerpo?.datos === undefined) return c.json({ error: "faltan datos" }, 400);
    const datos = JSON.stringify(cuerpo.datos);
    await c.env.ARCHIVOS.put(`historico/${fuente}.json`, datos, { httpMetadata: { contentType: "application/json" } });
    r = { resumen: `${Math.round(datos.length / 1024)} KB` };
  } else return c.json({ error: "fuente no válida" }, 400);
  if ("error" in r) return c.json({ error: r.error }, 400);
  await c.env.DB.prepare("INSERT OR REPLACE INTO hist_carga (fuente, actualizado, resumen) VALUES (?, ?, ?)").bind(fuente, ahoraISO(), r.resumen).run();
  return c.json({ ok: true, fuente, resumen: r.resumen });
});

// ---------------------------------------------------------------------------------------------------------------------
// Índice para Claude: qué se puede comparar (sin cifras)

export async function indiceHistorico(env: Cloudflare.Env): Promise<string> {
  const [meses, subs, comps, cortes] = await env.DB.batch([
    env.DB.prepare("SELECT mes, al, parcial FROM hist_mes ORDER BY mes"),
    env.DB.prepare("SELECT sub, red, lider FROM hist_sub ORDER BY red, sub"),
    env.DB.prepare("SELECT nombre, sub, lider FROM hist_compania ORDER BY sub, nombre"),
    env.DB.prepare("SELECT DISTINCT corte, fecha FROM hist_budget ORDER BY fecha"),
  ]);
  const m = meses.results as { mes: string; al: string; parcial: number }[];
  const c = cortes.results as { corte: string; fecha: string }[];
  if (!m.length && !c.length) return "HISTÓRICO: (todavía no se ha cargado)";
  const lineas = ["HISTÓRICO (para comparativos; las cifras las calcula el sistema, no tú):"];
  if (m.length) {
    const parcial = m.find((x) => x.parcial);
    lineas.push(
      `- Compras y ventas Hycite por mes (cada mes trae el mismo mes del año anterior): ${m.map((x) => x.mes).join(", ")}.` +
        (parcial ? ` El mes ${parcial.mes} es parcial (al ${parcial.al}).` : ""),
      "- Redes: CHASEP GLOBAL (todo), CHASEP (CHASEP directo, sin MEJAB), MEJAB.",
      `- Subterritorios: ${(subs.results as { sub: string; red: string; lider: string | null }[]).map((s) => `${s.sub} (${s.red}${s.lider ? `, líder ${s.lider}` : ""})`).join("; ")}.`,
      `- Compañías: ${(comps.results as { nombre: string; sub: string | null; lider: string | null }[]).map((s) => `${s.nombre}${s.sub ? ` (${s.sub})` : ""}`).join("; ")}.`,
    );
  }
  if (c.length) lineas.push(`- Cortes de budget por subterritorio (código y fecha): ${c.map((x) => `${x.corte} ${x.fecha}`).join(", ")}.`);
  return lineas.join("\n");
}

// ---------------------------------------------------------------------------------------------------------------------
// Comparativo

export type Pedido = { fuente: "compras" | "ventas" | "budget"; por: "red" | "subterritorio" | "compania" | "distribuidor"; grupos: string[]; periodos: string[] };
export type Tabla = {
  titulo: string;
  columnas: string[];
  filas: { grupo: string; celdas: string[]; barra: number | null }[];
  nota: string | null;
  faltan: string[];
  resumen: string;
};

export type FilaHycite = { mes: string; dist: string; m: number; p: number; pm: number; pp: number; v: number; pv: number; nombre: string | null; sub: string | null; compania: string | null; cnombre: string | null; red: string | null };

export const REDES: Record<string, string> = { "CHASEP GLOBAL": "CHASEP GLOBAL", GLOBAL: "CHASEP GLOBAL", CHASEP: "CHASEP", "CHASEP DIRECTO": "CHASEP", DIRECTO: "CHASEP", MEJAB: "MEJAB", "MEJAB GLOBAL": "MEJAB" };

/** A qué grupo(s) pertenece una fila de hist_hycite según "por". */
export function gruposDeFila(por: Pedido["por"], f: FilaHycite): string[] {
  if (por === "red") return ["CHASEP GLOBAL", ...(f.red ? [f.red] : [])];
  if (por === "subterritorio") return f.sub ? [f.sub] : [];
  if (por === "compania") return f.cnombre ? [f.cnombre] : [];
  return [f.nombre ? `${f.nombre} (${f.dist})` : f.dist];
}

/** La clave con que se busca un grupo pedido: en "red", GLOBAL/DIRECTO/MEJAB se juntan en su nombre de red. */
export const clavePedida = (por: Pedido["por"], g: string) => (por === "red" && REDES[clave(g)] ? REDES[clave(g)] : clave(g));

/** Como se llama en el budget el grupo pedido: CHASEP es CHASEP DIRECTO y MEJAB es MEJAB GLOBAL. */
export const claveBudget = (g: string) => (REDES[clave(g)] === "CHASEP" ? "CHASEP DIRECTO" : REDES[clave(g)] === "MEJAB" ? "MEJAB GLOBAL" : clave(g));

/** Busca un nombre (ya en `clave`) entre los grupos: igual, o que lo contenga (desde 3 letras). */
export const buscarGrupo = (k: string, grupos: string[]) => grupos.find((x) => clave(x) === k) ?? grupos.find((x) => clave(x).includes(k) && k.length >= 3);

/** Meses que pide un periodo: "202611" → ese mes; "2026" → todos los meses de 2026 cargados (acumulado). */
export function mesesDe(periodo: string, disponibles: string[]): string[] | null {
  if (MES.test(periodo)) return disponibles.includes(periodo) ? [periodo] : null;
  if (/^\d{4}$/.test(periodo)) {
    const ms = disponibles.filter((m) => m.startsWith(periodo));
    return ms.length ? ms : null;
  }
  return null;
}

async function compararHycite(env: Cloudflare.Env, p: Pedido): Promise<Tabla> {
  const faltan: string[] = [];
  const disponibles = ((await env.DB.prepare("SELECT mes, al, parcial FROM hist_mes ORDER BY mes").all<{ mes: string; al: string; parcial: number }>()).results);
  const meses = disponibles.map((d) => d.mes);
  const periodos = p.periodos.map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, MAX_PERIODOS);
  if (!periodos.length && meses.length) periodos.push(meses.at(-1)!);
  const validos: { periodo: string; meses: string[] }[] = [];
  for (const per of periodos) {
    const ms = mesesDe(per, meses);
    if (ms) validos.push({ periodo: per, meses: ms });
    else faltan.push(`No hay datos de ${MES.test(per) ? nombreMes(per) : per}.`);
  }
  const vacia = (titulo: string): Tabla => ({ titulo, columnas: [], filas: [], nota: null, faltan, resumen: faltan.join(" ") || "No hay datos para ese comparativo." });
  const titulo = `${p.fuente === "ventas" ? "Ventas" : "Compras"} Hycite`;
  if (!validos.length) return vacia(titulo);

  const todos = [...new Set(validos.flatMap((v) => v.meses))];
  const filas = (
    await env.DB.prepare(
      `SELECT h.mes, h.dist, h.m, h.p, h.pm, h.pp, h.v, h.pv, d.nombre, d.sub, d.compania, c.nombre AS cnombre, s.red
       FROM hist_hycite h LEFT JOIN hist_dist d ON d.dist = h.dist LEFT JOIN hist_compania c ON c.id = d.compania LEFT JOIN hist_sub s ON s.sub = d.sub
       WHERE h.mes IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(todos)).all<FilaHycite>()
  ).results;

  const gruposDe = (f: FilaHycite) => gruposDeFila(p.por, f);
  // Los grupos salen de la estructura (un grupo sin compras en el periodo sale en $0, no "no encontrado").
  const estructura =
    p.por === "red"
      ? ["CHASEP GLOBAL", "CHASEP", "MEJAB"]
      : (
          await env.DB.prepare(
            p.por === "subterritorio"
              ? "SELECT sub AS g FROM hist_sub"
              : p.por === "compania"
                ? "SELECT nombre AS g FROM hist_compania"
                : "SELECT CASE WHEN nombre IS NULL THEN dist ELSE nombre || ' (' || dist || ')' END AS g FROM hist_dist",
          ).all<{ g: string }>()
        ).results.map((x) => x.g);
  const todosGrupos = [...new Set([...estructura, ...filas.flatMap(gruposDe)])];
  let elegidos: string[];
  if (p.grupos.length) {
    elegidos = [];
    for (const g of p.grupos.slice(0, MAX_GRUPOS)) {
      const hallado = buscarGrupo(clavePedida(p.por, g), todosGrupos);
      if (hallado && !elegidos.includes(hallado)) elegidos.push(hallado);
      else if (!hallado) faltan.push(`No encontré "${g}" como ${p.por === "compania" ? "compañía" : p.por}.`);
    }
  } else elegidos = todosGrupos;
  if (!elegidos.length) return vacia(titulo);

  const suma = new Map<string, { a: number; b: number }>(); // `${grupo}|${periodo}`
  for (const f of filas) {
    const actual = p.fuente === "ventas" ? f.v : f.m + f.p;
    const anterior = p.fuente === "ventas" ? f.pv : f.pm + f.pp;
    for (const g of gruposDe(f)) {
      if (!elegidos.includes(g)) continue;
      for (const v of validos) {
        if (!v.meses.includes(f.mes)) continue;
        const k = `${g}|${v.periodo}`;
        const s = suma.get(k) ?? { a: 0, b: 0 };
        s.a += actual;
        s.b += anterior;
        suma.set(k, s);
      }
    }
  }
  const etiqueta = (per: string) => (MES.test(per) ? nombreMes(per) : `ene–${NOMBRES_MES[Number(validos.find((v) => v.periodo === per)!.meses.at(-1)!.slice(4)) - 1]} ${per}`);
  const ultimo = validos.at(-1)!.periodo;
  const ordenados = elegidos
    .map((g) => ({ g, a: suma.get(`${g}|${ultimo}`)?.a ?? 0 }))
    .sort((x, y) => y.a - x.a)
    .slice(0, p.grupos.length ? MAX_GRUPOS : 15);
  const columnas = ["Grupo", ...validos.flatMap((v) => [etiqueta(v.periodo), `vs ${MES.test(v.periodo) ? nombreMes(mesAnterior(v.periodo)) : Number(v.periodo) - 1}`])];
  const tablaFilas = ordenados.map(({ g }) => ({
    grupo: g,
    celdas: validos.flatMap((v) => {
      const s = suma.get(`${g}|${v.periodo}`) ?? { a: 0, b: 0 };
      return [dinero(s.a), porcentaje(crecimiento(s.a, s.b))];
    }),
    barra: suma.get(`${g}|${ultimo}`)?.a ?? 0,
  }));
  const parciales = disponibles.filter((d) => d.parcial && validos.some((v) => v.meses.includes(d.mes)));
  const nota = parciales.length ? `${nombreMes(parciales[0].mes)} llega al ${parciales[0].al} (mes en curso).` : null;
  const resumen = ordenados
    .slice(0, 4)
    .map(({ g }) => {
      const s = suma.get(`${g}|${ultimo}`) ?? { a: 0, b: 0 };
      const cr = crecimiento(s.a, s.b);
      return `${g}: ${dinero(s.a)} en ${etiqueta(ultimo)}${cr === null ? "" : ` (${porcentaje(cr)} vs año anterior)`}`;
    })
    .join("; ");
  return { titulo: `${titulo} por ${p.por === "compania" ? "compañía" : p.por}`, columnas, filas: tablaFilas, nota, faltan, resumen: `${resumen}.` };
}

async function compararBudget(env: Cloudflare.Env, p: Pedido): Promise<Tabla> {
  const faltan: string[] = [];
  const cortes = (await env.DB.prepare("SELECT DISTINCT corte, fecha FROM hist_budget ORDER BY fecha").all<{ corte: string; fecha: string }>()).results;
  const vacia: Tabla = { titulo: "Budget por subterritorio", columnas: [], filas: [], nota: null, faltan, resumen: "" };
  if (!cortes.length) {
    faltan.push("Todavía no hay cortes de budget cargados.");
    return { ...vacia, resumen: faltan[0] };
  }
  const elegidos: { corte: string; fecha: string }[] = [];
  for (const per of p.periodos.slice(0, MAX_PERIODOS)) {
    const f = /\d{4}-\d{2}-\d{2}/.exec(per)?.[0];
    const cod = /\b[DXJVLMS]\d{2}\b/i.exec(per)?.[0]?.toUpperCase();
    const hallado = f ? cortes.filter((c) => c.fecha === f).at(-1) : cod ? cortes.filter((c) => c.corte === cod).at(-1) : undefined;
    if (hallado && !elegidos.includes(hallado)) elegidos.push(hallado);
    else if (!hallado) faltan.push(`No hay corte de budget "${per}".`);
  }
  if (!elegidos.length && !p.periodos.length) elegidos.push(cortes.at(-1)!);
  if (!elegidos.length) return { ...vacia, resumen: faltan.join(" ") };
  elegidos.sort((a, b) => a.fecha.localeCompare(b.fecha));
  const filas = (
    await env.DB.prepare(`SELECT corte, fecha, sub, meta, compras, avance, pronostico FROM hist_budget WHERE fecha || corte IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(elegidos.map((c) => c.fecha + c.corte)))
      .all<{ corte: string; fecha: string; sub: string; meta: number | null; compras: number | null; avance: number | null; pronostico: number | null }>()
  ).results;
  const subs = [...new Set(filas.map((f) => f.sub))];
  let grupos = subs;
  if (p.grupos.length) {
    grupos = [];
    for (const g of p.grupos.slice(0, MAX_GRUPOS)) {
      const k = claveBudget(g);
      const hallado = subs.find((s) => s === k) ?? subs.find((s) => s.includes(k) && k.length >= 3);
      if (hallado && !grupos.includes(hallado)) grupos.push(hallado);
      else if (!hallado) faltan.push(`No encontré "${g}" en el budget.`);
    }
  }
  const de = (sub: string, c: { corte: string; fecha: string }) => filas.find((f) => f.sub === sub && f.fecha === c.fecha && f.corte === c.corte);
  const ultimo = elegidos.at(-1)!;
  const etiqueta = (c: { corte: string; fecha: string }) => `${c.corte} (${c.fecha.slice(8)}/${c.fecha.slice(5, 7)})`;
  const columnas = ["Subterritorio", ...elegidos.flatMap((c) => [`Compras ${etiqueta(c)}`, `Avance ${c.corte}`, `Pronóstico ${c.corte}`])];
  const tablaFilas = grupos.map((g) => ({
    grupo: g,
    celdas: elegidos.flatMap((c) => {
      const f = de(g, c);
      return [f?.compras == null ? "—" : dinero(f.compras), porcentaje(f?.avance ?? null, false), porcentaje(f?.pronostico ?? null, false)];
    }),
    barra: de(g, ultimo)?.pronostico ?? null,
  }));
  const resumen = grupos
    .slice(0, 4)
    .map((g) => {
      const f = de(g, ultimo);
      return f ? `${g}: avance ${porcentaje(f.avance, false)}, pronóstico ${porcentaje(f.pronostico, false)} en ${etiqueta(ultimo)}` : `${g}: sin dato en ${etiqueta(ultimo)}`;
    })
    .join("; ");
  return { titulo: "Budget por subterritorio", columnas, filas: tablaFilas, nota: "La barra es el pronóstico del último corte.", faltan, resumen: `${resumen}.` };
}

export async function comparar(env: Cloudflare.Env, p: Pedido): Promise<Tabla> {
  return p.fuente === "budget" ? compararBudget(env, p) : compararHycite(env, p);
}
