// Consulta de Pregúntale: parámetros financieros (fin_territorio, fin_dist, fin_riesgo). Solo lectura, a lo más 2 consultas a D1.
// Por subterritorio: Σ financiadas ÷ Σ totales de fin_dist con hist_dist.sub (igual que `mis-avisos-datos.ts`).
// Con varios periodos, "Dif. vs anterior" son los puntos de Financiamiento % contra el periodo anterior de la misma red o subterritorio.
import { dinero, nombreMes, porcentaje } from "../historico";
import { type Presupuesto, puntos, type TablaConsulta, tablaVacia } from "./tabla";

export type EntradaFinanciamiento = { red: "chasep" | "mejab" | "ambas"; periodos: string[]; por: "red" | "subterritorio"; riesgo: boolean };

export const HERR_FINANCIAMIENTO = {
  name: "financiamiento",
  description:
    "Parámetros financieros de HyCite: Financiamiento %, Reserva, Mora 0–30, Mora 31+ y órdenes financiadas y totales, por red o por subterritorio. " +
    "periodos: meses AAAAMM; vacío = los últimos 6. Por subterritorio solo hay financiamiento y órdenes (suma de sus distribuidores). " +
    "riesgo: true devuelve en su lugar los distribuidores en riesgo de la última fecha.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      red: { type: "string", enum: ["chasep", "mejab", "ambas"] },
      periodos: { type: "array", items: { type: "string" }, description: "AAAAMM; vacío = los últimos 6." },
      por: { type: "string", enum: ["red", "subterritorio"] },
      riesgo: { type: "boolean", description: "true = distribuidores en riesgo de la última fecha." },
    },
    required: ["red", "periodos", "por", "riesgo"],
    additionalProperties: false,
  },
} as const;

const MAX_PERIODOS = 24;
const MAX_FILAS = 60;
const ULTIMOS = 6;
const fuente = "Parámetros financieros";
const ruta = "#/financiero";

type FilaTerritorio = { red: string; periodo: string; financiamiento: number | null; reserva: number | null; mor030: number | null; mor31: number | null; ord_fin: number | null; ord_tot: number | null; dist_dudoso: number };
type FilaSub = { sub: string | null; red: string; periodo: string; a: number; b: number };

const mes = (periodo: string) => nombreMes(periodo.replace("-", ""));
const pct = (n: number | null) => porcentaje(n, false);
const entero = (n: number | null) => (n === null ? "—" : Math.round(n).toLocaleString("en-US"));
const redes = (r: EntradaFinanciamiento["red"]) => (r === "chasep" ? ["chasep"] : r === "mejab" ? ["mejab"] : ["chasep", "mejab"]);

async function riesgo(p: Presupuesto): Promise<TablaConsulta> {
  const titulo = "Distribuidores en riesgo";
  const { results } = await p.env.DB.prepare(
    // El correo solo trae el número; el nombre y el subterritorio salen de la estructura (hist_dist).
    `SELECT r.fecha, r.dist, r.rank, r.calculado, r.cxc, r.reserva_pct, h.nombre, h.sub FROM fin_riesgo r
       LEFT JOIN hist_dist h ON CAST(h.dist AS TEXT) = CAST(r.dist AS TEXT)
      WHERE r.fecha = (SELECT MAX(fecha) FROM fin_riesgo) AND r.en_riesgo = 1 ORDER BY CAST(r.dist AS INTEGER), r.dist`,
  ).all<{ fecha: string; dist: string; rank: string | null; calculado: number; cxc: number | null; reserva_pct: number | null; nombre: string | null; sub: string | null }>();
  if (!results.length) {
    const faltan = ["No hay distribuidores en riesgo cargados (o todavía no llega el correo de fortalecimiento de la red)."];
    return { ...tablaVacia(titulo, fuente, faltan), resumen: faltan[0], ruta };
  }
  const filas = results.slice(0, MAX_FILAS).map((r) => ({
    grupo: r.dist, celdas: [r.nombre ?? "—", r.sub ?? "—", r.rank ?? "—", r.cxc === null ? "—" : dinero(r.cxc), pct(r.reserva_pct)], barra: null,
  }));
  const notas = [`Del correo del ${results[0].fecha}; el riesgo cubre las dos redes.`];
  if (results.some((r) => r.calculado)) notas.push("En algunos el riesgo es calculado (reserva menor a 15%): el Excel no traía el estado.");
  if (results.length > MAX_FILAS) notas.push(`Mostrando ${MAX_FILAS} de ${results.length} filas.`);
  return {
    id: "", titulo, columnas: ["Distribuidor", "Nombre", "Subterritorio", "Rank", "CxC", "Reserva %"], filas, nota: notas.join(" "), faltan: [],
    resumen: `${results.length} distribuidores en riesgo al ${results[0].fecha}.`, fuente, corte: results[0].fecha, ruta,
  };
}

export async function consultarFinanciamiento(p: Presupuesto, entrada: EntradaFinanciamiento): Promise<TablaConsulta> {
  if (entrada.riesgo) return riesgo(p);
  const porSub = entrada.por === "subterritorio";
  const titulo = porSub ? "Financiamiento por subterritorio" : "Financiamiento por red";
  const faltan: string[] = [];
  const vacia = () => ({ ...tablaVacia(titulo, fuente, faltan), resumen: faltan.join(" ") || "No hay datos para esa consulta.", ruta });
  const rs = redes(entrada.red);

  const todas = (
    await p.env.DB.prepare(
      `SELECT red, periodo, financiamiento, reserva, mor030, mor31, ord_fin, ord_tot, dist_dudoso FROM fin_territorio WHERE red IN (${rs.map(() => "?").join(",")}) ORDER BY periodo, red`,
    ).bind(...rs).all<FilaTerritorio>()
  ).results;
  const cargados = [...new Set(todas.map((f) => f.periodo))];
  if (!cargados.length) {
    faltan.push("Todavía no hay parámetros financieros cargados.");
    return vacia();
  }
  const hay = `Hay datos de ${mes(cargados[0])} a ${mes(cargados.at(-1)!)}.`;
  let elegidos: string[] = [];
  const pedidos = (Array.isArray(entrada.periodos) ? entrada.periodos : []).filter((x): x is string => typeof x === "string").slice(0, MAX_PERIODOS);
  if (!pedidos.length) elegidos = cargados.slice(-ULTIMOS);
  for (const per of pedidos) {
    const m = /^(\d{4})-?(\d{2})$/.exec(per.trim());
    const clave = m ? `${m[1]}-${m[2]}` : "";
    if (clave && cargados.includes(clave)) elegidos.push(clave);
    else faltan.push(`No hay parámetros financieros de ${m ? mes(clave) : per}. ${hay}`);
  }
  elegidos = [...new Set(elegidos)].sort();
  if (!elegidos.length) return vacia();

  const notas: string[] = [];
  const uno = elegidos.length === 1;
  const unaRed = rs.length === 1;
  const ultimo = elegidos.at(-1)!;
  let filas: TablaConsulta["filas"];
  let primera: string;

  // Toda serie trae su Dif.: puntos de Financiamiento % contra la fila anterior de la misma red o subterritorio.
  let conColumnaDif = !uno;
  const previo = new Map<string, number | null>();
  const conDif = (quien: string, valor: number | null, resto: string[]) => {
    if (!conColumnaDif) return [pct(valor), ...resto];
    const ant = previo.get(quien);
    previo.set(quien, valor);
    return [pct(valor), valor !== null && ant != null ? puntos(valor - ant) : "—", ...resto];
  };

  if (!porSub) {
    primera = unaRed ? "Periodo" : uno ? "Red" : "Red · periodo";
    filas = [];
    for (const per of elegidos) {
      for (const r of rs) {
        const f = todas.find((x) => x.red === r && x.periodo === per);
        if (!f) {
          faltan.push(`No hay datos de ${r.toUpperCase()} en ${mes(per)}.`);
          continue;
        }
        filas.push({
          grupo: unaRed ? mes(per) : uno ? r.toUpperCase() : `${r.toUpperCase()} · ${mes(per)}`,
          celdas: conDif(r, f.financiamiento, [pct(f.reserva), pct(f.mor030), pct(f.mor31), entero(f.ord_fin), entero(f.ord_tot)]), barra: null,
        });
      }
    }
  } else {
    const dudosos = [...new Set(todas.filter((f) => f.dist_dudoso && elegidos.includes(f.periodo)).map((f) => f.periodo))];
    const buenos = elegidos.filter((per) => !dudosos.includes(per));
    for (const per of dudosos) faltan.push(`Sin detalle por subterritorio en ${mes(per)}: sus distribuidores son dudosos (de otro territorio).`);
    if (dudosos.length && buenos.length) notas.push(`${dudosos.map(mes).join(", ")} no trae detalle por subterritorio porque sus distribuidores son dudosos.`);
    if (!buenos.length) return vacia();
    const datos = (
      await p.env.DB.prepare(
        `SELECT d.sub, f.red, f.periodo, COALESCE(SUM(f.ord_fin), 0) AS a, COALESCE(SUM(f.ord_tot), 0) AS b FROM fin_dist f JOIN hist_dist d ON d.dist = f.dist
          WHERE f.red IN (${rs.map(() => "?").join(",")}) AND f.periodo IN (SELECT value FROM json_each(?)) GROUP BY d.sub, f.red, f.periodo ORDER BY d.sub`,
      ).bind(...rs, JSON.stringify(buenos)).all<FilaSub>()
    ).results.filter((r) => r.sub);
    if (!datos.length) {
      faltan.push("No hay detalle por distribuidor de esos meses.");
      return vacia();
    }
    const subs = [...new Set(datos.map((r) => r.sub!))];
    conColumnaDif = buenos.length > 1;
    const unaSub = subs.length === 1;
    primera = unaSub ? "Periodo" : buenos.length === 1 ? "Subterritorio" : "Subterritorio · periodo";
    filas = [];
    for (const s of subs) {
      for (const per of buenos) {
        const suyas = datos.filter((r) => r.sub === s && r.periodo === per);
        if (!suyas.length) continue;
        const a = suyas.reduce((t, r) => t + r.a, 0);
        const b = suyas.reduce((t, r) => t + r.b, 0);
        const valor = b > 0 ? (a / b) * 100 : null;
        filas.push({
          grupo: unaSub ? mes(per) : buenos.length === 1 ? s : `${s} · ${mes(per)}`,
          celdas: conDif(s, valor, ["—", "—", "—", entero(a), entero(b)]), barra: valor,
        });
      }
    }
    // Renglón Total por periodo: Σ financiadas ÷ Σ totales de todos los subterritorios de la tabla.
    if (!unaSub) {
      for (const per of buenos) {
        const suyas = datos.filter((r) => r.periodo === per);
        if (!suyas.length) continue;
        const a = suyas.reduce((t, r) => t + r.a, 0);
        const b = suyas.reduce((t, r) => t + r.b, 0);
        const valor = b > 0 ? (a / b) * 100 : null;
        filas.push({ grupo: buenos.length === 1 ? "Total" : `Total · ${mes(per)}`, celdas: conDif("TOTAL", valor, ["—", "—", "—", entero(a), entero(b)]), barra: valor });
      }
    }
    notas.push("Por subterritorio solo hay financiamiento (órdenes financiadas ÷ totales de sus distribuidores) y órdenes.");
  }
  if (!filas.length) return vacia();
  const tot = filas.filter((f) => f.grupo.startsWith("Total"));
  if (filas.length > MAX_FILAS) {
    notas.push(`Mostrando ${MAX_FILAS - tot.length} de ${filas.length - tot.length} filas, más los totales.`);
    filas = [...filas.filter((f) => !tot.includes(f)).slice(0, MAX_FILAS - tot.length), ...tot];
  }
  const resumen = [...tot.slice(-1), ...filas.filter((f) => !tot.includes(f))].slice(0, 4).map((f) => `${f.grupo}: ${f.celdas[0]} financiado`).join("; ");
  return {
    id: "", titulo, columnas: [primera, "Financiamiento %", ...(conColumnaDif ? ["Dif. vs anterior"] : []), "Reserva", "Mora 0–30", "Mora 31+", "Órdenes financiadas", "Órdenes totales"],
    filas, nota: notas.join(" ") || null, faltan, resumen: `${resumen}.`, fuente, corte: ultimo, ruta,
  };
}
