// Consulta de Pregúntale: compras o ventas del portal Hycite (hist_hycite) por red, subterritorio, compañía o distribuidor.
// El servidor hace las cuentas y da formato a las celdas; Claude solo elige qué mirar. Solo lectura, 3 consultas a D1 como máximo.
import { buscarGrupo, clavePedida, crecimiento, dinero, type FilaHycite, gruposDeFila, MES, mesesDe, nombreMes, NOMBRES_MES, porcentaje, type Pedido } from "../historico";
import { type Presupuesto, type TablaConsulta, tablaVacia } from "./tabla";

export type EntradaComprasVentas = {
  fuente: "compras" | "ventas";
  por: "red" | "subterritorio" | "compania" | "distribuidor";
  grupos: string[];
  periodos: string[];
  vista: "total" | "mes_a_mes";
  orden: "ninguno" | "mayor" | "menor";
  limite: number;
};

export const HERR_COMPRAS_VENTAS = {
  name: "compras_ventas",
  description:
    "Compras o ventas del portal Hycite, ya sumadas y comparadas contra el mismo periodo del año anterior (Año anterior, Dif. y %). " +
    "Úsala para cualquier pregunta de compras o ventas por red (CHASEP GLOBAL, CHASEP, MEJAB), subterritorio, compañía o distribuidor. " +
    "Periodos: AAAAMM (un mes), AAAA (acumulado de los meses cargados de ese año) o AAAAMM-AAAAMM (rango sumado); vacío = último mes. " +
    "grupos vacío = todos. vista mes_a_mes da una fila por mes. limite 0 = hasta 30 grupos.",
  strict: true,
  input_schema: {
    type: "object",
    properties: {
      fuente: { type: "string", enum: ["compras", "ventas"] },
      por: { type: "string", enum: ["red", "subterritorio", "compania", "distribuidor"] },
      grupos: { type: "array", items: { type: "string" }, description: "Nombres a buscar; vacío = todos." },
      periodos: { type: "array", items: { type: "string" }, description: "AAAAMM, AAAA o AAAAMM-AAAAMM; vacío = último mes." },
      vista: { type: "string", enum: ["total", "mes_a_mes"] },
      orden: { type: "string", enum: ["ninguno", "mayor", "menor"] },
      limite: { type: "integer", description: "Cuántos grupos como máximo; 0 = hasta 30." },
    },
    required: ["fuente", "por", "grupos", "periodos", "vista", "orden", "limite"],
    additionalProperties: false,
  },
} as const;

const MAX_GRUPOS = 30;
const MAX_PERIODOS = 24;
const MAX_FILAS = 60;
const MESES_LARGOS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ETIQUETA_POR = { red: "redes", subterritorio: "subterritorios", compania: "compañías", distribuidor: "distribuidores" } as const;
const ruta = "#/reporte/chasep_interno";

const cadenas = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.trim().slice(0, 80)).filter(Boolean).slice(0, max) : []);
const mayus = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dif = (n: number) => (Math.round(n) < 0 ? `-${dinero(-n)}` : dinero(n));
const sinAnio = (mes: string) => NOMBRES_MES[Number(mes.slice(4)) - 1];

type Periodo = { periodo: string; meses: string[]; etiqueta: string };

/** Lo que un texto de periodo pide, contra los meses cargados. */
function resolverPeriodo(texto: string, cargados: string[], faltan: string[]): Periodo | null {
  const per = texto.replace(/\s/g, "");
  const hay = `Hay datos de ${nombreMes(cargados[0])} a ${nombreMes(cargados.at(-1)!)}.`;
  const mesValido = (m: string) => MES.test(m) && Number(m.slice(4)) >= 1 && Number(m.slice(4)) <= 12;
  const rango = /^(\d{6})-(\d{6})$/.exec(per);
  if (rango) {
    const [, a, b] = rango;
    if (!mesValido(a) || !mesValido(b) || a > b) {
      faltan.push(`No entendí el periodo "${texto}".`);
      return null;
    }
    const ms = cargados.filter((m) => m >= a && m <= b);
    if (!ms.length) {
      faltan.push(`No hay datos de ${nombreMes(a)} a ${nombreMes(b)}. ${hay}`);
      return null;
    }
    if (ms[0] > a || ms.at(-1)! < b) faltan.push(`Del rango ${nombreMes(a)} a ${nombreMes(b)} solo hay datos de ${nombreMes(ms[0])} a ${nombreMes(ms.at(-1)!)}.`);
    return { periodo: per, meses: ms, etiqueta: ms.length === 1 ? nombreMes(ms[0]) : `${nombreMes(ms[0])}–${nombreMes(ms.at(-1)!)}` };
  }
  if (MES.test(per) ? !mesValido(per) : !/^\d{4}$/.test(per)) {
    faltan.push(`No entendí el periodo "${texto}".`);
    return null;
  }
  const ms = mesesDe(per, cargados);
  if (!ms) {
    faltan.push(`No hay datos de ${MES.test(per) ? nombreMes(per) : per}. ${hay}`);
    return null;
  }
  if (MES.test(per)) return { periodo: per, meses: ms, etiqueta: nombreMes(per) };
  return { periodo: per, meses: ms, etiqueta: ms.length === 1 ? nombreMes(ms[0]) : `${sinAnio(ms[0])}–${sinAnio(ms.at(-1)!)} ${per}` };
}

export async function consultarComprasVentas(p: Presupuesto, entrada: EntradaComprasVentas): Promise<TablaConsulta> {
  const fuente = entrada.fuente === "ventas" ? "ventas" : "compras";
  const por: Pedido["por"] = ["red", "subterritorio", "compania", "distribuidor"].includes(entrada.por) ? entrada.por : "subterritorio";
  const mesAMes = entrada.vista === "mes_a_mes";
  const pedidos = cadenas(entrada.grupos, MAX_GRUPOS);
  const limite = Number.isFinite(entrada.limite) && entrada.limite > 0 ? Math.min(Math.floor(entrada.limite), MAX_GRUPOS) : MAX_GRUPOS;
  const titulo = `${fuente === "ventas" ? "Ventas" : "Compras"} Hycite por ${por === "compania" ? "compañía" : por}`;
  const fuenteTxt = `Portal Hycite · ${fuente}`;
  const faltan: string[] = [];
  const vacia = () => ({ ...tablaVacia(titulo, fuenteTxt, faltan), resumen: faltan.join(" ") || "No hay datos para esa consulta.", ruta });

  const disponibles = (await p.env.DB.prepare("SELECT mes, al, parcial FROM hist_mes ORDER BY mes").all<{ mes: string; al: string; parcial: number }>()).results;
  const cargados = disponibles.map((d) => d.mes);
  if (!cargados.length) {
    faltan.push(`Todavía no hay ${fuente} del portal cargadas.`);
    return vacia();
  }
  const textos = cadenas(entrada.periodos, MAX_PERIODOS);
  if (!textos.length) textos.push(cargados.at(-1)!);
  const validos: Periodo[] = [];
  for (const t of textos) {
    const v = resolverPeriodo(t, cargados, faltan);
    if (v && !validos.some((x) => x.periodo === v.periodo)) validos.push(v);
  }
  if (!validos.length) return vacia();

  const usados = [...new Set(validos.flatMap((v) => v.meses))].sort();
  const filas = (
    await p.env.DB.prepare(
      `SELECT h.mes, h.dist, h.m, h.p, h.pm, h.pp, h.v, h.pv, d.nombre, d.sub, d.compania, c.nombre AS cnombre, s.red
       FROM hist_hycite h LEFT JOIN hist_dist d ON d.dist = h.dist LEFT JOIN hist_compania c ON c.id = d.compania LEFT JOIN hist_sub s ON s.sub = d.sub
       WHERE h.mes IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(usados)).all<FilaHycite>()
  ).results;
  // Los grupos salen de la estructura: uno sin compras en el periodo sale en $0, no como "no encontrado".
  const estructura =
    por === "red"
      ? ["CHASEP GLOBAL", "CHASEP", "MEJAB"]
      : (
          await p.env.DB.prepare(
            por === "subterritorio"
              ? "SELECT sub AS g FROM hist_sub"
              : por === "compania"
                ? "SELECT nombre AS g FROM hist_compania"
                : "SELECT CASE WHEN nombre IS NULL THEN dist ELSE nombre || ' (' || dist || ')' END AS g FROM hist_dist",
          ).all<{ g: string }>()
        ).results.map((x) => x.g);
  const todos = [...new Set([...estructura, ...filas.flatMap((f) => gruposDeFila(por, f))])];
  let elegidos: string[];
  if (pedidos.length) {
    elegidos = [];
    for (const g of pedidos) {
      const hallado = buscarGrupo(clavePedida(por, g), todos);
      if (!hallado) faltan.push(`No encontré ${g} en ${ETIQUETA_POR[por]}.`);
      else if (!elegidos.includes(hallado)) elegidos.push(hallado);
    }
  } else elegidos = [...todos].sort((a, b) => a.localeCompare(b, "es"));
  if (!elegidos.length) return vacia();

  // Suma por grupo y mes: actual y año anterior.
  const porMes = new Map<string, { a: number; b: number }>();
  const conjunto = new Set(elegidos);
  for (const f of filas) {
    const a = fuente === "ventas" ? f.v : f.m + f.p;
    const b = fuente === "ventas" ? f.pv : f.pm + f.pp;
    for (const g of gruposDeFila(por, f)) {
      if (!conjunto.has(g)) continue;
      const s = porMes.get(`${g}|${f.mes}`) ?? { a: 0, b: 0 };
      s.a += a;
      s.b += b;
      porMes.set(`${g}|${f.mes}`, s);
    }
  }
  const suma = (g: string, meses: string[]) => meses.reduce((t, m) => ({ a: t.a + (porMes.get(`${g}|${m}`)?.a ?? 0), b: t.b + (porMes.get(`${g}|${m}`)?.b ?? 0) }), { a: 0, b: 0 });
  const celdas = (s: { a: number; b: number }) => [dinero(s.a), dinero(s.b), dif(s.a - s.b), porcentaje(crecimiento(s.a, s.b))];

  // Orden y límite de grupos según el último periodo (o todo lo pedido, mes a mes).
  const clave = (g: string) => suma(g, mesAMes ? usados : validos.at(-1)!.meses).a;
  const notas: string[] = [];
  let grupos = elegidos;
  if (entrada.orden === "mayor") grupos = [...elegidos].sort((x, y) => clave(y) - clave(x));
  else if (entrada.orden === "menor") grupos = [...elegidos].sort((x, y) => clave(x) - clave(y));
  if (grupos.length > limite) {
    notas.push(`Mostrando ${limite} de ${grupos.length} grupos (el total suma solo los mostrados).`);
    grupos = grupos.slice(0, limite);
  }
  // Renglón Total con 2 o más grupos que no se enciman (en "red", CHASEP GLOBAL ya es el total de las dos redes).
  const conTotal = grupos.length >= 2 && (por !== "red" || !grupos.includes("CHASEP GLOBAL"));
  const etiquetaTotal = por === "red" ? "Total (CHASEP + MEJAB)" : `Total (${grupos.length} ${ETIQUETA_POR[por]})`;
  const sumaTotal = (meses: string[]) => grupos.reduce((t, g) => {
    const x = suma(g, meses);
    return { a: t.a + x.a, b: t.b + x.b };
  }, { a: 0, b: 0 });

  let columnas: string[];
  let tabla: { grupo: string; celdas: string[]; barra: number | null }[];
  if (mesAMes) {
    const meses = usados.length > MAX_PERIODOS ? usados.slice(-MAX_PERIODOS) : usados;
    if (meses.length < usados.length) notas.push(`Solo los últimos ${MAX_PERIODOS} meses.`);
    columnas = [grupos.length === 1 ? "Mes" : "Grupo · mes", fuente === "ventas" ? "Ventas" : "Compras", "Año anterior", "Dif.", "%"];
    tabla = grupos.flatMap((g) => meses.map((m) => ({ grupo: grupos.length === 1 ? nombreMes(m) : `${g} · ${nombreMes(m)}`, celdas: celdas(suma(g, [m])), barra: suma(g, [m]).a })));
    const totales = conTotal ? meses.map((m) => ({ grupo: `${etiquetaTotal} · ${nombreMes(m)}`, celdas: celdas(sumaTotal([m])), barra: null })) : [];
    // Los renglones Total nunca se cortan: si no cabe todo, se cortan los de los grupos.
    if (tabla.length + totales.length > MAX_FILAS) {
      notas.push(`Mostrando ${MAX_FILAS - totales.length} de ${tabla.length} filas de grupos, más los totales.`);
      tabla = tabla.slice(0, MAX_FILAS - totales.length);
    }
    tabla = [...tabla, ...totales];
  } else {
    const uno = validos.length === 1;
    columnas = ["Grupo", ...validos.flatMap((v) => (uno ? [v.etiqueta, "Año anterior", "Dif.", "%"] : [v.etiqueta, `${v.etiqueta} · Año anterior`, `${v.etiqueta} · Dif.`, `${v.etiqueta} · %`]))];
    tabla = grupos.map((g) => ({ grupo: g, celdas: validos.flatMap((v) => celdas(suma(g, v.meses))), barra: suma(g, validos.at(-1)!.meses).a }));
    if (conTotal) tabla.push({ grupo: etiquetaTotal, celdas: validos.flatMap((v) => celdas(sumaTotal(v.meses))), barra: null });
  }

  for (const d of disponibles.filter((x) => x.parcial && usados.includes(x.mes))) {
    const [, , dia] = d.al.split("-");
    notas.unshift(`${mayus(nombreMes(d.mes))} es parcial (al ${Number(dia)} de ${MESES_LARGOS[Number(d.mes.slice(4)) - 1]}).`);
  }
  const ultimo = validos.at(-1)!;
  const resumen = [...tabla.filter((f) => f.grupo.startsWith("Total (")).slice(0, 1), ...tabla.filter((f) => !f.grupo.startsWith("Total ("))]
    .slice(0, 4)
    .map((f) => `${f.grupo}: ${f.celdas[0]} (${mesAMes ? "" : `${ultimo.etiqueta}, `}${f.celdas[3]} vs año anterior)`)
    .join("; ");
  const corte = disponibles.find((d) => d.mes === usados.at(-1))?.al ?? null;
  return { titulo, columnas, filas: tabla, nota: notas.join(" ") || null, faltan, resumen: `${resumen}.`, id: "", fuente: fuenteTxt, corte, ruta };
}
