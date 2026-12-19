// Consulta de Pregúntale: HyCite México (el correo "Mexico Purchase Growth", historico/crecimiento.json de R2), por director.
// Ranking o total de un mes o del año acumulado hasta el corte, contra el mismo periodo del año anterior. Solo lectura.
import { cifra, type Cifra, cifrasHycite, MEJAB, CHASEP, nombreHycite, sinDirectorHycite } from "../encabezados";
import { dinero, porcentaje } from "../historico";
import { type CacheR2, difDinero, leerJson, MESES_LARGOS, mayusc } from "./r2";
import { type Presupuesto, type TablaConsulta, tablaVacia } from "./tabla";

export { type CacheR2, leerJson } from "./r2";

export type EntradaHycite = { anio: number; mes: number; vista: "ranking" | "total"; limite: number };

export const HERR_HYCITE = {
  name: "hycite_mexico",
  description:
    "HyCite México (correo Mexico Purchase Growth): compras por director contra el mismo periodo del año anterior (Año anterior, Dif. y %). " +
    "anio: 2020 en adelante (2020 solo trae el año completo). mes: 1 a 12, o 0 para el año acumulado hasta el corte. " +
    "vista \"ranking\": los primeros lugares (limite, 0 = 10, máximo 30) más CHASEP y MEJAB siempre; \"total\": total de México, CHASEP y MEJAB.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      anio: { type: "integer", description: "Año, por ejemplo 2026." },
      mes: { type: "integer", description: "1 a 12, o 0 = año acumulado hasta el corte." },
      vista: { type: "string", enum: ["ranking", "total"] },
      limite: { type: "integer", description: "Cuántos lugares del ranking; 0 = 10; máximo 30." },
    },
    required: ["anio", "mes", "vista", "limite"],
    additionalProperties: false,
  },
} as const;

const MAX_LIMITE = 30;
const ruta = "#/reporte/hycite";
const TITULO = "HyCite México";
const FUENTE = "HyCite · Mexico Purchase Growth";

type Fila = { id: string; nombre: string; c: Cifra; lugar: number | null };

export async function consultarHycite(p: Presupuesto, cache: CacheR2, e: EntradaHycite): Promise<TablaConsulta> {
  const faltan: string[] = [];
  const vacia = (t = TITULO): TablaConsulta => ({ ...tablaVacia(t, FUENTE, faltan), resumen: faltan.join(" "), ruta });

  const j = await leerJson(p.env, cache, "crecimiento");
  const años = j?.years && typeof j.years === "object" ? Object.keys(j.years).map(Number).filter(Number.isInteger).sort((a, b) => a - b) : [];
  if (!años.length) {
    faltan.push("No pude leer el histórico de HyCite México.");
    return vacia();
  }
  const anio = Math.trunc(Number(e.anio));
  const mes = Math.trunc(Number(e.mes));
  const hay = `Hay datos de ${años[0]} a ${años.at(-1)}.`;
  const y = j.years[String(anio)];
  if (!y || !Array.isArray(y.T) || !y.T.length) {
    faltan.push(`No hay datos de HyCite México de ${Number.isFinite(anio) ? anio : "ese año"}. ${hay}`);
    return vacia();
  }
  if (!Number.isInteger(mes) || mes < 0 || mes > 12) {
    faltan.push("El mes debe ser de 1 a 12, o 0 para el año acumulado.");
    return vacia();
  }
  const cur = Number.isInteger(y.cur) && y.cur >= 0 && y.cur <= 11 ? (y.cur as number) : 11;
  const anual = y.annualOnly === true;
  if (anual && mes > 0) {
    faltan.push(`De ${anio} HyCite solo publica el total del año (solo anual), sin meses. Pide el año acumulado (mes 0).`);
    return vacia();
  }
  if (mes > cur + 1) {
    faltan.push(`De ${anio} hay meses de enero a ${MESES_LARGOS[cur]}.`);
    return vacia();
  }

  const desde = mes === 0 ? 0 : mes - 1;
  const hasta = mes === 0 ? cur : mes - 1;
  const valor = (x: any): Cifra => (anual ? cifra(Number(x?.y?.[1]) || 0, Number(x?.y?.[0]) || 0) : cifrasHycite(x, desde, hasta));
  const todas: Fila[] = y.T.map((x: any) => ({ id: String(x?.id ?? ""), nombre: nombreHycite(x), c: valor(x), lugar: null }));
  const ranqueadas = todas.filter((t) => !sinDirectorHycite(t)).sort((a, b) => b.c.actual - a.c.actual || a.nombre.localeCompare(b.nombre));
  ranqueadas.forEach((t, i) => (t.lugar = i + 1));
  const otros = todas.filter(sinDirectorHycite);
  const suma = (k: "actual" | "anterior") => todas.reduce((s, t) => s + t.c[k], 0);
  const total: Fila = { id: "TOTAL", nombre: "Total México", c: cifra(suma("actual"), suma("anterior")), lugar: null };
  const propios = ranqueadas.filter((t) => t.id === CHASEP || t.id === MEJAB);

  let filas: Fila[];
  if (e.vista === "total") {
    filas = [total, ...propios];
  } else {
    const lim = Math.min(MAX_LIMITE, Number(e.limite) > 0 ? Math.trunc(Number(e.limite)) : 10);
    const primeros = ranqueadas.slice(0, lim);
    filas = [...primeros, ...propios.filter((t) => !primeros.includes(t)), ...otros];
  }

  const celdas = (f: Fila) => [
    f.lugar === null ? "—" : String(f.lugar),
    dinero(f.c.actual),
    dinero(f.c.anterior),
    difDinero(f.c.actual - f.c.anterior),
    porcentaje(f.c.pct),
  ];
  const periodo = mes === 0 ? (cur === 0 ? `enero ${anio}` : `enero a ${MESES_LARGOS[cur]} ${anio}`) : `${MESES_LARGOS[mes - 1]} ${anio}`;
  const notas: string[] = [];
  if (mes === 0 && !anual) notas.push(`Acumulado de ${periodo}.`);
  if (mes === 0 && anual) notas.push(`Total de ${anio}.`);
  const corte = typeof y.cutDate === "string" && y.cutDate ? y.cutDate : null;
  // Con corte distinto del día 1, el último mes cargado es parcial (como en el dashboard).
  if (!anual && y.cutDay !== 1 && (mes === 0 || mes - 1 === cur)) {
    const dia = corte && /^\d{4}-\d{2}-\d{2}$/.test(corte) ? Number(corte.slice(8)) : null;
    notas.push(`${mayusc(MESES_LARGOS[cur])} es parcial${dia ? ` (al ${dia} de ${MESES_LARGOS[cur]})` : ""}: no es un mes cerrado.`);
  }
  const resumen = filas.filter((f) => f.id !== "OTROS").slice(0, 3).map((f) => `${f.lugar ? `${f.lugar}. ` : ""}${f.nombre}: ${dinero(f.c.actual)} (${porcentaje(f.c.pct)} vs año anterior)`).join("; ");
  return {
    id: "", titulo: `${TITULO} · ${periodo}`, columnas: ["Director", "Lugar", "Compras", "Año anterior", "Dif.", "%"],
    filas: filas.map((f) => ({ grupo: f.nombre, celdas: celdas(f), barra: null })),
    nota: notas.join(" ") || null, faltan, resumen: `${resumen}.`, fuente: FUENTE, corte, ruta,
  };
}
