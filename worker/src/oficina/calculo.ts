/**
 * CHASEP Oficina · lógica pura (sin D1 ni red). Dinero en centavos enteros; fechas como "AAAA-MM-DD" (calendario de la CDMX).
 * Reglas en docs/oficina/contrato.md.
 */

export type Fechas = { id: string; inicio: string; fin: string; pago: string; limite: string; aviso: string };
export type Cargo = {
  id: number;
  distribuidor_id: number;
  mes: string;
  tipo: "renta" | "recargo" | "multa" | "adicional";
  monto: number;
  motivo: string | null;
  mes_origen: string | null;
  estado: "activo" | "quitar_pendiente" | "quitado";
};
export type Pago = { id: number; distribuidor_id: number; fecha: string; monto: number };

const DIA_MS = 86_400_000;
const dos = (n: number) => String(n).padStart(2, "0");
const aTexto = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())}`;
};
export const aMs = (fecha: string) => Date.UTC(+fecha.slice(0, 4), +fecha.slice(5, 7) - 1, +fecha.slice(8, 10));
export const sumarDias = (fecha: string, dias: number) => aTexto(aMs(fecha) + dias * DIA_MS);
export const diasEntre = (desde: string, hasta: string) => Math.round((aMs(hasta) - aMs(desde)) / DIA_MS);
const ultimoDia = (anio: number, mes: number) => new Date(Date.UTC(anio, mes, 0)).getUTCDate();

/** Fechas de una quincena: del 1 al 15 o del 16 al último; se paga el día 15 o el último, o el viernes antes si cae en fin de semana. */
export function fechasQuincena(anio: number, mes: number, n: 1 | 2, diasLimite: number, diasAviso: number): Fechas {
  const inicio = `${anio}-${dos(mes)}-${n === 1 ? "01" : "16"}`;
  const fin = `${anio}-${dos(mes)}-${n === 1 ? "15" : dos(ultimoDia(anio, mes))}`;
  const dia = new Date(aMs(fin)).getUTCDay();
  const pago = dia === 6 ? sumarDias(fin, -1) : dia === 0 ? sumarDias(fin, -2) : fin;
  return { id: `${anio}-${dos(mes)}-${n}`, inicio, fin, pago, limite: sumarDias(pago, -diasLimite), aviso: sumarDias(pago, -diasAviso) };
}

export function quincenaDe(fecha: string): { anio: number; mes: number; n: 1 | 2 } {
  return { anio: +fecha.slice(0, 4), mes: +fecha.slice(5, 7), n: +fecha.slice(8, 10) <= 15 ? 1 : 2 };
}

export function fechasDeId(id: string, diasLimite: number, diasAviso: number): Fechas {
  const m = /^(\d{4})-(\d{2})-([12])$/.exec(id);
  if (!m) throw new Error(`id de quincena inválido: ${id}`);
  return fechasQuincena(+m[1], +m[2], +m[3] as 1 | 2, diasLimite, diasAviso);
}

/**
 * El sueldo mensual vigente al empezar la quincena: un cambio a media quincena cuenta desde la siguiente. Quien entra a media
 * quincena aún no tiene sueldo al empezarla: usa el primero que empiece dentro de ella.
 */
export function sueldoVigente(sueldos: { desde: string; mensual: number }[], q: Fechas): number {
  let vigente: { desde: string; mensual: number } | null = null;
  for (const s of sueldos) if (s.desde <= q.inicio && (!vigente || s.desde > vigente.desde)) vigente = s;
  if (!vigente) for (const s of sueldos) if (s.desde <= q.fin && (!vigente || s.desde < vigente.desde)) vigente = s;
  return vigente?.mensual ?? 0;
}

/** Media quincena por persona, prorrateada por días naturales si entra o sale dentro de la quincena. */
export function nominaPersona(mensual: number, alta: string, baja: string | null, q: Fechas): { dias: number; diasQuincena: number; monto: number } {
  const diasQuincena = diasEntre(q.inicio, q.fin) + 1;
  const desde = alta > q.inicio ? alta : q.inicio;
  const hasta = baja && baja < q.fin ? baja : q.fin;
  const dias = Math.max(0, diasEntre(desde, hasta) + 1);
  const mitad = Math.round(mensual / 2);
  return { dias, diasQuincena, monto: dias === diasQuincena ? mitad : Math.round((mensual / 2) * (dias / diasQuincena)) };
}

/** Descuento por faltas: sueldo mensual / 30 por día (negativo). */
export const descuentoFalta = (mensual: number, dias: number) => -Math.round((mensual * dias) / 30);

/** Variación contra el promedio de los meses previos que tuvieron monto; pide nota si se aparta más de `umbralPct`. */
export function variacion(monto: number, previos: number[], umbralPct: number): { promedio: number | null; pct: number | null; pideNota: boolean } {
  const conMonto = previos.filter((p) => p > 0);
  if (!conMonto.length) return { promedio: null, pct: null, pideNota: false };
  const promedio = Math.round(conMonto.reduce((a, b) => a + b, 0) / conMonto.length);
  const exacto = ((monto - promedio) / promedio) * 100;
  // La regla usa el exacto; lo que se muestra va en entero.
  return { promedio, pct: Math.round(exacto), pideNota: Math.abs(exacto) > umbralPct };
}

export function saldoCaja(movs: { tipo: "deposito" | "gasto"; monto: number }[], cajaPct: number) {
  let deposito = 0;
  let gastado = 0;
  for (const m of movs) m.tipo === "deposito" ? (deposito += m.monto) : (gastado += m.monto);
  const saldo = deposito - gastado;
  return { deposito, gastado, saldo, reponer: deposito > 0 && saldo < (deposito * cajaPct) / 100 ? gastado : null };
}

const orden = (a: Cargo, b: Cargo) => (a.mes < b.mes ? -1 : a.mes > b.mes ? 1 : a.id - b.id);

/** Aplica los pagos de cada distribuidor al cargo vivo más viejo. Lo quitado no cuenta; lo que espera aprobación para quitarse, sí. */
export function aplicarPagos(cargos: Cargo[], pagos: Pago[]): (Cargo & { pagado: number; saldo: number })[] {
  const disponible = new Map<number, number>();
  for (const p of pagos) disponible.set(p.distribuidor_id, (disponible.get(p.distribuidor_id) ?? 0) + p.monto);
  return [...cargos].sort(orden).map((c) => {
    if (c.estado === "quitado") return { ...c, pagado: 0, saldo: 0 };
    const hay = disponible.get(c.distribuidor_id) ?? 0;
    const pagado = Math.min(hay, c.monto);
    disponible.set(c.distribuidor_id, hay - pagado);
    return { ...c, pagado, saldo: c.monto - pagado };
  });
}

/** Recargos que tocan el día 1 de `mes`: uno por cada renta de un mes anterior con saldo y sin recargo propio. */
export function recargosDelMes(mes: string, cargos: Cargo[], pagos: Pago[], recargo: number): Omit<Cargo, "id">[] {
  const conRecargo = new Set(cargos.filter((c) => c.tipo === "recargo" && c.mes_origen).map((c) => `${c.distribuidor_id}|${c.mes_origen}`));
  return aplicarPagos(cargos, pagos)
    .filter((c) => c.tipo === "renta" && c.mes < mes && c.saldo > 0 && !conRecargo.has(`${c.distribuidor_id}|${c.mes}`))
    .map((c) => ({ distribuidor_id: c.distribuidor_id, mes, tipo: "recargo" as const, monto: recargo, motivo: `Renta ${c.mes} sin pagar`, mes_origen: c.mes, estado: "activo" as const }));
}
