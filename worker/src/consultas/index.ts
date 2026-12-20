// Registro de las herramientas de Pregúntale: las 7 definiciones (orden fijo: la caché del system depende de él) y
// el despacho que valida la entrada con zod, corre la consulta y la devuelve en texto para Claude.
import { z } from "zod";
import { consultarBudget, HERR_BUDGET } from "./budget";
import { consultarComprasVentas, HERR_COMPRAS_VENTAS } from "./compras-ventas";
import { consultarFinanciamiento, HERR_FINANCIAMIENTO } from "./financiamiento";
import { consultarHycite, HERR_HYCITE } from "./hycite";
import { consultarIcebreakers, HERR_ICEBREAKERS } from "./icebreakers";
import { consultarOficina, HERR_OFICINA } from "./oficina";
import { consultarRadiografia, HERR_RADIOGRAFIA } from "./radiografia";
import type { CacheR2 } from "./r2";
import { type Presupuesto, SinMargen, type TablaConsulta, textoTabla } from "./tabla";

export type { CacheR2 } from "./r2";
export type { Presupuesto, TablaConsulta } from "./tabla";

/** No cambiar el orden: la caché del prompt depende de que las herramientas vayan siempre igual. */
export const HERRAMIENTAS = [HERR_COMPRAS_VENTAS, HERR_BUDGET, HERR_HYCITE, HERR_ICEBREAKERS, HERR_RADIOGRAFIA, HERR_FINANCIAMIENTO, HERR_OFICINA] as const;

export type CtxConsulta = { presupuesto: Presupuesto; cache: CacheR2; siguiente: () => string };

const textos = z.array(z.string());
/** Un esquema zod por herramienta, con las mismas claves, tipos y enums que su `input_schema` (una prueba lo comprueba). */
export const ESQUEMAS_ENTRADA = {
  compras_ventas: z.strictObject({
    fuente: z.enum(["compras", "ventas"]),
    por: z.enum(["red", "subterritorio", "compania", "distribuidor"]),
    grupos: textos,
    periodos: textos,
    vista: z.enum(["total", "mes_a_mes"]),
    orden: z.enum(["ninguno", "mayor", "menor"]),
    limite: z.int(),
  }),
  budget: z.strictObject({ grupos: textos, cortes: textos, desde: z.string(), hasta: z.string() }),
  hycite_mexico: z.strictObject({ anio: z.int(), mes: z.int(), vista: z.enum(["ranking", "total"]), limite: z.int(), directores: textos }),
  icebreakers: z.strictObject({ anio: z.int(), mes: z.int(), por: z.enum(["subterritorio", "total"]), subterritorios: z.array(z.string()) }),
  radiografia: z.strictObject({}),
  financiamiento: z.strictObject({ red: z.enum(["chasep", "mejab", "ambas"]), periodos: textos, por: z.enum(["red", "subterritorio"]), riesgo: z.boolean() }),
  oficina: z.strictObject({ sucursal: z.string(), quincenas: z.int(), detalle: z.enum(["totales", "gastos"]) }),
} as const;

type Nombre = keyof typeof ESQUEMAS_ENTRADA;
export type ResultadoHerramienta = { texto: string; tabla: TablaConsulta | null; error: boolean };

const falla = (texto: string): ResultadoHerramienta => ({ texto, tabla: null, error: true });

export async function ejecutarHerramienta(ctx: CtxConsulta, nombre: string, entrada: unknown): Promise<ResultadoHerramienta> {
  if (!Object.hasOwn(ESQUEMAS_ENTRADA, nombre)) return falla(`No existe la herramienta "${nombre}". Usa solo las que tienes.`);
  const n = nombre as Nombre;
  const v = ESQUEMAS_ENTRADA[n].safeParse(entrada);
  if (!v.success) {
    const motivo = v.error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ");
    return falla(`Entrada inválida para ${n} (${motivo}). Corrígela y vuelve a pedirla.`);
  }
  const e = v.data as any;
  const p = ctx.presupuesto;
  try {
    const tabla: TablaConsulta =
      n === "compras_ventas" ? await consultarComprasVentas(p, e)
      : n === "budget" ? await consultarBudget(p, e)
      : n === "hycite_mexico" ? await consultarHycite(p, ctx.cache, e)
      : n === "icebreakers" ? await consultarIcebreakers(p, ctx.cache, e)
      : n === "radiografia" ? await consultarRadiografia(p, ctx.cache)
      : n === "financiamiento" ? await consultarFinanciamiento(p, e)
      : await consultarOficina(p, e);
    tabla.id = ctx.siguiente();
    return { texto: textoTabla(tabla), tabla, error: false };
  } catch (err) {
    if (err instanceof SinMargen) return falla("Sin margen para más consultas en esta pregunta: contesta con lo que ya tienes.");
    console.error(`consulta ${n} falló`, err);
    return falla("La consulta falló.");
  }
}
