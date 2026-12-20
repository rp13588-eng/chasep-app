// Consulta de Pregúntale: Icebreakers por subterritorio o en total, un mes o el año acumulado, contra el año anterior.
// Fuente: el data.json público del dashboard (el del encabezado); si no contesta, la copia historico/icebreakers.json de R2,
// que es el estado de la Mac (sin subterritorio: solo la red de cada distribuidor). Solo lectura.
import { agruparIcebreakers, cifra, SIN_CLASIFICAR, type SubIce } from "../encabezados";
import { buscarGrupo, clave, porcentaje } from "../historico";
import { type CacheR2, difEntero, entero, leerJson, MESES_LARGOS, mayusc } from "./r2";
import { type Presupuesto, type TablaConsulta, tablaVacia } from "./tabla";

export type EntradaIcebreakers = { anio: number; mes: number; por: "subterritorio" | "total"; subterritorios?: string[] };

export const HERR_ICEBREAKERS = {
  name: "icebreakers",
  description:
    "Icebreakers (cantidad) por subterritorio o en total, contra el mismo periodo del año anterior (Año anterior, Dif. y %). " +
    "anio y mes: 1 a 12, o 0 para enero al último mes cargado de ese año. El mes en curso va parcial y se compara con el mismo tramo del año anterior. " +
    "subterritorios: solo esos (por ejemplo los de un líder), con su renglón Total; vacío = todos, y el Total es de todo el territorio.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      anio: { type: "integer", description: "Año, por ejemplo 2026." },
      mes: { type: "integer", description: "1 a 12, o 0 = acumulado de enero al último mes cargado." },
      por: { type: "string", enum: ["subterritorio", "total"] },
      subterritorios: { type: "array", items: { type: "string" }, description: "Nombres de subterritorios; vacío = todos." },
    },
    required: ["anio", "mes", "por", "subterritorios"],
    additionalProperties: false,
  },
} as const;

const ruta = "#/reporte/icebreakers";
const TITULO = "Icebreakers";
const FUENTE = "Dashboard Icebreakers";

/** icebreakers.json (el estado de ice.py) como el data.json del dashboard: meses desde 2025-01, cada distribuidor con su red como "sub". */
export function desdeEstado(s: any): any | null {
  const p = s?.partial;
  const ym = typeof p?.ym === "string" ? /^(\d{4})-(\d{1,2})$/.exec(p.ym) : null;
  if (!ym || !s.cum || typeof s.cum !== "object") return null;
  const py = Number(ym[1]);
  const pm = Number(ym[2]);
  const meses: string[] = [];
  const por: Record<string, Record<string, number> | null> = {};
  for (let y = 2025, m = 1; y < py || (y === py && m <= pm); m++) {
    if (m > 12) { m = 1; y++; if (y > py) break; }
    const k = `${y}-${String(m).padStart(2, "0")}`;
    const cur = s.cum?.[String(y)]?.[String(m)];
    const prev = m === 1 ? {} : s.cum?.[String(y)]?.[String(m - 1)];
    let v: Record<string, number> | null = null;
    if (y === py && m === pm && !p.closed) v = { ...(p.mtd ?? {}) };
    else if (cur && prev) {
      v = {};
      for (const id of new Set([...Object.keys(cur), ...Object.keys(prev)])) v[id] = (Number(cur[id]) || 0) - (Number(prev[id]) || 0);
    } else if (s.overrides?.[k]?.v) v = { ...s.overrides[k].v };
    meses.push(k);
    por[k] = v;
  }
  const ids = new Set<string>();
  for (const v of Object.values(por)) for (const [id, n] of Object.entries(v ?? {})) if (n) ids.add(id);
  const dist = [...ids].sort().map((id) => ({
    id, sub: typeof s.prem?.[id] === "string" ? s.prem[id] : SIN_CLASIFICAR,
    m: meses.map((k) => (por[k] ? Number(por[k]![id]) || 0 : null)),
  }));
  return { corte: String(p.asof ?? ""), mes_actual: p.ym, mes_cerrado: p.closed === true, meses, dist, prev_same: p.prev_same ?? {}, respaldo: true };
}

export async function consultarIcebreakers(p: Presupuesto, cache: CacheR2, e: EntradaIcebreakers): Promise<TablaConsulta> {
  const faltan: string[] = [];
  const vacia = (): TablaConsulta => ({ ...tablaVacia(TITULO, FUENTE, faltan), resumen: faltan.join(" "), ruta });

  const crudo = await leerJson(p.env, cache, "icebreakers");
  const d = Array.isArray(crudo?.dist) && Array.isArray(crudo?.meses) ? crudo : desdeEstado(crudo);
  if (!d || !Array.isArray(d.meses) || !Array.isArray(d.dist) || !/^\d{4}-\d{2}$/.test(String(d.mes_actual ?? ""))) {
    faltan.push("No pude leer los datos de Icebreakers.");
    return vacia();
  }
  const respaldo = d.respaldo === true;
  const fuente = respaldo ? "Icebreakers (copia de respaldo)" : FUENTE;
  const cargados: string[] = (d.meses as string[]).filter((_, k) => d.dist.some((x: any) => x?.m?.[k] !== null && x?.m?.[k] !== undefined));
  if (!cargados.length) {
    faltan.push("Todavía no hay meses de Icebreakers cargados.");
    return vacia();
  }
  const hay = `Hay datos de ${cargados[0]} a ${cargados.at(-1)}.`;
  const anio = Math.trunc(Number(e.anio));
  const mes = Math.trunc(Number(e.mes));
  if (!Number.isInteger(mes) || mes < 0 || mes > 12) {
    faltan.push("El mes debe ser de 1 a 12, o 0 para el acumulado del año.");
    return vacia();
  }
  const delAnio = cargados.filter((k) => k.startsWith(`${anio}-`));
  if (!delAnio.length) {
    faltan.push(`No hay datos de Icebreakers de ${Number.isFinite(anio) ? anio : "ese año"}. ${hay}`);
    return vacia();
  }
  const m = mes === 0 ? Number(delAnio.at(-1)!.slice(5)) : mes;
  const ym = `${anio}-${String(m).padStart(2, "0")}`;
  if (mes > 0 && !cargados.includes(ym)) {
    faltan.push(`No hay datos de Icebreakers de ${MESES_LARGOS[m - 1]} ${anio}. ${hay}`);
    return vacia();
  }

  const g = agruparIcebreakers(d, anio, m);
  const medida = (c: { mes: SubIce["mes"]; anio: SubIce["anio"] }) => (mes === 0 ? c.anio : c.mes);
  // El periodo contra el que se compara (mismo mes o enero a ese mes del año anterior) tiene que estar cargado; el mes abierto va contra prev_same.
  const sinComparar: string[] = [];
  for (let mm = mes === 0 ? 1 : m; mm <= m; mm++) {
    const abierto = d.mes_cerrado !== true && `${anio}-${String(mm).padStart(2, "0")}` === d.mes_actual;
    const k = `${anio - 1}-${String(mm).padStart(2, "0")}`;
    if (!abierto && !cargados.includes(k)) sinComparar.push(k);
  }
  if (sinComparar.length) faltan.push(`No hay datos de ${mes === 0 ? `enero a ${MESES_LARGOS[m - 1]} de ` : `${MESES_LARGOS[m - 1]} de `}${anio - 1} para comparar. ${hay}`);
  const celdas = (c: SubIce["mes"]) =>
    sinComparar.length ? [entero(c.actual), "—", "—", "—"] : [entero(c.actual), entero(c.anterior), difEntero(c.actual - c.anterior), porcentaje(c.pct)];
  // Solo los subterritorios pedidos (por nombre, aunque venga dictado); su Total es la suma de ellos.
  const pedidos = (Array.isArray(e.subterritorios) ? e.subterritorios : []).filter((x) => typeof x === "string" && x.trim()).slice(0, 30);
  let elegidos: Set<string> | null = null;
  if (pedidos.length) {
    elegidos = new Set();
    const nombres = g.subs.map((x) => x.sub);
    for (const n of pedidos) {
      const h = buscarGrupo(clave(n), nombres);
      if (h) elegidos.add(h);
      else faltan.push(`No encontré ${n} en los subterritorios de Icebreakers.`);
    }
    if (!elegidos.size) return vacia();
  }
  const subs = g.subs.filter((x) => (elegidos ? elegidos.has(x.sub) : medida(x).actual || medida(x).anterior)).sort(
    (a, b) => (a.sub === SIN_CLASIFICAR ? 1 : 0) - (b.sub === SIN_CLASIFICAR ? 1 : 0) || medida(b).actual - medida(a).actual || a.sub.localeCompare(b.sub),
  );
  const suma = elegidos
    ? cifra(subs.reduce((t, x) => t + medida(x).actual, 0), subs.reduce((t, x) => t + medida(x).anterior, 0))
    : medida(g.total);
  const etiquetaTotal = elegidos ? `Total (${subs.length} subterritorios)` : "Total";
  const filas = e.por === "total" && !elegidos ? [{ grupo: "Total", celdas: celdas(suma), barra: null as number | null }] : subs.map((s) => ({ grupo: s.sub, celdas: celdas(medida(s)), barra: null as number | null }));
  // Por subterritorio, siempre con el renglón Total al final.
  if ((e.por !== "total" || elegidos) && subs.length >= 2) filas.push({ grupo: etiquetaTotal, celdas: celdas(suma), barra: null });
  const periodo = mes === 0 ? (m === 1 ? `enero ${anio}` : `enero a ${MESES_LARGOS[m - 1]} ${anio}`) : `${MESES_LARGOS[m - 1]} ${anio}`;

  const notas: string[] = [];
  if (mes === 0) notas.push(`Acumulado de ${periodo}.`);
  const corte = String(d.corte ?? "") || null;
  // El mes abierto del corte entra en la consulta si se pidió ese mes, o el acumulado de su año.
  if (d.mes_cerrado !== true && ym === d.mes_actual) {
    const dia = corte && /^\d{4}-\d{2}-\d{2}/.test(corte) ? Number(corte.slice(8, 10)) : null;
    notas.push(`${mayusc(MESES_LARGOS[m - 1])} es parcial${dia ? ` (al ${dia} de ${MESES_LARGOS[m - 1]})` : ""} y se compara con el mismo tramo del año anterior.`);
  }
  if (respaldo) notas.push("Datos de la copia de respaldo (el dashboard no contestó): sin subterritorio, van por red.");
  const esTot = (f: { grupo: string }) => f.grupo.startsWith("Total");
  const resumen = [...filas.filter(esTot), ...filas.filter((f) => !esTot(f))].slice(0, 4).map((f) => `${f.grupo}: ${f.celdas[0]} (${f.celdas[3]} vs año anterior)`).join("; ");
  return {
    id: "", titulo: `${TITULO} · ${periodo}`, columnas: [respaldo ? "Red" : e.por === "total" && !elegidos ? "Grupo" : "Subterritorio", "Icebreakers", "Año anterior", "Dif.", "%"],
    filas, nota: notas.join(" ") || null, faltan, resumen: `${resumen}.`, fuente, corte, ruta,
  };
}
