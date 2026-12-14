// Datos de los pendientes sin Hono ni auth: /ingest los importa de aquí (pendientes.ts importa auth.ts, que importa ingest.ts: ciclo).

export const MAX_TEXTO = 200;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** "AAAA-MM-DD" que existe de verdad (no "2026-02-31"). */
export const fechaValida = (f: unknown): f is string =>
  typeof f === "string" && FECHA.test(f) && !isNaN(Date.parse(`${f}T00:00:00Z`)) && new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) === f;

const VENCE = /^(.*?) · vence (\d{4}-\d{2}-\d{2})$/;

/** Las líneas del pie que empiezan con "- " o "• ". ` · vence AAAA-MM-DD` al final pasa a fecha_limite (una fecha inválida se queda en el texto). */
export function lineasDePendientes(pie: string): { texto: string; fecha_limite: string | null }[] {
  const vistos = new Set<string>();
  const salida: { texto: string; fecha_limite: string | null }[] = [];
  for (const crudo of pie.split(/\r?\n/)) {
    const linea = crudo.trim();
    if (!linea.startsWith("- ") && !linea.startsWith("• ")) continue;
    let texto = linea.slice(2).trim();
    let fecha: string | null = null;
    const m = VENCE.exec(texto);
    if (m && m[1].trim() && fechaValida(m[2])) {
      texto = m[1].trim();
      fecha = m[2];
    }
    texto = texto.slice(0, MAX_TEXTO).trim();
    if (!texto || vistos.has(texto)) continue;
    vistos.add(texto);
    salida.push({ texto, fecha_limite: fecha });
  }
  return salida;
}

/** Días en que un texto de WhatsApp ya anotado (abierto, hecho o borrado) no vuelve a entrar desde otro meta. */
export const DIAS_DUPLICADO_WHATSAPP = 14;

/**
 * Las líneas de un meta de WhatsApp pasan a filas. Las abiertas de ese meta que ya no están en el pie se borran;
 * las hechas o descartadas no reviven (UNIQUE + DO NOTHING). Un texto que ya entró de WhatsApp en los últimos 14 días,
 * con este meta o con otro, no se repite. Devuelve cuántas líneas tomó.
 */
export async function guardarDeWhatsapp(env: Cloudflare.Env, metaId: string, pie: string, ahoraMs: number): Promise<number> {
  const lineas = lineasDePendientes(pie);
  const nuevos = new Set(lineas.map((l) => l.texto));
  const { results } = await env.DB
    .prepare("SELECT id, texto FROM pendientes WHERE origen = 'whatsapp' AND origen_id = ? AND hecho IS NULL AND descartado IS NULL")
    .bind(metaId)
    .all<{ id: number; texto: string }>();
  const creado = new Date(ahoraMs).toISOString();
  const desde = new Date(ahoraMs - DIAS_DUPLICADO_WHATSAPP * 86_400_000).toISOString();
  const lote = [
    ...results.filter((r) => !nuevos.has(r.texto)).map((r) => env.DB.prepare("DELETE FROM pendientes WHERE id = ?").bind(r.id)),
    ...lineas.map((l) =>
      env.DB
        .prepare(
          `INSERT INTO pendientes (texto, fecha_limite, origen, origen_id, creado)
           SELECT ?1, ?2, 'whatsapp', ?3, ?4
            WHERE NOT EXISTS (SELECT 1 FROM pendientes WHERE origen = 'whatsapp' AND texto = ?1 AND creado >= ?5)
           ON CONFLICT DO NOTHING`,
        )
        .bind(l.texto, l.fecha_limite, metaId, creado, desde),
    ),
  ];
  if (lote.length) await env.DB.batch(lote);
  return lineas.length;
}
