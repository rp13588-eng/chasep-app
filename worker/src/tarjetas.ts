import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { textoBusqueda } from "./busqueda";
import { recalcularEstado } from "./estado";
import type { DetalleCard, Destino, ResumenCard } from "./tipos";
import { aBase64Url, ahoraISO, deBase64Url, nfc, plegar } from "./util";
import { esObjeto } from "./validar-ingest";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

const MS_DIA = 86_400_000;
const FECHA_UTC = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const ID_CARD = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const DIA = /^\d{4}-\d\d-\d\d$/;

type FilaResumen = {
  id: string;
  tipo: string;
  titulo: string;
  fecha: string;
  creado: string;
  generado: string;
  kpi: string | null;
  estado: ResumenCard["estado"];
  en_bandeja: number;
  visto_en: string | null;
  miniatura_token: string | null;
  destinos: string;
  nombres: string;
};

type FilaDetalle = FilaResumen & {
  pie: string;
  pie_editado: number;
  texto_extra: string | null;
  link: string | null;
  confirmacion: number;
  actualizado: string;
};

type Error400 = { error: string; campo: string };

const SUBCONSULTAS = `
  (SELECT json_group_array(json_object('destino', d.destino, 'marcado_en', d.marcado_en) ORDER BY d.orden)
     FROM card_destinos d WHERE d.card_id = c.id) AS destinos,
  (SELECT json_group_array(a.nombre ORDER BY a.orden)
     FROM card_archivos a WHERE a.card_id = c.id) AS nombres`;

/** Extensión en mayúsculas; sin extensión cuenta como `OTROS`. */
function extension(nombre: string): string {
  const i = nombre.lastIndexOf(".");
  return i > 0 && i < nombre.length - 1 ? nombre.slice(i + 1).toUpperCase() : "OTROS";
}

function resumen(f: FilaResumen, origen: string, ahora: number): ResumenCard {
  const nombres = JSON.parse(f.nombres) as string[];
  const por_tipo: Record<string, number> = {};
  for (const n of nombres) {
    const e = extension(n);
    por_tipo[e] = (por_tipo[e] ?? 0) + 1;
  }
  return {
    id: f.id,
    tipo: f.tipo,
    titulo: f.titulo,
    fecha: f.fecha,
    creado: f.creado,
    kpi: f.kpi,
    estado: f.estado,
    en_bandeja: f.en_bandeja === 1,
    nuevo: f.visto_en === null,
    // Desde que se generó, no desde que llegó al Worker: lo importado se pone rojo según su edad real.
    roja: f.estado === "por_reenviar" && Date.parse(f.generado) < ahora - MS_DIA,
    destinos: JSON.parse(f.destinos) as Destino[],
    miniatura: f.miniatura_token ? `${origen}/f/${f.miniatura_token}` : null,
    archivos: { total: nombres.length, por_tipo },
  };
}

/** Detalle de una tarjeta: una sola llamada a D1 (batch de tarjeta y archivos). */
export async function leerDetalle(db: D1Database, id: string, origen: string): Promise<DetalleCard | null> {
  const [tarjeta, archivos] = await db.batch([
    db
      .prepare(
        `SELECT c.id, c.tipo, c.titulo, c.fecha, c.creado, c.kpi, c.estado, c.en_bandeja, c.visto_en,
                c.miniatura_token, c.pie, c.pie_editado, c.texto_extra, c.link, c.confirmacion,
                c.generado, c.actualizado, ${SUBCONSULTAS}
           FROM cards c WHERE c.id = ?`,
      )
      .bind(id),
    db
      .prepare("SELECT nombre, mime, bytes, token_url FROM card_archivos WHERE card_id = ? ORDER BY orden")
      .bind(id),
  ]);
  const f = (tarjeta.results as FilaDetalle[])[0];
  if (!f) return null;
  const lista = (archivos.results as { nombre: string; mime: string; bytes: number; token_url: string }[]).map((a) => ({
    nombre: a.nombre,
    mime: a.mime,
    bytes: a.bytes,
    url: `${origen}/f/${a.token_url}`,
  }));
  return {
    ...resumen(f, origen, Date.now()),
    pie: f.pie,
    pie_editado: f.pie_editado === 1,
    texto_extra: f.texto_extra,
    link: f.link,
    confirmacion: f.confirmacion === 1,
    generado: f.generado,
    actualizado: f.actualizado,
    visto_en: f.visto_en,
    lista_archivos: lista,
  };
}

function diaValido(s: string): boolean {
  if (!DIA.test(s)) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

function decodificarCursor(s: string): { fecha: string; id: string } | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  let texto: string;
  try {
    texto = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(deBase64Url(s));
  } catch {
    return null;
  }
  const i = texto.indexOf("|");
  if (i < 0) return null;
  const fecha = texto.slice(0, i);
  const id = texto.slice(i + 1);
  return FECHA_UTC.test(fecha) && ID_CARD.test(id) ? { fecha, id } : null;
}

const escaparLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export const tarjetas = new Hono<Ambiente>();
tarjetas.use("/cards", exigirSesion);
tarjetas.use("/cards/*", exigirSesion);

tarjetas.get("/cards", async (c) => {
  const p = c.req.query();
  const malo = (campo: string) => c.json<Error400>({ error: `${campo} inválido`, campo }, 400);

  const vista = p.vista ?? "bandeja";
  if (vista !== "bandeja" && vista !== "historial") return malo("vista");
  const filtro = p.filtro ?? "todo";
  if (!["todo", "por_reenviar", "reenviadas", "avisos"].includes(filtro)) return malo("filtro");

  let limite = 30;
  if (p.limite !== undefined) {
    if (!/^\d{1,3}$/.test(p.limite)) return malo("limite");
    limite = Number(p.limite);
    if (limite < 1 || limite > 100) return malo("limite");
  }
  const cursor = p.cursor === undefined ? null : decodificarCursor(p.cursor);
  if (p.cursor !== undefined && !cursor) return malo("cursor");
  if (p.desde !== undefined && !diaValido(p.desde)) return malo("desde");
  if (p.hasta !== undefined && !diaValido(p.hasta)) return malo("hasta");
  if (p.desde !== undefined && p.hasta !== undefined && p.desde > p.hasta) return malo("desde");

  const cond: string[] = [];
  const args: (string | number)[] = [];
  if (vista === "bandeja") cond.push("c.en_bandeja = 1");
  if (filtro === "por_reenviar") cond.push("c.estado = 'por_reenviar'");
  else if (filtro === "reenviadas") cond.push("c.estado = 'reenviada'");
  else if (filtro === "avisos") cond.push("c.estado = 'aviso'");
  if (p.q !== undefined && plegar(p.q).trim() !== "") {
    cond.push("c.busqueda LIKE ? ESCAPE '\\'");
    args.push(`%${escaparLike(plegar(p.q).trim())}%`);
  }
  if (p.tipo) {
    cond.push("c.tipo = ?");
    args.push(p.tipo);
  }
  // Días de CDMX (UTC−6 fijo): [desde 06:00Z, día siguiente a hasta 06:00Z).
  if (p.desde !== undefined) {
    cond.push("c.fecha >= ?");
    args.push(`${p.desde}T06:00:00.000Z`);
  }
  if (p.hasta !== undefined) {
    const sig = new Date(Date.parse(`${p.hasta}T06:00:00.000Z`) + MS_DIA).toISOString();
    cond.push("c.fecha < ?");
    args.push(sig);
  }
  if (cursor) {
    cond.push("(c.fecha < ? OR (c.fecha = ? AND c.id < ?))");
    args.push(cursor.fecha, cursor.fecha, cursor.id);
  }

  const db = c.env.DB;
  const donde = cond.length ? `WHERE ${cond.join(" AND ")}` : "";
  // Una sola llamada a D1: la página y el contador viajan en el mismo batch.
  const [pagina, contador] = await db.batch([
    db
      .prepare(
        `SELECT c.id, c.tipo, c.titulo, c.fecha, c.creado, c.generado, c.kpi, c.estado, c.en_bandeja, c.visto_en,
                c.miniatura_token, ${SUBCONSULTAS}
           FROM cards c ${donde} ORDER BY c.fecha DESC, c.id DESC LIMIT ?`,
      )
      .bind(...args, limite + 1),
    db.prepare("SELECT count(*) AS n FROM cards WHERE estado = 'por_reenviar' AND en_bandeja = 1"),
  ]);

  const filas = pagina.results as FilaResumen[];
  const hayMas = filas.length > limite;
  const visibles = hayMas ? filas.slice(0, limite) : filas;
  const origen = new URL(c.req.url).origin;
  const ahora = Date.now();
  const ultima = visibles[visibles.length - 1];
  return c.json({
    cards: visibles.map((f) => resumen(f, origen, ahora)),
    siguiente: hayMas && ultima ? aBase64Url(new TextEncoder().encode(`${ultima.fecha}|${ultima.id}`)) : null,
    por_reenviar: (contador.results[0] as { n: number }).n,
  });
});

tarjetas.get("/cards/:id", async (c) => {
  const d = await leerDetalle(c.env.DB, c.req.param("id"), new URL(c.req.url).origin);
  return d ? c.json(d) : c.json({ error: "no encontrada" }, 404);
});

const MAX_PIE = 4000;

type Cambios = { pie?: string; visto?: true; destino?: { nombre: string; marcado: boolean } };

/** Revisa el cuerpo de PATCH; devuelve los cambios o el primer campo que no cuadra. */
function validarPatch(v: unknown): Cambios | Error400 {
  const mal = (campo: string): Error400 => ({ error: `${campo} inválido`, campo });
  if (!esObjeto(v)) return { error: "el cuerpo debe ser un objeto", campo: "cuerpo" };
  const cambios: Cambios = {};
  if (v.pie !== undefined) {
    if (typeof v.pie !== "string" || nfc(v.pie).length > MAX_PIE) return mal("pie");
    cambios.pie = nfc(v.pie);
  }
  if (v.visto !== undefined) {
    if (v.visto !== true) return mal("visto");
    cambios.visto = true;
  }
  if (v.destino !== undefined) {
    if (!esObjeto(v.destino)) return mal("destino");
    if (typeof v.destino.nombre !== "string") return mal("destino.nombre");
    if (typeof v.destino.marcado !== "boolean") return mal("destino.marcado");
    cambios.destino = { nombre: nfc(v.destino.nombre), marcado: v.destino.marcado };
  }
  if (cambios.pie === undefined && !cambios.visto && !cambios.destino) {
    return { error: "el cuerpo no trae pie, visto ni destino", campo: "cuerpo" };
  }
  return cambios;
}

type Previa = { tipo: string; titulo: string; pie: string; texto_extra: string | null; kpi: string | null };

// Tres llamadas a D1: lecturas (batch), escrituras (batch) y el detalle (batch).
tarjetas.patch("/cards/:id", async (c) => {
  const id = c.req.param("id");
  let cuerpo: unknown;
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json<Error400>({ error: "el cuerpo no es JSON", campo: "cuerpo" }, 400);
  }
  const cambios = validarPatch(cuerpo);
  if ("error" in cambios) return c.json(cambios, 400);

  const db = c.env.DB;
  const [tarjeta, destinos, archivos, nombreTipo] = await db.batch([
    db.prepare("SELECT tipo, titulo, pie, texto_extra, kpi FROM cards WHERE id = ?").bind(id),
    db.prepare("SELECT destino FROM card_destinos WHERE card_id = ? ORDER BY orden").bind(id),
    db.prepare("SELECT nombre FROM card_archivos WHERE card_id = ? ORDER BY orden").bind(id),
    db
      .prepare(
        `SELECT json_extract(t.value, '$.nombre') AS nombre FROM config, json_each(config.valor) AS t
          WHERE config.clave = 'tipos' AND json_extract(t.value, '$.id') = (SELECT tipo FROM cards WHERE id = ?)`,
      )
      .bind(id),
  ]);
  const previa = (tarjeta.results as Previa[])[0];
  if (!previa) return c.json({ error: "no encontrada" }, 404);
  const nombresDestino = (destinos.results as { destino: string }[]).map((d) => d.destino);
  if (cambios.destino && !nombresDestino.includes(cambios.destino.nombre)) {
    return c.json<Error400>({ error: "destino inválido: la tarjeta no lo tiene", campo: "destino.nombre" }, 400);
  }

  const ahora = ahoraISO();
  const lote: D1PreparedStatement[] = [];
  if (cambios.pie !== undefined) {
    const busqueda = textoBusqueda(
      { titulo: previa.titulo, pie: cambios.pie, texto_extra: previa.texto_extra, kpi: previa.kpi },
      nombresDestino,
      (archivos.results as { nombre: string }[]).map((a) => a.nombre),
      (nombreTipo.results[0] as { nombre: string } | undefined)?.nombre ?? previa.tipo,
    );
    lote.push(
      db.prepare("UPDATE cards SET pie = ?2, pie_editado = 1, busqueda = ?3, actualizado = ?4 WHERE id = ?1").bind(id, cambios.pie, busqueda, ahora),
    );
  }
  if (cambios.visto) {
    lote.push(db.prepare("UPDATE cards SET visto_en = COALESCE(visto_en, ?2) WHERE id = ?1").bind(id, ahora));
  }
  if (cambios.destino) {
    lote.push(
      db
        .prepare("UPDATE card_destinos SET marcado_en = ?3, marcado_por = 'app' WHERE card_id = ?1 AND destino = ?2")
        .bind(id, cambios.destino.nombre, cambios.destino.marcado ? ahora : null),
    );
  }
  lote.push(recalcularEstado(db, id));
  await db.batch(lote);

  const d = await leerDetalle(db, id, new URL(c.req.url).origin);
  return d ? c.json(d) : c.json({ error: "no encontrada" }, 404);
});
