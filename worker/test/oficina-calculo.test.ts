import { describe, expect, it } from "vitest";
import {
  aplicarPagos,
  descuentoFalta,
  fechasQuincena,
  nominaPersona,
  quincenaDe,
  recargosDelMes,
  saldoCaja,
  sueldoVigente,
  variacion,
  type Cargo,
} from "../src/oficina/calculo";

const q2dic = fechasQuincena(2026, 12, 2, 3, 5);

describe("fechas de la quincena", () => {
  it("2ª de diciembre 2026: paga jueves 31, límite lunes 28, aviso sábado 26", () => {
    expect(q2dic).toEqual({ id: "2026-12-2", inicio: "2026-12-16", fin: "2026-12-31", pago: "2026-12-31", limite: "2026-12-28", aviso: "2026-12-26" });
  });
  it("1ª de enero 2027: viernes 15", () => {
    const q = fechasQuincena(2027, 1, 1, 3, 5);
    expect(q.pago).toBe("2027-01-15");
    expect(q.limite).toBe("2027-01-12");
    expect(q.aviso).toBe("2027-01-10");
    expect(q.inicio).toBe("2027-01-01");
    expect(q.fin).toBe("2027-01-15");
  });
  it("pago en sábado o domingo se recorre al viernes", () => {
    expect(fechasQuincena(2027, 5, 1, 3, 5).pago).toBe("2027-05-14");
    const feb = fechasQuincena(2027, 2, 2, 3, 5);
    expect(feb.pago).toBe("2027-02-26");
    expect(feb.fin).toBe("2027-02-28");
  });
  it("quincenaDe", () => {
    expect(quincenaDe("2026-12-15")).toEqual({ anio: 2026, mes: 12, n: 1 });
    expect(quincenaDe("2026-12-16")).toEqual({ anio: 2026, mes: 12, n: 2 });
  });
});

describe("nómina", () => {
  it("prorratea altas y bajas por días naturales", () => {
    expect(nominaPersona(1000000, "2026-12-22", null, q2dic)).toEqual({ dias: 10, diasQuincena: 16, monto: 312500 });
    expect(nominaPersona(1400000, "2024-03-01", null, q2dic).monto).toBe(700000);
    expect(nominaPersona(1400000, "2024-03-01", "2026-12-20", q2dic).dias).toBe(5);
    expect(nominaPersona(1400000, "2024-03-01", "2026-12-10", q2dic).monto).toBe(0);
    expect(nominaPersona(1400000, "2027-01-02", null, q2dic).monto).toBe(0);
  });
  it("falta = mensual / 30 por día", () => {
    expect(descuentoFalta(1100000, 1)).toBe(-36667);
    expect(descuentoFalta(1100000, 2)).toBe(-73333);
  });
  it("el cambio de sueldo cuenta desde la siguiente quincena", () => {
    const s = [{ desde: "2026-01-01", mensual: 1000000 }, { desde: "2026-12-20", mensual: 1200000 }];
    expect(sueldoVigente(s, q2dic)).toBe(1000000);
    expect(sueldoVigente(s, fechasQuincena(2027, 1, 1, 3, 5))).toBe(1200000);
    expect(sueldoVigente([], q2dic)).toBe(0);
    expect(sueldoVigente([{ desde: "2026-12-22", mensual: 1000000 }], q2dic)).toBe(1000000);
    expect(sueldoVigente([{ desde: "2027-01-05", mensual: 1000000 }], q2dic)).toBe(0);
  });
});

describe("gastos y caja", () => {
  it("variación contra el promedio de 3 meses", () => {
    const v = variacion(340000, [180000, 190000, 185000], 30);
    expect(v.promedio).toBe(185000);
    expect(v.pideNota).toBe(true);
    expect(v.pct).toBe(84); // entero: así lo leen las dos apps
    expect(variacion(190000, [180000, 190000, 185000], 30).pideNota).toBe(false);
    expect(variacion(100000, [], 30)).toEqual({ promedio: null, pct: null, pideNota: false });
  });
  it("caja chica sugiere reponer bajo 25 %", () => {
    expect(saldoCaja([{ tipo: "deposito", monto: 500000 }, { tipo: "gasto", monto: 386000 }], 25)).toEqual({ deposito: 500000, gastado: 386000, saldo: 114000, reponer: 386000 });
    expect(saldoCaja([{ tipo: "deposito", monto: 500000 }, { tipo: "gasto", monto: 100000 }], 25).reponer).toBeNull();
  });
});

describe("distribuidores", () => {
  const renta = (id: number, mes: string, monto: number, extra: Partial<Cargo> = {}): Cargo => ({ id, distribuidor_id: 1, mes, tipo: "renta", monto, motivo: null, mes_origen: null, estado: "activo", ...extra });
  it("un pago parcial deja saldo y se aplica al más viejo", () => {
    const r = aplicarPagos([renta(2, "2026-12", 700000), renta(1, "2026-11", 600000)], [{ id: 1, distribuidor_id: 1, fecha: "2026-12-05", monto: 800000 }]);
    expect(r.map((c) => [c.mes, c.pagado, c.saldo])).toEqual([["2026-11", 600000, 0], ["2026-12", 200000, 500000]]);
    const p = aplicarPagos([renta(1, "2026-12", 700000)], [{ id: 1, distribuidor_id: 1, fecha: "2026-12-05", monto: 400000 }]);
    expect(p[0].saldo).toBe(300000);
  });
  it("lo quitado no cuenta y lo que espera aprobación sí", () => {
    const r = aplicarPagos([renta(1, "2026-11", 600000, { estado: "quitado" }), renta(2, "2026-12", 700000, { estado: "quitar_pendiente" })], []);
    expect(r.map((c) => c.saldo)).toEqual([0, 700000]);
  });
  it("un recargo por renta atrasada, nunca dos", () => {
    const nov = renta(1, "2026-11", 600000);
    const nuevos = recargosDelMes("2026-12", [nov], [], 250000);
    expect(nuevos).toEqual([{ distribuidor_id: 1, mes: "2026-12", tipo: "recargo", monto: 250000, motivo: "Renta 2026-11 sin pagar", mes_origen: "2026-11", estado: "activo" }]);
    const ya: Cargo = { id: 9, ...nuevos[0] };
    expect(recargosDelMes("2026-12", [nov, ya], [], 250000)).toEqual([]);
    expect(recargosDelMes("2027-01", [nov, ya], [], 250000)).toEqual([]);
    expect(recargosDelMes("2026-12", [nov], [{ id: 1, distribuidor_id: 1, fecha: "2026-11-30", monto: 600000 }], 250000)).toEqual([]);
    expect(recargosDelMes("2026-12", [renta(3, "2026-12", 600000)], [], 250000)).toEqual([]);
  });
});
