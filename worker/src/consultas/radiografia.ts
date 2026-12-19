// Consulta de Pregúntale: el resumen de la radiografía del territorio (historico/radiografia.json de R2). Solo lectura.
import { crecimiento, dinero, porcentaje } from "../historico";
import { type CacheR2, difDinero, difEntero, entero, leerJson } from "./r2";
import { type Presupuesto, type TablaConsulta, tablaVacia } from "./tabla";

export const HERR_RADIOGRAFIA = {
  name: "radiografia",
  description: "Resumen de la radiografía del territorio: corte, distribuidores activos, compras, órdenes y reclutamiento del año contra el año anterior, último mes y alertas.",
  strict: true,
  input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
} as const;

const TITULO = "Radiografía del territorio";
const FUENTE = "Radiografía";

const par = (v: unknown): [number, number] | null =>
  Array.isArray(v) && v.length >= 2 && Number.isFinite(Number(v[0])) && Number.isFinite(Number(v[1])) ? [Number(v[0]), Number(v[1])] : null;

export async function consultarRadiografia(p: Presupuesto, cache: CacheR2): Promise<TablaConsulta> {
  const j = await leerJson(p.env, cache, "radiografia");
  if (!j || typeof j !== "object") {
    const faltan = ["No pude leer la radiografía del territorio."];
    return { ...tablaVacia(TITULO, FUENTE, faltan), resumen: faltan[0] };
  }
  const filas: { grupo: string; celdas: string[]; barra: number | null }[] = [];
  // En el archivo cada par va [año anterior, año actual].
  const comparar = (grupo: string, v: unknown, d: (n: number) => string, dd: (n: number) => string) => {
    const x = par(v);
    if (x) filas.push({ grupo, celdas: [d(x[1]), d(x[0]), dd(x[1] - x[0]), porcentaje(crecimiento(x[1], x[0]))], barra: null });
  };
  const sola = (grupo: string, valor: string) => filas.push({ grupo, celdas: [valor, "—", "—", "—"], barra: null });
  if (Number.isFinite(Number(j.distribuidores))) sola("Distribuidores activos", entero(Number(j.distribuidores)));
  comparar("Compras del territorio, año a la fecha", j.territorio_ytd, dinero, difDinero);
  comparar("Órdenes, año a la fecha", j.ordenes_ytd, entero, difEntero);
  comparar("Reclutamiento, año a la fecha", j.recl_ytd, entero, difEntero);
  if (Number.isFinite(Number(j.ultimo_mes_territorio))) sola(`Compras del territorio, ${String(j.ultimo_mes ?? "último mes")}`, dinero(Number(j.ultimo_mes_territorio)));
  if (Number.isFinite(Number(j.alertas))) sola("Alertas", entero(Number(j.alertas)));
  const porTipo = j.alertas_por_tipo && typeof j.alertas_por_tipo === "object" ? Object.entries(j.alertas_por_tipo).filter(([, n]) => Number.isFinite(Number(n))) : [];
  for (const [tipo, n] of porTipo) sola(`Alertas · ${String(tipo).slice(0, 60)}`, entero(Number(n)));
  const corte = j.corte !== undefined && j.corte !== null ? String(j.corte) : null;
  const fecha = typeof j.fecha_reporte === "string" && j.fecha_reporte ? j.fecha_reporte : null;
  return {
    id: "", titulo: TITULO, columnas: ["Indicador", "Actual", "Año anterior", "Dif.", "%"], filas,
    nota: fecha ? `Reporte de HyCite del ${fecha}.` : null, faltan: filas.length ? [] : ["La radiografía no trae cifras."],
    resumen: `${filas.slice(0, 4).map((f) => `${f.grupo}: ${f.celdas[0]}`).join("; ")}.`, fuente: FUENTE, corte, ruta: null,
  };
}
