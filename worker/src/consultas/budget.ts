// Consulta de Pregúntale: cortes de budget (hist_budget) por subterritorio, con Meta, Compras, % y Ritmo.
// Ritmo = % de la meta ÷ % del mes ya pasado al día del corte (100 = al ritmo). Con varios cortes, "Dif. vs anterior" son los
// puntos del % contra el corte anterior del mismo subterritorio. Solo lectura, 2 consultas a D1.
import { buscarGrupo, claveBudget, dinero, porcentaje } from "../historico";
import { esperadoAl } from "../lideres";
import { type Presupuesto, puntos, type TablaConsulta, tablaVacia } from "./tabla";

export type EntradaBudget = { grupos: string[]; cortes: string[]; desde: string; hasta: string };

export const HERR_BUDGET = {
  name: "budget",
  description:
    "Cortes de budget por subterritorio: Meta, Compras, Falta (lo que le queda para la meta), % de la meta y Ritmo (100 = al ritmo del mes). " +
    "cortes: \"último\", una fecha AAAA-MM-DD o un código (D13). desde/hasta (AAAA-MM-DD o \"\") piden la serie de cortes entre dos fechas. " +
    "Todo vacío = último corte. grupos vacío = todos.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      grupos: { type: "array", items: { type: "string" }, description: "Subterritorios a buscar; vacío = todos." },
      cortes: { type: "array", items: { type: "string" }, description: "\"último\", AAAA-MM-DD o código de corte." },
      desde: { type: "string", description: "AAAA-MM-DD o vacío." },
      hasta: { type: "string", description: "AAAA-MM-DD o vacío." },
    },
    required: ["grupos", "cortes", "desde", "hasta"],
    additionalProperties: false,
  },
} as const;

const MAX_GRUPOS = 30;
const MAX_CORTES = 24;
const MAX_FILAS = 60;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const ruta = "#/reporte/budget";

type Corte = { corte: string; fecha: string };
type FilaBudget = { corte: string; fecha: string; sub: string; meta: number | null; compras: number | null };

const cadenas = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 80)).filter(Boolean).slice(0, max) : []);
const fechaOVacia = (v: unknown) => (typeof v === "string" && FECHA.test(v.trim()) ? v.trim() : "");
const etiqueta = (c: Corte) => `${c.corte} (${c.fecha})`;

export async function consultarBudget(p: Presupuesto, entrada: EntradaBudget): Promise<TablaConsulta> {
  const titulo = "Budget por subterritorio";
  const fuente = "Corte de budget";
  const faltan: string[] = [];
  const vacia = () => ({ ...tablaVacia(titulo, fuente, faltan), resumen: faltan.join(" ") || "No hay datos para esa consulta.", ruta });

  const cortes = (await p.env.DB.prepare("SELECT DISTINCT corte, fecha FROM hist_budget ORDER BY fecha, corte").all<Corte>()).results;
  if (!cortes.length) {
    faltan.push("Todavía no hay cortes de budget cargados.");
    return vacia();
  }
  const hay = `Hay cortes de ${etiqueta(cortes[0])} a ${etiqueta(cortes.at(-1)!)}.`;
  const elegidos: Corte[] = [];
  const agregar = (c: Corte) => {
    if (!elegidos.some((x) => x.corte === c.corte && x.fecha === c.fecha)) elegidos.push(c);
  };
  for (const per of cadenas(entrada.cortes, MAX_CORTES)) {
    const f = /\d{4}-\d{2}-\d{2}/.exec(per)?.[0];
    const cod = /\b[A-Z]\d{2}\b/.exec(per.toUpperCase())?.[0];
    const hallado = /^[úu]ltimo$/i.test(per) ? cortes.at(-1) : f ? cortes.filter((c) => c.fecha === f).at(-1) : cod ? cortes.filter((c) => c.corte === cod).at(-1) : undefined;
    if (hallado) agregar(hallado);
    else faltan.push(`No hay corte de budget "${per}". ${hay}`);
  }
  const desde = fechaOVacia(entrada.desde);
  const hasta = fechaOVacia(entrada.hasta);
  if (desde || hasta) {
    const serie = cortes.filter((c) => (!desde || c.fecha >= desde) && (!hasta || c.fecha <= hasta));
    if (!serie.length) faltan.push(`No hay cortes de budget entre ${desde || "el inicio"} y ${hasta || "hoy"}. ${hay}`);
    for (const c of serie.slice(-MAX_CORTES)) agregar(c);
  }
  if (!elegidos.length && !faltan.length) agregar(cortes.at(-1)!);
  if (!elegidos.length) return vacia();
  elegidos.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.corte.localeCompare(b.corte));

  const filas = (
    await p.env.DB.prepare("SELECT corte, fecha, sub, meta, compras FROM hist_budget WHERE fecha || corte IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(elegidos.map((c) => c.fecha + c.corte)))
      .all<FilaBudget>()
  ).results;
  const subs = [...new Set(filas.map((f) => f.sub))];
  let grupos = subs;
  if (cadenas(entrada.grupos, MAX_GRUPOS).length) {
    grupos = [];
    for (const g of cadenas(entrada.grupos, MAX_GRUPOS)) {
      const hallado = buscarGrupo(claveBudget(g), subs);
      if (!hallado) faltan.push(`No encontré ${g} en el budget.`);
      else if (!grupos.includes(hallado)) grupos.push(hallado);
    }
  }
  if (!grupos.length) return vacia();

  const notas: string[] = [];
  const unCorte = elegidos.length === 1;
  const solo = grupos.length === 1;
  const celdas = (f: FilaBudget | undefined, c: Corte) => {
    const meta = f?.meta ?? null;
    const compras = f?.compras ?? null;
    const pct = meta && meta > 0 && compras !== null ? (compras / meta) * 100 : null;
    const esperado = esperadoAl(c.fecha);
    const ritmo = pct !== null && esperado ? (pct / esperado) * 100 : null;
    // Falta: lo que le queda para llegar a la meta (cero si ya llegó).
    const falta = meta === null || meta <= 0 || compras === null ? "—" : dinero(Math.max(0, meta - compras));
    return { meta: meta === null ? "—" : dinero(meta), compras: compras === null ? "—" : dinero(compras), falta, pct, ritmo: porcentaje(ritmo, false) };
  };
  // Toda serie trae su Dif.: puntos del % contra el corte anterior del mismo subterritorio (el primero, "—").
  let tabla = grupos.flatMap((g) => {
    let anterior: number | null = null;
    return elegidos.map((c, i) => {
      const r = celdas(filas.find((f) => f.sub === g && f.fecha === c.fecha && f.corte === c.corte), c);
      const dif = i > 0 && r.pct !== null && anterior !== null ? puntos(r.pct - anterior) : "—";
      anterior = r.pct;
      const cs = unCorte ? [r.meta, r.compras, r.falta, porcentaje(r.pct, false), r.ritmo] : [r.meta, r.compras, r.falta, porcentaje(r.pct, false), dif, r.ritmo];
      return { grupo: unCorte ? g : solo ? etiqueta(c) : `${g} · ${etiqueta(c)}`, celdas: cs, barra: r.pct };
    });
  });
  // Renglón Total con 2 o más subterritorios pedidos que no son ya un total (CHASEP DIRECTO, MEJAB GLOBAL…): suma meta y compras.
  const esTotal = (g: string) => /TOTAL|DIRECTO|GLOBAL/.test(g);
  const totales: typeof tabla = [];
  if (cadenas(entrada.grupos, MAX_GRUPOS).length && grupos.length >= 2 && !grupos.some(esTotal)) {
    const etiquetaTotal = `Total (${grupos.length} subterritorios)`;
    let anterior: number | null = null;
    elegidos.forEach((c, i) => {
      const suyas = grupos.map((g) => filas.find((f) => f.sub === g && f.fecha === c.fecha && f.corte === c.corte)).filter((f): f is FilaBudget => !!f);
      if (!suyas.length) return;
      const suma = { ...suyas[0], sub: etiquetaTotal, meta: suyas.reduce((t, f) => t + (f.meta ?? 0), 0), compras: suyas.reduce((t, f) => t + (f.compras ?? 0), 0) };
      const r = celdas(suma, c);
      const dif = i > 0 && r.pct !== null && anterior !== null ? puntos(r.pct - anterior) : "—";
      anterior = r.pct;
      const cs = unCorte ? [r.meta, r.compras, r.falta, porcentaje(r.pct, false), r.ritmo] : [r.meta, r.compras, r.falta, porcentaje(r.pct, false), dif, r.ritmo];
      totales.push({ grupo: unCorte ? etiquetaTotal : `${etiquetaTotal} · ${etiqueta(c)}`, celdas: cs, barra: r.pct });
    });
  }
  if (tabla.length + totales.length > MAX_FILAS) {
    notas.push(`Mostrando ${MAX_FILAS - totales.length} de ${tabla.length} filas, más los totales.`);
    tabla = tabla.slice(0, MAX_FILAS - totales.length);
  }
  tabla = [...tabla, ...totales];
  const ultimo = elegidos.at(-1)!;
  const resumen = [...totales.slice(-1), ...tabla.filter((f) => !totales.includes(f))].slice(0, 4).map((f) => `${f.grupo}: ${f.celdas[3]} de la meta, faltan ${f.celdas[2]}, ritmo ${f.celdas.at(-1)}`).join("; ");
  return {
    id: "", titulo, columnas: [unCorte ? "Subterritorio" : solo ? "Corte" : "Subterritorio · corte", "Meta", "Compras", "Falta", "%", ...(unCorte ? [] : ["Dif. vs anterior"]), "Ritmo"],
    filas: tabla, nota: notas.join(" ") || null, faltan, resumen: `${resumen}.`, fuente, corte: ultimo.fecha, ruta,
  };
}
