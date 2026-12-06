// Fase 4 · Estado: a qué hora se espera cada reporte y si llegó. Funciones puras, más la lectura de D1.
// Todas las horas son de CDMX (UTC−6 todo el año, igual que silencio.ts).
import { ErrorValidacion } from "./config";
import { esObjeto } from "./validar-ingest";

/**
 * Horario de un tipo. `semana`: `dias` de 0 (domingo) a 6 (sábado). `mes`: del 1 al 31, y −1 = último
 * día, −2 = penúltimo. `horas` en "HH:MM". Cada combinación de día y hora es una corrida esperada.
 */
export type Horario = {
  tipo: string;
  vigilar: boolean;
  cada: "semana" | "mes";
  dias: number[];
  horas: string[];
  /** Minutos que se espera un reporte antes de darlo por no llegado. Sin el campo, 30. */
  tolerancia?: number;
  /** Solo en `semana`: días del mes (como en `mes`) en que no se espera corrida. P. ej. [1]: no corre si cae en día 1. */
  excepto?: number[];
  /** Desde cuándo vale este horario. Lo pone el Worker al cambiarlo o al encender "Vigilar" (`conDesde`). */
  desde?: string;
};
/**
 * Fila `horarios` de config. Lo anterior a `desde` no se vigila (ni se pinta en rojo ni avisa); tampoco lo
 * anterior al `desde` de cada horario.
 */
export type Horarios = { desde: string; tipos: Horario[] };
export type Semaforo = "verde" | "amarillo" | "rojo" | "gris";

/** Un reporte llega "a tiempo" hasta 30 min después de su hora; pasado eso sin llegar, falta. Cada horario puede traer la suya. */
export const TOLERANCIA_MIN = 30;
export const TOLERANCIA_MS = TOLERANCIA_MIN * 60_000;
const TOLERANCIA_MAX_MIN = 240;
export const toleranciaMs = (h: Horario) => (h.tolerancia ?? TOLERANCIA_MIN) * 60_000;
/** Una llegada cuenta para su corrida desde 60 min antes de la hora (una corrida adelantada a mano). */
export const ANTICIPO_MS = 60 * 60_000;

const MS_DIA = 86_400_000;
const DESFASE_CDMX_MS = 6 * 3_600_000;
const DIAS_BUSQUEDA = 62; // cubre un horario mensual aunque el mes no tenga ese día
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Medianoche (en UTC) del día de CDMX en que cae `ms`. */
const diaCdmx = (ms: number) => Math.floor((ms - DESFASE_CDMX_MS) / MS_DIA) * MS_DIA;

/** ¿El día del mes de `f` está en la lista? (1…31, −1 = último, −2 = penúltimo) */
function esDiaDelMes(dias: number[], f: Date): boolean {
  const n = f.getUTCDate();
  const ultimo = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
  return dias.includes(n) || (n === ultimo && dias.includes(-1)) || (n === ultimo - 1 && dias.includes(-2));
}

function tocaEseDia(h: Horario, dia: number): boolean {
  const f = new Date(dia);
  if (h.cada === "semana") return h.dias.includes(f.getUTCDay()) && !esDiaDelMes(h.excepto ?? [], f);
  return esDiaDelMes(h.dias, f);
}

/** El instante (ms UTC) de una hora "HH:MM" de CDMX en ese día. */
function instante(dia: number, hhmm: string): number {
  const [hh, mm] = hhmm.split(":").map(Number);
  return dia + hh * 3_600_000 + mm * 60_000 + DESFASE_CDMX_MS;
}

/** La corrida esperada más reciente (≤ ahora), o null si no hay ninguna en los últimos 62 días. */
export function ultimaCorrida(h: Horario, ahoraMs: number): number | null {
  const horas = [...h.horas].sort().reverse();
  const hoy = diaCdmx(ahoraMs);
  for (let i = 0; i <= DIAS_BUSQUEDA; i++) {
    const dia = hoy - i * MS_DIA;
    if (!tocaEseDia(h, dia)) continue;
    for (const hora of horas) {
      const t = instante(dia, hora);
      if (t <= ahoraMs) return t;
    }
  }
  return null;
}

/** La primera corrida esperada después de ahora, o null si no hay ninguna en los próximos 62 días. */
export function proximaCorrida(h: Horario, ahoraMs: number): number | null {
  const horas = [...h.horas].sort();
  const hoy = diaCdmx(ahoraMs);
  for (let i = 0; i <= DIAS_BUSQUEDA; i++) {
    const dia = hoy + i * MS_DIA;
    if (!tocaEseDia(h, dia)) continue;
    for (const hora of horas) {
      const t = instante(dia, hora);
      if (t > ahoraMs) return t;
    }
  }
  return null;
}

/**
 * Color de la última corrida esperada de un tipo vigilado. Verde: llegó dentro de su tolerancia (30 min si el
 * horario no trae otra). Amarillo: llegó más tarde, o ya pasó su hora y todavía no llega. Rojo: pasó la tolerancia y no llegó.
 * Gris: no hay corrida, o es anterior a `desde` (lo de antes de vigilar no se califica: sus horas de
 * llegada vienen de la importación).
 */
export function semaforo(
  esperadaMs: number | null,
  llegadaMs: number | null,
  ahoraMs: number,
  desdeMs: number,
  tolerancia = TOLERANCIA_MS,
): Semaforo {
  if (esperadaMs === null || esperadaMs < desdeMs) return "gris";
  if (llegadaMs !== null) return llegadaMs <= esperadaMs + tolerancia ? "verde" : "amarillo";
  return ahoraMs - esperadaMs >= tolerancia ? "rojo" : "amarillo";
}

/** Desde cuándo se vigila un tipo: lo más tarde entre el inicio general y el último cambio de su horario. */
export function desdeDe(h: Horario, general: string): number {
  return Math.max(Date.parse(general), h.desde ? Date.parse(h.desde) : 0);
}

// La tolerancia no cuenta: cambiarla no mueve las corridas esperadas.
const mismoHorario = (a: Horario, b: Horario) =>
  a.cada === b.cada && a.dias.join() === b.dias.join() && a.horas.join() === b.horas.join() &&
  (a.excepto ?? []).join() === (b.excepto ?? []).join();

/**
 * Los horarios que se van a guardar, cada uno con su `desde`. Uno nuevo, uno al que le cambiaron días,
 * horas o excepciones y uno al que le encendieron "Vigilar" empiezan a contar `ahora`: con el horario viejo no se puede
 * saber si su última corrida "llegó", y saldría un "No llegó" de algo que nadie esperaba. Los demás
 * conservan el suyo.
 */
export function conDesde(nuevos: Horario[], guardados: Horario[], ahora: string): Horario[] {
  return nuevos.map((n) => {
    const previo = guardados.find((g) => g.tipo === n.tipo);
    const sigue = previo !== undefined && mismoHorario(previo, n) && !(n.vigilar && !previo.vigilar);
    const desde = sigue ? previo.desde : ahora;
    return desde === undefined ? n : { ...n, desde };
  });
}

/**
 * Entre dos corridas del mismo día debe caber la tolerancia de la primera más el anticipo de la segunda
 * (60 min): con menos, una llegada dentro de la tolerancia contaría para la corrida siguiente y la falta
 * de la primera no se revisaría.
 */
const ANTICIPO_MIN = ANTICIPO_MS / 60_000;
const DIA_DEL_MES = (n: number) => (n >= 1 && n <= 31) || n === -1 || n === -2;
// 1…31 y al final penúltimo (−2) y último (−1).
const ordenDelMes = (a: number, b: number) => (a < 0 ? 100 + a : a) - (b < 0 ? 100 + b : b);
const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

const mal = (campo: string, que: string): never => {
  throw new ErrorValidacion(campo, `${campo} inválido: ${que}`);
};
const enteros = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => Number.isInteger(n));

/**
 * Revisa el cuerpo de `PUT /horarios` (`{ tipos: Horario[] }`). Devuelve la lista ordenada y sin repetidos.
 * El `desde` de cada horario no se toma del cuerpo: lo pone `conDesde`.
 */
export function validarHorarios(valor: unknown, idsDeTipo: string[]): Horario[] {
  if (!esObjeto(valor) || !Array.isArray(valor.tipos)) return mal("horarios", "debe traer la lista `tipos`");
  const vistos = new Set<string>();
  return valor.tipos.map((v: unknown) => {
    if (!esObjeto(v) || typeof v.tipo !== "string" || !idsDeTipo.includes(v.tipo)) return mal("horarios", "trae un tipo que no existe");
    const campo = (c: string) => `horarios.${v.tipo}.${c}`;
    if (vistos.has(v.tipo)) mal(campo("tipo"), "está repetido");
    vistos.add(v.tipo);
    if (typeof v.vigilar !== "boolean") mal(campo("vigilar"), "debe ser booleano");
    if (v.cada !== "semana" && v.cada !== "mes") mal(campo("cada"), "debe ser semana o mes");
    const dias = v.dias;
    if (!enteros(dias) || dias.length === 0 || new Set(dias).size !== dias.length) return mal(campo("dias"), "al menos un día, sin repetir");
    const diaValido = v.cada === "semana" ? (n: number) => n >= 0 && n <= 6 : DIA_DEL_MES;
    if (!dias.every(diaValido)) mal(campo("dias"), v.cada === "semana" ? "de 0 (domingo) a 6 (sábado)" : "del 1 al 31, −1 (último) o −2 (penúltimo)");
    const horas = v.horas;
    if (!Array.isArray(horas) || horas.length < 1 || horas.length > 4) return mal(campo("horas"), "de 1 a 4 horas");
    if (!horas.every((x): x is string => typeof x === "string" && HORA.test(x))) return mal(campo("horas"), "formato HH:MM");
    if (new Set(horas).size !== horas.length) mal(campo("horas"), "sin repetir");
    const tolerancia = v.tolerancia === undefined ? TOLERANCIA_MIN : v.tolerancia;
    if (!Number.isInteger(tolerancia) || (tolerancia as number) < TOLERANCIA_MIN || (tolerancia as number) > TOLERANCIA_MAX_MIN) {
      return mal(campo("tolerancia"), `de ${TOLERANCIA_MIN} a ${TOLERANCIA_MAX_MIN} minutos`);
    }
    const separacion = (tolerancia as number) + ANTICIPO_MIN;
    const enOrden = [...horas].sort();
    if (enOrden.some((x, i) => i > 0 && minutos(x) - minutos(enOrden[i - 1]) < separacion)) {
      mal(campo("horas"), `con al menos ${separacion} min entre una y otra (su tolerancia más una hora)`);
    }
    const excepto = v.excepto === undefined ? [] : v.excepto;
    if (!enteros(excepto) || new Set(excepto).size !== excepto.length || !excepto.every(DIA_DEL_MES)) {
      return mal(campo("excepto"), "días del mes del 1 al 31, −1 (último) o −2 (penúltimo), sin repetir");
    }
    if (excepto.length > 0 && v.cada !== "semana") mal(campo("excepto"), "solo en horarios por semana");
    return {
      tipo: v.tipo,
      vigilar: v.vigilar as boolean,
      cada: v.cada as Horario["cada"],
      dias: [...dias].sort(ordenDelMes),
      horas: enOrden,
      // Solo viajan si dicen algo: la tolerancia de siempre y la lista vacía no se guardan.
      ...(tolerancia === TOLERANCIA_MIN ? {} : { tolerancia: tolerancia as number }),
      ...(excepto.length === 0 ? {} : { excepto: [...excepto].sort(ordenDelMes) }),
    };
  });
}

/** El `desde` de cuando no hay fila `horarios`: nada se vigila. */
export const SIN_VIGILANCIA = "9999-12-31T00:00:00.000Z";

/** Lee la fila `horarios` de config. Si no existe (antes de la migración 0006), nada se vigila. */
export async function leerHorarios(db: D1Database): Promise<Horarios> {
  const f = await db.prepare("SELECT valor FROM config WHERE clave = 'horarios'").first<{ valor: string }>();
  return f ? (JSON.parse(f.valor) as Horarios) : { desde: SIN_VIGILANCIA, tipos: [] };
}

/**
 * La primera llegada que cuenta para una corrida: desde 60 min antes de su hora y hasta 60 min antes de
 * la siguiente (así cada llegada cuenta para una sola corrida). Una fila, con `en` NULL si no llegó.
 */
export function consultaLlegada(db: D1Database, tipo: string, esperadaMs: number, proximaMs: number | null): D1PreparedStatement {
  const hasta = proximaMs === null ? SIN_VIGILANCIA : new Date(proximaMs - ANTICIPO_MS).toISOString();
  return db
    .prepare("SELECT min(en) AS en FROM llegadas WHERE tipo = ?1 AND en >= ?2 AND en < ?3")
    .bind(tipo, new Date(esperadaMs - ANTICIPO_MS).toISOString(), hasta);
}
