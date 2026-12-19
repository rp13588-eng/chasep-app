// Base de las consultas de Pregúntale: la tabla que ven Claude y la app, y el presupuesto de consultas a D1.
import type { Tabla } from "../historico";

/** Una tabla ya calculada y formateada por el servidor. `id` lo pone el bucle (vacío al crearla). */
export type TablaConsulta = Tabla & { id: string; fuente: string; corte: string | null; ruta: string | null };

/** Se lanza antes de la consulta que pasaría el límite de D1 de la invocación. */
export class SinMargen extends Error {
  constructor() {
    super("sin margen");
    this.name = "SinMargen";
  }
}

export type Presupuesto = { env: Cloudflare.Env; usadas: () => number };

/** El plan gratis da 50 consultas a D1 por invocación: las herramientas paran en `limite` (42) y dejan margen. */
export function conPresupuesto(env: Cloudflare.Env, limite = 42): Presupuesto {
  let n = 0;
  const gastar = () => {
    if (n >= limite) throw new SinMargen();
    n++;
  };
  const originales = new WeakMap<object, D1PreparedStatement>();
  const envolver = (s: D1PreparedStatement): D1PreparedStatement => {
    const cuenta = (m: "first" | "all" | "run" | "raw") => async (...a: unknown[]) => {
      gastar();
      return (s[m] as (...x: unknown[]) => unknown)(...a);
    };
    const w = { bind: (...v: unknown[]) => envolver(s.bind(...v)), first: cuenta("first"), all: cuenta("all"), run: cuenta("run"), raw: cuenta("raw") } as unknown as D1PreparedStatement;
    originales.set(w, s);
    return w;
  };
  const db = {
    prepare: (sql: string) => envolver(env.DB.prepare(sql)),
    batch: async (l: D1PreparedStatement[]) => {
      gastar();
      return env.DB.batch(l.map((s) => originales.get(s) ?? s));
    },
  } as unknown as D1Database;
  return { env: { ...env, DB: db }, usadas: () => n };
}

/** Diferencia en puntos porcentuales: "+4.1 pts", "-2.3 pts", "0.0 pts"; sin dato, "—". */
export function puntos(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  const r = Math.round(n * 10) / 10;
  return `${r > 0 ? "+" : ""}${(r === 0 ? 0 : r).toFixed(1)} pts`;
}

/** La tabla en texto para Claude. */
export function textoTabla(t: TablaConsulta): string {
  const lineas = [`${t.id} · ${t.titulo} · ${t.fuente} · corte ${t.corte ?? "—"}`];
  if (t.filas.length) {
    lineas.push(t.columnas.join(" | "));
    for (const f of t.filas) lineas.push([f.grupo, ...f.celdas].join(" | "));
  }
  if (t.nota) lineas.push(t.nota);
  for (const f of t.faltan) lineas.push(`Falta: ${f}`);
  return lineas.join("\n");
}

/** Una tabla sin filas: solo lo que falta (nombre no encontrado, periodo sin datos…). */
export function tablaVacia(titulo: string, fuente: string, faltan: string[]): TablaConsulta {
  return { id: "", titulo, columnas: [], filas: [], nota: null, faltan, resumen: "", fuente, corte: null, ruta: null };
}
