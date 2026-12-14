// Parámetros financieros (14-dic-2026): leer los correos de HyCite Servicios Financieros. Funciones puras (sin D1 ni
// Gmail) para que el Worker y la carga del histórico desde la Mac usen exactamente lo mismo. Formatos y reglas:
// docs/financiero/contrato.md. Este archivo no importa nada en tiempo de ejecución (la carga corre con node).
import type { Celda } from "./xlsx";

export type Red = "chasep" | "mejab";
export const NUMERO_RED: Record<Red, string> = { chasep: "13588", mejab: "29365" };

export type Asunto =
  | { tipo: "informe"; red: Red | null; periodo: string | null; anual: boolean }
  | { tipo: "fortalecimiento"; red: Red | null };

export type Kpis = {
  financiamiento: number | null; reserva: number | null; mor030: number | null;
  mor31: number | null; cesiones: number | null; markup: number | null;
};
export type FilaTerritorio = Kpis & {
  red: Red; periodo: string; cxc: number | null; ord_fin: number | null; ord_tot: number | null;
  aprobacion: number | null; fuente: "excel" | "calculado" | "imagen" | "grafica"; dist_dudoso: boolean;
};
export type FilaDist = Kpis & {
  red: Red; periodo: string; dist: string; cxc: number | null; ord_fin: number | null; ord_tot: number | null;
};
export type FilaRiesgo = {
  fecha: string; dist: string; rank: string | null; en_riesgo: boolean; calculado: boolean;
  cxc: number | null; reserva_pct: number | null; cb6: number | null;
};
export type Informe = {
  formato: "A" | "B" | "C" | "pivote" | "anual";
  territorio: FilaTerritorio | null;
  dists: FilaDist[];
};

const MESES: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8,
  septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
/** Regla de "en riesgo" cuando el Excel no trae la columna: reserva real abajo de 15 % (cuadra con la columna At Risk del primer Excel que la trajo). */
export const RESERVA_EN_RIESGO = 15;

const sinAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");
const clave = (t: Celda) => sinAcentos(String(t ?? "")).toLowerCase().replace(/[^a-z0-9#%+]/g, "");
const num = (v: Celda): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.replace(/[,$%\s]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const pct = (v: Celda) => {
  const n = num(v);
  return n === null ? null : Math.round(n * 10_000) / 100;
};
const red2 = (n: number) => Math.round(n * 100) / 100;
const idDist = (v: Celda): string | null => {
  const m = /^\s*(\d{3,7})\b/.exec(String(v ?? ""));
  return m ? m[1] : null;
};
const mes2 = (m: number) => String(m).padStart(2, "0");

function redDe(texto: string): Red | null {
  if (/\b29365\b/.test(texto)) return "mejab";
  if (/\b13588\b/.test(texto)) return "chasep";
  return null;
}

/** Qué correo es por su asunto. null: no es de Parámetros financieros. */
export function leerAsunto(asunto: string): Asunto | null {
  const a = sinAcentos(asunto);
  if (/fortalecimiento de su red/i.test(a)) return { tipo: "fortalecimiento", red: redDe(a) };
  const m = /informe de financiamiento\s+(?:([a-z]+)\s+)?(\d{4})\b/i.exec(a);
  if (!m) return null;
  const mes = m[1] ? MESES[m[1].toLowerCase()] : undefined;
  if (m[1] && !mes) return null;
  return { tipo: "informe", red: redDe(a), periodo: mes ? `${m[2]}-${mes2(mes)}` : null, anual: !mes };
}

/** Índice de la primera fila que tiene todas esas cabeceras (por clave sin acentos ni signos). */
function filaCabecera(filas: Celda[][], nombres: string[], hasta = 15): number {
  for (let i = 0; i < Math.min(filas.length, hasta); i++) {
    const claves = new Set((filas[i] ?? []).map(clave));
    if (nombres.every((n) => claves.has(clave(n)))) return i;
  }
  return -1;
}
function columnas(fila: Celda[]): Map<string, number> {
  const m = new Map<string, number>();
  fila.forEach((c, i) => { const k = clave(c); if (k && !m.has(k)) m.set(k, i); });
  return m;
}
/** La primera columna cuyo nombre (clave) es alguno de esos. */
function col(m: Map<string, number>, ...nombres: string[]): number {
  for (const n of nombres) { const i = m.get(clave(n)); if (i !== undefined) return i; }
  return -1;
}
const celda = (f: Celda[], i: number): Celda => (i < 0 ? null : (f[i] ?? null));

const KPI_NOMBRES: [keyof Kpis, string][] = [
  ["financiamiento", "Financiamiento"], ["reserva", "Reserva"], ["mor030", "Morosidad 0-30"],
  ["mor31", "Morosidad 31+"], ["cesiones", "Cesiones"], ["markup", "Mark Up"],
];
const vacios = (): Kpis => ({ financiamiento: null, reserva: null, mor030: null, mor31: null, cesiones: null, markup: null });

/**
 * Un Excel del "Informe de Financiamiento" ya leído (leerXlsx). `periodo` es el del asunto; si es null se toma el menor
 * `Periodo` de la tabla (formato C). Solo cuentan las filas del territorio (Premier = número de la red) y un id de
 * distribuidor de 3 a 7 dígitos; la fila de total no entra.
 */
export function leerInforme(filas: Celda[][], red: Red, periodo: string | null, anual = false): Informe | null {
  if (anual) return { formato: "anual", territorio: null, dists: [] };
  const numero = NUMERO_RED[red];

  // Pivote: "Year" / "Month" / "Distributor Number & Name" y una tasa por distribuidor y mes.
  if (clave(filas[0]?.[0]) === "year" && clave(filas[1]?.[0]) === "month") {
    const dists: FilaDist[] = [];
    let anio: number | null = null;
    const periodos: (string | null)[] = (filas[1] ?? []).map((m, j) => {
      const a = num(filas[0]?.[j] ?? null);
      if (a) anio = a;
      const mes = MESES[clave(m)];
      return j > 0 && anio && mes ? `${anio}-${mes2(mes)}` : null;
    });
    for (const f of filas.slice(3)) {
      const d = idDist(f?.[0] ?? null);
      if (!d) continue;
      periodos.forEach((p, j) => {
        const v = pct(f[j] ?? null);
        if (p && v !== null) dists.push({ ...vacios(), red, periodo: p, dist: d, cxc: null, ord_fin: null, ord_tot: null, financiamiento: v });
      });
    }
    return { formato: "pivote", territorio: null, dists };
  }

  // C (2026): bloque de KPI arriba y tabla con "Dist#".
  const iC = filaCabecera(filas, ["Dist#", "Cuentas por cobrar (MXN)"]);
  if (iC >= 0) {
    const c = columnas(filas[iC]);
    const cP = col(c, "Periodo"), cPr = col(c, "Premier"), cD = col(c, "Dist#"), cX = col(c, "Cuentas por cobrar (MXN)");
    const cOc = col(c, "Ordenes Cash"), cOf = col(c, "Ordenes Financiadas"), cOt = col(c, "Total Ordenes");
    const cK = Object.fromEntries(KPI_NOMBRES.map(([k, n]) => [k, col(c, n, k === "reserva" ? "Reserva (Nivel 1-9)" : n)])) as Record<keyof Kpis, number>;
    if (cK.reserva < 0) cK.reserva = col(c, "Reserva (Nivel 1-9)");
    const datos = filas.slice(iC + 1).filter((f) => idDist(celda(f, cD)) && (cPr < 0 || String(celda(f, cPr) ?? "").trim() === numero));
    const per = periodo ?? (() => {
      const ps = datos.map((f) => num(celda(f, cP))).filter((x): x is number => x !== null && x > 200000);
      if (!ps.length) return null;
      const p = String(Math.min(...ps));
      return `${p.slice(0, 4)}-${p.slice(4, 6)}`;
    })();
    if (!per) return null;
    const dists: FilaDist[] = datos.map((f) => {
      const of = num(celda(f, cOf)), oc = num(celda(f, cOc));
      const ot = num(celda(f, cOt)) ?? (of !== null || oc !== null ? (of ?? 0) + (oc ?? 0) : null);
      return {
        red, periodo: per, dist: idDist(celda(f, cD))!, cxc: num(celda(f, cX)), ord_fin: of, ord_tot: ot,
        financiamiento: pct(celda(f, cK.financiamiento)), reserva: pct(celda(f, cK.reserva)), mor030: pct(celda(f, cK.mor030)),
        mor31: pct(celda(f, cK.mor31)), cesiones: pct(celda(f, cK.cesiones)), markup: num(celda(f, cK.markup)),
      };
    });
    // Bloque de KPI: los nombres en una fila arriba de la tabla y los valores del territorio en la fila siguiente.
    const kpis = vacios();
    let aprobacion: number | null = null;
    for (let i = 0; i < iC - 1; i++) {
      (filas[i] ?? []).forEach((nombre, j) => {
        const k = clave(nombre);
        const v = filas[i + 1]?.[j] ?? null;
        const par = KPI_NOMBRES.find(([, n]) => clave(n) === k);
        if (par && kpis[par[0]] === null) kpis[par[0]] = par[0] === "markup" ? num(v) : pct(v);
        if (k.startsWith("aprobacion") || k === "%aprobacion") aprobacion = pct(v);
      });
    }
    const suma = (f: (d: FilaDist) => number | null) => {
      const xs = dists.map(f).filter((x): x is number => x !== null);
      return xs.length ? red2(xs.reduce((a, b) => a + b, 0)) : null;
    };
    const territorio: FilaTerritorio = {
      red, periodo: per, ...kpis, aprobacion, cxc: suma((d) => d.cxc), ord_fin: suma((d) => d.ord_fin), ord_tot: suma((d) => d.ord_tot),
      fuente: "excel", dist_dudoso: false,
    };
    return { formato: "C", territorio, dists };
  }

  // A y B (2025): "Distr. Nr", órdenes cash y financiadas (B trae además "Total Orders").
  const iA = filaCabecera(filas, ["Distr. Nr", "Cash Orders", "Financed Orders"]);
  if (iA >= 0 && periodo) {
    const c = columnas(filas[iA]);
    const cPr = col(c, "Premier Nr"), cD = col(c, "Distr. Nr"), cOc = col(c, "Cash Orders"), cOf = col(c, "Financed Orders"), cOt = col(c, "Total Orders");
    const dists: FilaDist[] = filas.slice(iA + 1)
      .filter((f) => idDist(celda(f, cD)) && (cPr < 0 || String(celda(f, cPr) ?? "").trim() === numero))
      .map((f) => {
        const of = num(celda(f, cOf)) ?? 0, oc = num(celda(f, cOc)) ?? 0;
        const ot = num(celda(f, cOt)) ?? of + oc;
        return { ...vacios(), red, periodo, dist: idDist(celda(f, cD))!, cxc: null, ord_fin: of, ord_tot: ot, financiamiento: ot ? red2((of / ot) * 100) : null };
      });
    const of = dists.reduce((a, d) => a + (d.ord_fin ?? 0), 0), ot = dists.reduce((a, d) => a + (d.ord_tot ?? 0), 0);
    const territorio: FilaTerritorio = {
      red, periodo, ...vacios(), financiamiento: ot ? red2((of / ot) * 100) : null, aprobacion: null, cxc: null, ord_fin: of, ord_tot: ot,
      fuente: "calculado", dist_dudoso: false,
    };
    return { formato: cOt >= 0 ? "B" : "A", territorio, dists };
  }
  return null;
}

/** Un Excel de "fortalecimiento de su red" (fecha = día en que llegó, AAAA-MM-DD). */
export function leerFortalecimiento(filas: Celda[][], fecha: string): FilaRiesgo[] {
  const i = filaCabecera(filas, ["Distribuidor", "Actual Reserves %"]);
  if (i < 0) return [];
  const c = columnas(filas[i]);
  const cD = col(c, "Distribuidor"), cR = col(c, "Rank"), cA = col(c, "At Risk Status");
  const cX = col(c, "Total Receivables LOC", "Total Receivables (LOC)"), cRes = col(c, "Actual Reserves %"), cCb = col(c, "Avg 6 Mo Chargeback %");
  const r: FilaRiesgo[] = [];
  for (const f of filas.slice(i + 1)) {
    const d = idDist(celda(f, cD));
    if (!d) continue;
    const reserva = pct(celda(f, cRes));
    const explicito = cA >= 0;
    r.push({
      fecha, dist: d, rank: celda(f, cR) === null ? null : String(celda(f, cR)),
      // Sin la columna: reserva real abajo de 15 % (redondeada a 2 decimales, como la muestra HyCite). Un distribuidor sin
      // cartera trae la reserva en NaN y HyCite también lo cuenta en riesgo (así cuadran los % de sus capturas).
      en_riesgo: explicito ? /^\s*(at risk|en riesgo)\s*$/i.test(String(celda(f, cA) ?? "")) : reserva === null || reserva < RESERVA_EN_RIESGO,
      calculado: !explicito, cxc: num(celda(f, cX)), reserva_pct: reserva, cb6: pct(celda(f, cCb)),
    });
  }
  return r;
}
