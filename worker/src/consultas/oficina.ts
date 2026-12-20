// Consulta de Pregúntale: CHASEP Oficina (quincenas ya enviadas o cargadas del histórico). Solo lectura, a lo más 3 consultas a D1.
// Nunca muestra una quincena en ensayo; dinero en centavos en D1. Solo cuenta lo firme: quincenas enviadas o aprobadas y las
// del histórico (`cargada`, que entran aprobadas); una regresada a ajustes o a borrador no. De una sucursal en ensayo solo
// cuentan las del histórico (datos reales de los Sheets): lo que ella captura en ensayo es de práctica.
import { buscarGrupo, clave, crecimiento, dinero, porcentaje } from "../historico";
import { type Presupuesto, type TablaConsulta, tablaVacia } from "./tabla";

export type EntradaOficina = { sucursal: string; quincenas: number; detalle: "totales" | "gastos" };

export const HERR_OFICINA = {
  name: "oficina",
  description:
    "CHASEP Oficina: totales de las últimas quincenas (sueldos, fijos, variables, caja chica, IMSS, impuestos, honorarios) o gastos por concepto " +
    "de la última quincena contra el promedio de las anteriores (al menos 3). sucursal vacía = todas (de una en ensayo, solo sus quincenas del histórico). quincenas: de 1 a 12.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      sucursal: { type: "string", description: "Nombre de la sucursal; vacío = todas." },
      quincenas: { type: "integer", description: "Cuántas quincenas, de 1 a 12." },
      detalle: { type: "string", enum: ["totales", "gastos"] },
    },
    required: ["sucursal", "quincenas", "detalle"],
    additionalProperties: false,
  },
} as const;

const MAX_QUINCENAS = 12;
const MAX_FILAS = 60;
const PARTES = ["sueldos", "fijos", "variables", "caja", "imss", "impuestos", "honorarios", "total"] as const;
const COLUMNAS = ["Sueldos", "Fijos", "Variables", "Caja chica", "IMSS", "Impuestos", "Honorarios", "Total"];

type Sucursal = { id: number; nombre: string; ensayo: number };
type Quincena = { sucursal: number; id: string; fin: string; totales_json: string };
type Gasto = { sucursal: number; quincena_id: string; nombre: string; monto: number };

const pesos = (centavos: number) => dinero(centavos / 100);
const dif = (centavos: number) => (Math.round(centavos) < 0 ? `-${pesos(-centavos)}` : pesos(centavos));

export async function consultarOficina(p: Presupuesto, entrada: EntradaOficina): Promise<TablaConsulta> {
  const gastos = entrada.detalle === "gastos";
  const titulo = gastos ? "Gastos de Oficina contra el promedio" : "Totales de Oficina por quincena";
  const faltan: string[] = [];
  const nombreFuente = (s: Sucursal[]) => (s.length === 1 ? `CHASEP Oficina · ${s[0].nombre}` : "CHASEP Oficina");
  const vacia = (s: Sucursal[] = []) => ({ ...tablaVacia(titulo, nombreFuente(s), faltan), resumen: faltan.join(" ") || "No hay datos para esa consulta.", ruta: s.length ? `#/oficina/${s[0].id}` : null });
  // En gastos, la última se compara con las anteriores: pide al menos 4 aunque Claude pida 1.
  const n = Math.min(MAX_QUINCENAS, Math.max(gastos ? 4 : 1, Math.trunc(Number(entrada.quincenas)) || 1));

  const todas = (await p.env.DB.prepare("SELECT id, nombre, ensayo FROM oficina_ajustes ORDER BY id").all<Sucursal>()).results;
  if (!todas.length) {
    faltan.push("Todavía no hay sucursales de Oficina.");
    return vacia();
  }
  const pedida = typeof entrada.sucursal === "string" ? entrada.sucursal.trim() : "";
  let suc = todas;
  if (pedida) {
    const hallada = buscarGrupo(clave(pedida), todas.map((x) => x.nombre));
    const s = todas.find((x) => x.nombre === hallada);
    if (!s) {
      faltan.push(`No encontré la sucursal ${pedida}. Hay: ${todas.map((x) => x.nombre).join(", ")}.`);
      return vacia();
    }
    suc = [s];
  }

  const qs = (
    await p.env.DB.prepare(
      `SELECT sucursal, id, fin, totales_json FROM (
         SELECT sucursal, id, fin, totales_json, ROW_NUMBER() OVER (PARTITION BY sucursal ORDER BY id DESC) AS r FROM oficina_quincenas
          WHERE ensayo = 0 AND totales_json IS NOT NULL AND sucursal IN (SELECT value FROM json_each(?))
            AND (cargada = 1 OR (estado IN ('enviada', 'aprobada') AND sucursal IN (SELECT value FROM json_each(?))))
       ) WHERE r <= ? ORDER BY sucursal, id DESC`,
    ).bind(JSON.stringify(suc.map((s) => s.id)), JSON.stringify(suc.filter((s) => !s.ensayo).map((s) => s.id)), n).all<Quincena>()
  ).results;
  for (const s of suc) {
    if (qs.some((q) => q.sucursal === s.id)) continue;
    // Sin pedirla, una sucursal en ensayo sin histórico ni se menciona; pedida, se dice por qué no hay datos.
    if (!s.ensayo) faltan.push(`${s.nombre} todavía no tiene quincenas enviadas.`);
    else if (pedida) faltan.push(`${s.nombre} está en ensayo y no tiene quincenas del histórico (lo que se captura en ensayo es de práctica).`);
  }
  if (!qs.length) return vacia(suc);
  suc = suc.filter((s) => qs.some((q) => q.sucursal === s.id));

  const varias = suc.length > 1;
  const nombre = (id: number) => suc.find((s) => s.id === id)!.nombre;
  const corte = qs.reduce((m, q) => (q.fin > m ? q.fin : m), "");
  const rutaOf = varias ? "#/oficina" : `#/oficina/${suc[0].id}`;
  const fuente = nombreFuente(suc);
  const notas: string[] = [];
  for (const s of suc) if (s.ensayo && qs.some((q) => q.sucursal === s.id)) notas.push(`${s.nombre} está en ensayo: solo cuentan sus quincenas del histórico.`);

  if (!gastos) {
    let filas = qs.map((q) => {
      const t = JSON.parse(q.totales_json) as Partial<Record<(typeof PARTES)[number], number>>;
      return { grupo: varias ? `${nombre(q.sucursal)} · ${q.id}` : q.id, celdas: PARTES.map((k) => (typeof t[k] === "number" ? pesos(t[k]!) : "—")), barra: null as number | null };
    });
    // Con varias sucursales, un renglón Total por quincena que tengan dos o más.
    const totales: typeof filas = [];
    if (varias) {
      for (const id of [...new Set(qs.map((q) => q.id))]) {
        const suyas = qs.filter((q) => q.id === id).map((q) => JSON.parse(q.totales_json) as Partial<Record<(typeof PARTES)[number], number>>);
        if (suyas.length < 2) continue;
        totales.push({ grupo: `Total · ${id}`, celdas: PARTES.map((k) => pesos(suyas.reduce((t, x) => t + (typeof x[k] === "number" ? x[k]! : 0), 0))), barra: null });
      }
    }
    if (filas.length + totales.length > MAX_FILAS) {
      notas.push(`Mostrando ${MAX_FILAS - totales.length} de ${filas.length} filas, más los totales.`);
      filas = filas.slice(0, MAX_FILAS - totales.length);
    }
    filas = [...filas, ...totales];
    return {
      id: "", titulo, columnas: [varias ? "Sucursal · quincena" : "Quincena", ...COLUMNAS], filas, nota: notas.join(" ") || null, faltan,
      resumen: filas.slice(0, 3).map((f) => `${f.grupo}: total ${f.celdas.at(-1)}`).join("; ") + ".", fuente, corte, ruta: rutaOf,
    };
  }

  const llaves = qs.map((q) => `${q.sucursal}|${q.id}`);
  const gs = (
    await p.env.DB.prepare(
      `SELECT g.sucursal, g.quincena_id, c.nombre, g.monto FROM oficina_gastos g JOIN oficina_conceptos c ON c.id = g.concepto_id
        WHERE g.sucursal || '|' || g.quincena_id IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(llaves)).all<Gasto>()
  ).results;

  let filas: TablaConsulta["filas"] = [];
  let ultima = "";
  for (const s of suc) {
    const suyas = qs.filter((q) => q.sucursal === s.id); // más nueva primero
    if (!suyas.length) continue;
    const [ult, ...antes] = suyas;
    ultima = ult.id;
    if (!antes.length) {
      faltan.push(`${s.nombre} solo tiene una quincena (${ult.id}): no hay anteriores para sacar el promedio.`);
      continue;
    }
    const delSuc = gs.filter((g) => g.sucursal === s.id);
    for (const c of [...new Set(delSuc.map((g) => g.nombre))].sort()) {
      const actual = delSuc.filter((g) => g.nombre === c && g.quincena_id === ult.id).reduce((t, g) => t + g.monto, 0);
      const previos = antes.map((q) => delSuc.filter((g) => g.nombre === c && g.quincena_id === q.id)).filter((l) => l.length).map((l) => l.reduce((t, g) => t + g.monto, 0));
      if (!previos.length) {
        filas.push({ grupo: varias ? `${s.nombre} · ${c}` : c, celdas: [pesos(actual), "—", "—", "—"], barra: null });
        continue;
      }
      const prom = previos.reduce((t, x) => t + x, 0) / previos.length;
      filas.push({ grupo: varias ? `${s.nombre} · ${c}` : c, celdas: [pesos(actual), pesos(prom), dif(actual - prom), porcentaje(crecimiento(actual, prom))], barra: null });
    }
    notas.push(`${varias ? `${s.nombre}: ` : ""}promedio de ${antes.length} ${antes.length === 1 ? "quincena anterior" : "quincenas anteriores"} (solo cuenta las que traen ese concepto).`);
  }
  if (!filas.length) return vacia(suc);
  if (filas.length > MAX_FILAS) {
    notas.push(`Mostrando ${MAX_FILAS} de ${filas.length} filas.`);
    filas = filas.slice(0, MAX_FILAS);
  }
  return {
    id: "", titulo, columnas: [varias ? "Sucursal · concepto" : "Concepto", varias ? "Última quincena" : ultima, "Promedio anteriores", "Dif.", "%"],
    filas, nota: notas.join(" ") || null, faltan, resumen: filas.slice(0, 4).map((f) => `${f.grupo}: ${f.celdas[0]} contra ${f.celdas[1]}`).join("; ") + ".", fuente, corte, ruta: rutaOf,
  };
}
