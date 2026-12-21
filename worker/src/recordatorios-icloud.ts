/**
 * Recordatorios de iCloud en la app (14-dic-2026; maqueta docs/diseno/recordatorios.html, punto 5 de la Fila de PLAN.md).
 *
 * iCloud no deja leer los Recordatorios desde internet, así que el watcher de la Mac mini lee la app Recordatorios cada
 * 10 min y sube la foto (`POST /ingest/recordatorios/lista`): los que no están completados y tienen fecha hasta dentro de
 * 4 días. En la app salen como pendientes (`origen: "recordatorio"`, id `rec:<id del recordatorio>`): vencidos y de hoy
 * en la lista, los de mañana a 3 días en "Por venir". Palomear deja una acción que el watcher aplica en Recordatorios
 * (`GET /ingest/recordatorios/acciones`); mientras tanto la fila ya no sale. "Nuevo recordatorio" usa la orden de
 * `recordatorios.ts` (la misma que crea los de CHASEP Oficina).
 */
import { Hono } from "hono";
import { DESFASE_CDMX_MS, diaCdmx } from "./agenda";
import { exigirSesion } from "./auth";
import { leerConfig } from "./config";
import { exigirIngest } from "./ingest";
import { contarPorReenviar, enviarATodos } from "./notificar";
import type { Pendiente } from "./pendientes";
import { fechaValida, MAX_TEXTO } from "./pendientes-datos";
import { crearRecordatorio } from "./recordatorios";
import { enSilencio } from "./silencio";

type Ambiente = { Bindings: Cloudflare.Env };

export const MAX_RECORDATORIOS = 500;
const MAX_ID = 300;
const MAX_TITULO = 200;
const MAX_LISTA = 100;
const MS_DIA = 86_400_000;
/** Tras palomear, la fila no sale aunque una lectura vieja la traiga, por si el watcher tarda. */
const OCULTO_MS = MS_DIA;
const DIAS_HECHOS = 7;
export const PREFIJO = "rec:";

type FilaRec = { rid: string; titulo: string; lista: string | null; vence: string; todo_el_dia: number };
type FilaAccion = FilaRec & { id: number; accion: "completar" | "reabrir"; creado: string; hecho: string | null };

/** "12:00" en CDMX, o null si es de todo el día. */
function horaCdmx(vence: string, todoElDia: boolean): string | null {
  if (todoElDia) return null;
  const ms = Date.parse(vence);
  return Number.isNaN(ms) ? null : new Date(ms - DESFASE_CDMX_MS).toISOString().slice(11, 16);
}

/** El día del recordatorio en CDMX. Los de todo el día traen la medianoche de su día (en la hora de la Mac, que es CDMX). */
const diaDe = (vence: string) => diaCdmx(Date.parse(vence));

/** Vencido: antes de hoy, o de hoy con hora ya pasada. Hoy, pronto (mañana a 3 días) o null (más lejos). */
export function venceRec(f: Pick<FilaRec, "vence" | "todo_el_dia">, ahoraMs: number): Pendiente["vence"] {
  const dia = diaDe(f.vence);
  const hoy = diaCdmx(ahoraMs);
  if (dia < hoy) return "vencido";
  if (dia === hoy) return !f.todo_el_dia && Date.parse(f.vence) < ahoraMs ? "vencido" : "hoy";
  const dias = (Date.parse(`${dia}T00:00:00Z`) - Date.parse(`${hoy}T00:00:00Z`)) / MS_DIA;
  return dias <= 3 ? "pronto" : null;
}

export function aPendienteRec(f: FilaRec, ahoraMs: number, hecho: string | null = null): Pendiente {
  return {
    id: PREFIJO + f.rid,
    texto: f.titulo,
    fecha_limite: diaDe(f.vence),
    origen: "recordatorio",
    cuenta: null,
    ruta: null,
    hecho,
    vence: venceRec(f, ahoraMs),
    lista: f.lista,
    hora: horaCdmx(f.vence, Boolean(f.todo_el_dia)),
  };
}

/** La última acción de cada recordatorio (para saber si está palomeado desde la app). */
const ULTIMA = `SELECT a.* FROM icloud_recordatorios_accion a
  WHERE a.id = (SELECT MAX(b.id) FROM icloud_recordatorios_accion b WHERE b.rid = a.rid)`;

/**
 * Los recordatorios de la foto, sin los palomeados en la app en las últimas 24 h, y los palomeados de los últimos 7 días
 * (para "Hechos"). Ordenados por fecha. Con `leido` null, la Mac mini todavía no ha subido ninguna lectura.
 */
export async function deRecordatorios(env: Cloudflare.Env, ahoraMs: number): Promise<{ abiertos: Pendiente[]; hechos: Pendiente[]; leido: string | null }> {
  const desdeOculto = new Date(ahoraMs - OCULTO_MS).toISOString();
  const desdeHechos = new Date(ahoraMs - DIAS_HECHOS * MS_DIA).toISOString();
  const [filas, acciones, lectura] = await env.DB.batch([
    env.DB.prepare("SELECT rid, titulo, lista, vence, todo_el_dia FROM icloud_recordatorios ORDER BY vence"),
    env.DB.prepare(`${ULTIMA} AND a.accion = 'completar' AND a.creado >= ? ORDER BY a.creado DESC`).bind(desdeHechos),
    env.DB.prepare("SELECT leido FROM icloud_recordatorios_lectura WHERE id = 1"),
  ]);
  const palomeados = (acciones.results as FilaAccion[]);
  const ocultos = new Set(palomeados.filter((a) => a.creado >= desdeOculto).map((a) => a.rid));
  return {
    abiertos: (filas.results as FilaRec[]).filter((f) => !ocultos.has(f.rid)).map((f) => aPendienteRec(f, ahoraMs)).filter((p) => p.vence !== null),
    hechos: palomeados.map((a) => aPendienteRec(a, ahoraMs, a.creado)),
    leido: (lectura.results[0] as { leido: string } | undefined)?.leido ?? null,
  };
}

/** Sin la tabla (migración sin aplicar) o con error, nada: Pendientes no truena por los recordatorios. */
export async function deRecordatoriosSeguro(env: Cloudflare.Env, ahoraMs: number): Promise<Awaited<ReturnType<typeof deRecordatorios>>> {
  try {
    return await deRecordatorios(env, ahoraMs);
  } catch (e) {
    console.error("recordatorios icloud", e);
    return { abiertos: [], hechos: [], leido: null };
  }
}

/** PATCH /pendientes/rec:<id> { hecho }: palomear deja la acción para el watcher; desmarcar la cancela o lo reabre. */
export async function palomearRec(env: Cloudflare.Env, rid: string, hecho: boolean, ahoraMs: number): Promise<Pendiente | null> {
  const ahora = new Date(ahoraMs).toISOString();
  const ultima = await env.DB.prepare(`${ULTIMA} AND a.rid = ?`).bind(rid).first<FilaAccion>();
  if (hecho) {
    if (ultima?.accion === "completar") return aPendienteRec(ultima, ahoraMs, ultima.creado);
    const f = await env.DB.prepare("SELECT rid, titulo, lista, vence, todo_el_dia FROM icloud_recordatorios WHERE rid = ?").bind(rid).first<FilaRec>();
    if (!f) return null;
    await env.DB
      .prepare("INSERT INTO icloud_recordatorios_accion (rid, accion, titulo, lista, vence, todo_el_dia, creado) VALUES (?, 'completar', ?, ?, ?, ?, ?)")
      .bind(f.rid, f.titulo, f.lista, f.vence, f.todo_el_dia, ahora)
      .run();
    return aPendienteRec(f, ahoraMs, ahora);
  }
  if (ultima?.accion !== "completar") return null;
  const lote = [
    // Vuelve a la foto al momento; la siguiente lectura lo confirma.
    env.DB.prepare("INSERT OR REPLACE INTO icloud_recordatorios (rid, titulo, lista, vence, todo_el_dia) VALUES (?, ?, ?, ?, ?)")
      .bind(ultima.rid, ultima.titulo, ultima.lista, ultima.vence, ultima.todo_el_dia),
    // Si el watcher aún no lo completaba, basta con cancelar la acción; si ya, hay que reabrirlo en Recordatorios.
    ultima.hecho === null
      ? env.DB.prepare("DELETE FROM icloud_recordatorios_accion WHERE id = ?").bind(ultima.id)
      : env.DB.prepare("INSERT INTO icloud_recordatorios_accion (rid, accion, titulo, lista, vence, todo_el_dia, creado) VALUES (?, 'reabrir', ?, ?, ?, ?, ?)")
        .bind(ultima.rid, ultima.titulo, ultima.lista, ultima.vence, ultima.todo_el_dia, ahora),
  ];
  await env.DB.batch(lote);
  return aPendienteRec(ultima, ahoraMs);
}

/** Sin una lectura en este tiempo, la foto ya no es de fiar: se avisa y las pantallas dicen de cuándo es. */
export const VIEJA_MS = 2 * 3_600_000;
const CLAVE_AVISO = "recordatorios_aviso";
const DIAS_CORTOS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

export const lecturaVieja = (leido: string | null, ahoraMs: number): leido is string =>
  leido !== null && ahoraMs - Date.parse(leido) >= VIEJA_MS;

/** "jue 17, 16:22" en CDMX. */
export function cuandoLeyo(leido: string): string {
  const d = new Date(Date.parse(leido) - DESFASE_CDMX_MS);
  return `${DIAS_CORTOS[d.getUTCDay()]} ${d.getUTCDate()}, ${d.toISOString().slice(11, 16)}`;
}

/**
 * Cron (el de los avisos libres): si la Mac mini lleva 2 h sin leer Recordatorios, un push, una vez por cada vez que se
 * detiene (`config.recordatorios_aviso` guarda la lectura que ya se avisó). En silencio espera a que acabe. Casi siempre
 * es una sola consulta. Del 17 al 21-dic-2026 estuvo detenida sin que nada avisara.
 */
export async function vigilarRecordatorios(env: Cloudflare.Env, ahoraMs: number): Promise<boolean> {
  const f = await env.DB
    .prepare("SELECT leido, (SELECT valor FROM config WHERE clave = ?) AS avisado FROM icloud_recordatorios_lectura WHERE id = 1")
    .bind(CLAVE_AVISO)
    .first<{ leido: string; avisado: string | null }>();
  if (!f || !lecturaVieja(f.leido, ahoraMs) || f.avisado === JSON.stringify(f.leido)) return false;
  if (enSilencio((await leerConfig(env.DB)).silencio, ahoraMs)) return false;
  await env.DB
    .prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado")
    .bind(CLAVE_AVISO, JSON.stringify(f.leido), new Date(ahoraMs).toISOString())
    .run();
  await enviarATodos(env, {
    titulo: "⚠️ Recordatorios sin leer",
    cuerpo: `La Mac mini no los lee desde el ${cuandoLeyo(f.leido)}. Lo que ves en la app es de esa hora.`,
    url: "#/recordatorios",
    badge: await contarPorReenviar(env.DB),
    tag: "recordatorios-sin-leer",
  });
  return true;
}

type Entrada = { id?: unknown; titulo?: unknown; lista?: unknown; vence?: unknown; todo_el_dia?: unknown };

function limpiar(r: Entrada): FilaRec | null {
  if (typeof r?.id !== "string" || !r.id || r.id.length > MAX_ID) return null;
  if (typeof r.vence !== "string" || Number.isNaN(Date.parse(r.vence))) return null;
  const titulo = typeof r.titulo === "string" ? r.titulo.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, MAX_TITULO) : "";
  const lista = typeof r.lista === "string" ? r.lista.normalize("NFC").trim().slice(0, MAX_LISTA) || null : null;
  return { rid: r.id, titulo: titulo || "(sin título)", lista, vence: new Date(Date.parse(r.vence)).toISOString(), todo_el_dia: r.todo_el_dia === true ? 1 : 0 };
}

export const recordatoriosIcloud = new Hono<Ambiente>();

/** La foto de la Mac mini: reemplaza todo lo anterior. */
recordatoriosIcloud.post("/ingest/recordatorios/lista", exigirIngest, async (c) => {
  const cuerpo = (await c.req.json().catch(() => null)) as { recordatorios?: unknown } | null;
  if (!cuerpo || !Array.isArray(cuerpo.recordatorios) || cuerpo.recordatorios.length > MAX_RECORDATORIOS) {
    return c.json({ error: `recordatorios: lista de hasta ${MAX_RECORDATORIOS}` }, 400);
  }
  const filas = new Map<string, FilaRec>();
  for (const r of cuerpo.recordatorios as Entrada[]) {
    const f = limpiar(r);
    if (f) filas.set(f.rid, f);
  }
  const ahora = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM icloud_recordatorios"),
    ...[...filas.values()].map((f) => c.env.DB
      .prepare("INSERT INTO icloud_recordatorios (rid, titulo, lista, vence, todo_el_dia) VALUES (?, ?, ?, ?, ?)")
      .bind(f.rid, f.titulo, f.lista, f.vence, f.todo_el_dia)),
    c.env.DB.prepare("INSERT OR REPLACE INTO icloud_recordatorios_lectura (id, leido, n) VALUES (1, ?, ?)").bind(ahora, filas.size),
  ]);
  return c.json({ ok: true, n: filas.size });
});

/** Lo que el watcher debe hacer en Recordatorios: completar o reabrir, en orden. */
recordatoriosIcloud.get("/ingest/recordatorios/acciones", exigirIngest, async (c) => {
  const { results } = await c.env.DB
    .prepare("SELECT id, rid, accion FROM icloud_recordatorios_accion WHERE hecho IS NULL ORDER BY id LIMIT 20")
    .all<{ id: number; rid: string; accion: string }>();
  return c.json({ acciones: results });
});

/** `{ ok: true }` o `{ error }` (ya no existe en Recordatorios): de cualquier modo queda hecha y no se reintenta. */
recordatoriosIcloud.post("/ingest/recordatorios/acciones/:id", exigirIngest, async (c) => {
  const id = Number(c.req.param("id"));
  const cuerpo = (await c.req.json().catch(() => ({}))) as { error?: unknown };
  const error = typeof cuerpo.error === "string" ? cuerpo.error.slice(0, 200) : null;
  const r = await c.env.DB
    .prepare("UPDATE icloud_recordatorios_accion SET hecho = ?, error = ? WHERE id = ? AND hecho IS NULL")
    .bind(new Date().toISOString(), error, Number.isInteger(id) ? id : -1)
    .run();
  return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "no existe" }, 404);
});

/** Para la tarjeta Recordatorios: vencidos, hoy y los próximos 3 días, y cuándo fue la última lectura. */
recordatoriosIcloud.get("/recordatorios", exigirSesion, async (c) => {
  const r = await deRecordatoriosSeguro(c.env, Date.now());
  return c.json({ recordatorios: r.abiertos, leido: r.leido });
});

/** "Nuevo recordatorio": la Mac mini lo crea en la lista por omisión, a las 9:00 del día. */
recordatoriosIcloud.post("/recordatorios", exigirSesion, async (c) => {
  const cuerpo = (await c.req.json().catch(() => null)) as { titulo?: unknown; fecha?: unknown } | null;
  const titulo = typeof cuerpo?.titulo === "string" ? cuerpo.titulo.trim() : "";
  if (!titulo || titulo.length > MAX_TEXTO) return c.json({ error: `titulo: de 1 a ${MAX_TEXTO} caracteres` }, 400);
  if (!fechaValida(cuerpo?.fecha)) return c.json({ error: "fecha: AAAA-MM-DD" }, 400);
  if ((cuerpo!.fecha as string) < diaCdmx(Date.now())) return c.json({ error: "La fecha ya pasó" }, 400);
  await crearRecordatorio(c.env, { uid: `app-${crypto.randomUUID()}`, titulo, nota: "", vence: cuerpo!.fecha as string });
  return c.json({ ok: true }, 201);
});
