// Histórico para comparativos (13-dic-2026; docs/superpowers/specs/2026-12-13-historico-comparativos-design.md).
// La Mac mini sube el histórico con PUT /ingest/historico (token de ingesta): compras y ventas del portal Hycite por
// distribuidor y mes, la estructura (subterritorio, compañía, red), los cortes de budget por subterritorio y, tal cual,
// Icebreakers, Radiografía y Crecimiento (R2). Los nombres viven solo en D1/R2, nunca en el repo.
// Las cuentas de Pregúntale viven en `consultas/` (19-dic-2026); aquí quedan la carga, el índice y las piezas que comparten.
import { Hono } from "hono";
import { exigirIngest } from "./ingest";
import { ahoraISO } from "./util";

type Ambiente = { Bindings: Cloudflare.Env };

export const FUENTES_R2 = ["icebreakers", "radiografia", "crecimiento"] as const;
const MAX_FILAS = 20_000;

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

/** Los nombres del budget y del portal no siempre coinciden (budget → portal). Lo usan Líderes y la búsqueda de grupos. */
export const NOMBRE_PORTAL: Record<string, string> = {
  AVANTRA: "HL AVANTRA",
  "H IMPACT": "HL IMPACT",
  VENTURES: "HL VENTURE",
  CICLYCO: "CYCLICO",
  "JOHN PHILIP": "JONPHILIP",
};

/**
 * Cómo suena un nombre, para lo dictado o mal escrito ("Ciclico" = CICLYCO = CYCLICO, "Jonfilip" = JOHN PHILIP,
 * "Bulevares" = BOULEVARES): sin acentos ni espacios, PH = F, QU y K = C, OU = U, Y = I, V = B, Z = S, sin H, sin letras dobles.
 */
export const claveSonido = (s: string) =>
  clave(s)
    .replace(/PH/g, "F").replace(/QU/g, "C").replace(/K/g, "C").replace(/OU/g, "U")
    .replace(/Y/g, "I").replace(/V/g, "B").replace(/Z/g, "S").replace(/H/g, "")
    .replace(/[^A-Z0-9]/g, "").replace(/(.)\1+/g, "$1");

/** Letras distintas entre dos textos (Levenshtein). */
export function distancia(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j++) nueva[j] = Math.min(fila[j] + 1, nueva[j - 1] + 1, fila[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    fila = nueva;
  }
  return fila[b.length];
}

/**
 * Busca un nombre (ya en `clave`) entre los grupos, de lo más seguro a lo menos: igual; que lo contenga (desde 3 letras);
 * su otro nombre (budget ↔ portal); el mismo sonido; o, desde 5 letras, que su sonido esté dentro del nombre o a una letra
 * de distancia. Por sonido solo cuenta si hay uno solo: con dos parecidos no adivina.
 */
export function buscarGrupo(k: string, grupos: string[]): string | undefined {
  const directo = grupos.find((x) => clave(x) === k) ?? grupos.find((x) => clave(x).includes(k) && k.length >= 3);
  if (directo) return directo;
  for (const [budget, portal] of Object.entries(NOMBRE_PORTAL)) {
    const otro = clave(budget) === k ? portal : clave(portal) === k ? budget : null;
    const g = otro && grupos.find((x) => clave(x) === otro);
    if (g) return g;
  }
  const s = claveSonido(k);
  if (s.length < 3) return undefined;
  const iguales = grupos.filter((x) => claveSonido(x) === s);
  if (iguales.length) return iguales.length === 1 ? iguales[0] : undefined;
  if (s.length < 5) return undefined;
  // Parte del nombre con otra ortografía ("Carolina Vanesa García" en CAROLINA VANESSA GARCIA GUARDADO).
  const dentro = grupos.filter((x) => claveSonido(x).includes(s));
  if (dentro.length) return dentro.length === 1 ? dentro[0] : undefined;
  const cerca = grupos.filter((x) => distancia(claveSonido(x), s) <= 1);
  return cerca.length === 1 ? cerca[0] : undefined;
}

/** Meses que pide un periodo: "202611" → ese mes; "2026" → todos los meses de 2026 cargados (acumulado). */
export function mesesDe(periodo: string, disponibles: string[]): string[] | null {
  if (MES.test(periodo)) return disponibles.includes(periodo) ? [periodo] : null;
  if (/^\d{4}$/.test(periodo)) {
    const ms = disponibles.filter((m) => m.startsWith(periodo));
    return ms.length ? ms : null;
  }
  return null;
}
