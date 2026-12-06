import { describe, expect, it } from "vitest";
import { ErrorValidacion } from "../src/config";
import { conDesde, desdeDe, proximaCorrida, semaforo, TOLERANCIA_MS, toleranciaMs, ultimaCorrida, validarHorarios } from "../src/horarios";
import type { Horario } from "../src/horarios";

/** Milisegundos de una fecha y hora de CDMX (UTC−6). */
const cdmx = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm}:00-06:00`);
const MIN = 60_000;

const BUDGET: Horario = { tipo: "budget", vigilar: true, cada: "semana", dias: [0, 3], horas: ["17:05"] };
const ICEBREAKERS: Horario = { tipo: "icebreakers", vigilar: true, cada: "semana", dias: [1, 2, 3, 4, 5, 6], horas: ["11:25", "19:25"] };
const QUINCENA: Horario = { tipo: "quincena", vigilar: true, cada: "mes", dias: [14, -2], horas: ["16:56"] };

describe("corridas esperadas (hora de CDMX)", () => {
  it("budget: el domingo 6-dic a las 17:04 la última fue el miércoles; a las 17:05 ya es la de hoy", () => {
    expect(ultimaCorrida(BUDGET, cdmx("2026-12-06", "17:04"))).toBe(cdmx("2026-12-02", "17:05"));
    expect(proximaCorrida(BUDGET, cdmx("2026-12-06", "17:04"))).toBe(cdmx("2026-12-06", "17:05"));
    expect(ultimaCorrida(BUDGET, cdmx("2026-12-06", "17:05"))).toBe(cdmx("2026-12-06", "17:05"));
    expect(proximaCorrida(BUDGET, cdmx("2026-12-06", "17:05"))).toBe(cdmx("2026-12-09", "17:05"));
    expect(ultimaCorrida(BUDGET, cdmx("2026-12-06", "17:06"))).toBe(cdmx("2026-12-06", "17:05"));
  });

  it("el día es el de CDMX, no el de UTC: a las 23:30 del domingo sigue siendo domingo", () => {
    // 23:30 CDMX del domingo ya es lunes 05:30 en UTC.
    expect(ultimaCorrida(BUDGET, cdmx("2026-12-06", "23:30"))).toBe(cdmx("2026-12-06", "17:05"));
    expect(proximaCorrida(ICEBREAKERS, cdmx("2026-12-06", "23:30"))).toBe(cdmx("2026-12-07", "11:25"));
  });

  it("icebreakers: dos corridas al día de lunes a sábado; el domingo no corre", () => {
    expect(ultimaCorrida(ICEBREAKERS, cdmx("2026-12-07", "15:00"))).toBe(cdmx("2026-12-07", "11:25"));
    expect(proximaCorrida(ICEBREAKERS, cdmx("2026-12-07", "15:00"))).toBe(cdmx("2026-12-07", "19:25"));
    expect(ultimaCorrida(ICEBREAKERS, cdmx("2026-12-07", "20:00"))).toBe(cdmx("2026-12-07", "19:25"));
    expect(ultimaCorrida(ICEBREAKERS, cdmx("2026-12-06", "20:00"))).toBe(cdmx("2026-12-05", "19:25"));
    expect(proximaCorrida(ICEBREAKERS, cdmx("2026-12-05", "20:00"))).toBe(cdmx("2026-12-07", "11:25"));
  });

  it("quincena: el 14 y el penúltimo día, en meses de 31, 30 y 28 días", () => {
    expect(proximaCorrida(QUINCENA, cdmx("2026-12-06", "12:00"))).toBe(cdmx("2026-12-14", "16:56"));
    expect(proximaCorrida(QUINCENA, cdmx("2026-12-14", "17:00"))).toBe(cdmx("2026-12-30", "16:56"));
    expect(proximaCorrida(QUINCENA, cdmx("2027-04-15", "00:00"))).toBe(cdmx("2027-04-29", "16:56"));
    expect(proximaCorrida(QUINCENA, cdmx("2027-02-15", "00:00"))).toBe(cdmx("2027-02-27", "16:56"));
    expect(ultimaCorrida(QUINCENA, cdmx("2027-03-01", "00:00"))).toBe(cdmx("2027-02-27", "16:56"));
  });

  it("un día 31 no genera corrida en un mes de 30; el último día (−1) sí", () => {
    const dia31: Horario = { tipo: "kof", vigilar: true, cada: "mes", dias: [31], horas: ["08:49"] };
    expect(proximaCorrida(dia31, cdmx("2027-06-01", "00:00"))).toBe(cdmx("2027-07-31", "08:49"));
    const ultimo: Horario = { ...dia31, dias: [-1] };
    expect(proximaCorrida(ultimo, cdmx("2027-06-01", "00:00"))).toBe(cdmx("2027-06-30", "08:49"));
  });

  it("un horario semanal puede saltarse días del mes: CHASEP interno no corre el lunes que cae en día 1", () => {
    const interno: Horario = { tipo: "chasep_interno", vigilar: true, cada: "semana", dias: [1], horas: ["09:28"], excepto: [1] };
    // 1-feb-2027 y 1-mar-2027 son lunes.
    expect(ultimaCorrida(interno, cdmx("2027-02-01", "12:00"))).toBe(cdmx("2027-01-25", "09:28"));
    expect(proximaCorrida(interno, cdmx("2027-01-26", "00:00"))).toBe(cdmx("2027-02-08", "09:28"));
    expect(proximaCorrida(interno, cdmx("2027-02-23", "00:00"))).toBe(cdmx("2027-03-08", "09:28"));
    // Un lunes cualquiera sí corre, y sin la excepción el día 1 también.
    expect(ultimaCorrida(interno, cdmx("2026-12-07", "12:00"))).toBe(cdmx("2026-12-07", "09:28"));
    expect(ultimaCorrida({ ...interno, excepto: [] }, cdmx("2027-02-01", "12:00"))).toBe(cdmx("2027-02-01", "09:28"));
    // «último»: el lunes 31-may-2027 no corre.
    expect(ultimaCorrida({ ...interno, excepto: [-1] }, cdmx("2027-05-31", "12:00"))).toBe(cdmx("2027-05-24", "09:28"));
  });

  it("sin corrida en 62 días devuelve null", () => {
    const feb30: Horario = { tipo: "kof", vigilar: true, cada: "mes", dias: [30], horas: ["08:49"] };
    expect(ultimaCorrida(feb30, cdmx("2027-03-29", "12:00"))).toBe(cdmx("2027-01-30", "08:49"));
    const nunca: Horario = { ...feb30, dias: [] };
    expect(ultimaCorrida(nunca, cdmx("2027-03-29", "12:00"))).toBeNull();
    expect(proximaCorrida(nunca, cdmx("2027-03-29", "12:00"))).toBeNull();
  });
});

describe("semáforo", () => {
  const esperada = cdmx("2026-12-09", "17:05");
  const desde = cdmx("2026-12-06", "17:05");

  it("verde: llegó hasta 30 min después de su hora (también si llegó un poco antes)", () => {
    expect(semaforo(esperada, esperada + 7 * MIN, esperada + 60 * MIN, desde)).toBe("verde");
    expect(semaforo(esperada, esperada + TOLERANCIA_MS, esperada + 60 * MIN, desde)).toBe("verde");
    expect(semaforo(esperada, esperada - 20 * MIN, esperada + 60 * MIN, desde)).toBe("verde");
  });
  it("amarillo: llegó tarde, o ya pasó su hora y todavía no llega", () => {
    expect(semaforo(esperada, esperada + 31 * MIN, esperada + 60 * MIN, desde)).toBe("amarillo");
    expect(semaforo(esperada, null, esperada, desde)).toBe("amarillo");
    expect(semaforo(esperada, null, esperada + 29 * MIN, desde)).toBe("amarillo");
  });
  it("rojo: a los 30 min sin llegar", () => {
    expect(semaforo(esperada, null, esperada + TOLERANCIA_MS, desde)).toBe("rojo");
    expect(semaforo(esperada, null, esperada + 5 * 3_600_000, desde)).toBe("rojo");
  });
  it("con otra tolerancia (2 h): verde hasta las 2 h, rojo a las 2 h sin llegar", () => {
    const dosHoras = toleranciaMs({ ...BUDGET, tolerancia: 120 });
    expect(dosHoras).toBe(120 * MIN);
    expect(toleranciaMs(BUDGET)).toBe(TOLERANCIA_MS);
    expect(semaforo(esperada, esperada + 90 * MIN, esperada + 200 * MIN, desde, dosHoras)).toBe("verde");
    expect(semaforo(esperada, esperada + 121 * MIN, esperada + 200 * MIN, desde, dosHoras)).toBe("amarillo");
    expect(semaforo(esperada, null, esperada + 119 * MIN, desde, dosHoras)).toBe("amarillo");
    expect(semaforo(esperada, null, esperada + 120 * MIN, desde, dosHoras)).toBe("rojo");
  });

  it("gris: sin corrida, o una corrida anterior al inicio de la vigilancia (llegara o no)", () => {
    expect(semaforo(null, null, esperada, desde)).toBe("gris");
    const vieja = cdmx("2026-12-02", "17:05");
    expect(semaforo(vieja, null, esperada, desde)).toBe("gris");
    expect(semaforo(vieja, vieja + 5 * MIN, esperada, desde)).toBe("gris");
    expect(semaforo(vieja, vieja + 26 * 3_600_000, esperada, desde)).toBe("gris");
    expect(semaforo(desde, desde + 5 * MIN, esperada, desde)).toBe("verde");
  });
});

describe("validarHorarios", () => {
  const IDS = ["budget", "hycite", "kof"];
  const campo = (valor: unknown) => {
    try {
      validarHorarios(valor, IDS);
    } catch (e) {
      if (e instanceof ErrorValidacion) return e.campo;
      throw e;
    }
    return null;
  };
  const budget = { tipo: "budget", vigilar: true, cada: "semana", dias: [3, 0], horas: ["17:05"] };

  it("acepta y ordena días y horas (penúltimo y último al final)", () => {
    const r = validarHorarios({ tipos: [budget, { tipo: "hycite", vigilar: false, cada: "mes", dias: [-1, 20, -2, 1], horas: ["19:25", "10:49"] }] }, IDS);
    expect(r).toEqual([
      { tipo: "budget", vigilar: true, cada: "semana", dias: [0, 3], horas: ["17:05"] },
      { tipo: "hycite", vigilar: false, cada: "mes", dias: [1, 20, -2, -1], horas: ["10:49", "19:25"] },
    ]);
    expect(validarHorarios({ tipos: [] }, IDS)).toEqual([]);
  });

  it("rechaza con el campo que falla", () => {
    expect(campo(null)).toBe("horarios");
    expect(campo({ tipos: "x" })).toBe("horarios");
    expect(campo({ tipos: [{ ...budget, tipo: "no-existe" }] })).toBe("horarios");
    expect(campo({ tipos: [budget, budget] })).toBe("horarios.budget.tipo");
    expect(campo({ tipos: [{ ...budget, vigilar: "sí" }] })).toBe("horarios.budget.vigilar");
    expect(campo({ tipos: [{ ...budget, cada: "año" }] })).toBe("horarios.budget.cada");
    expect(campo({ tipos: [{ ...budget, dias: [] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, dias: [9] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, dias: [1, 1] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, dias: [1.5] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, cada: "mes", dias: [0] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, cada: "mes", dias: [32] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, cada: "mes", dias: [-3] }] })).toBe("horarios.budget.dias");
    expect(campo({ tipos: [{ ...budget, horas: [] }] })).toBe("horarios.budget.horas");
    expect(campo({ tipos: [{ ...budget, horas: ["25:00"] }] })).toBe("horarios.budget.horas");
    expect(campo({ tipos: [{ ...budget, horas: ["9:28"] }] })).toBe("horarios.budget.horas");
    expect(campo({ tipos: [{ ...budget, horas: ["09:00", "09:00"] }] })).toBe("horarios.budget.horas");
    expect(campo({ tipos: [{ ...budget, horas: ["01:00", "02:00", "03:00", "04:00", "05:00"] }] })).toBe("horarios.budget.horas");
  });

  it("entre dos horas del mismo tipo cabe la tolerancia más una hora", () => {
    // Con 10:05 y 10:40, la falta de las 10:05 nunca se revisaría: a las 10:40 la última corrida ya es otra.
    expect(campo({ tipos: [{ ...budget, horas: ["10:40", "10:05"] }] })).toBe("horarios.budget.horas");
    // Con 10:00 y 11:00, lo que llegue a las 10:05 contaría para las 11:00 (su ventana abre una hora antes).
    expect(campo({ tipos: [{ ...budget, horas: ["10:00", "11:00"] }] })).toBe("horarios.budget.horas");
    expect(campo({ tipos: [{ ...budget, horas: ["10:00", "11:30", "19:25"] }] })).toBeNull();
    expect(campo({ tipos: [{ ...budget, tolerancia: 120, horas: ["09:00", "11:30"] }] })).toBe("horarios.budget.horas");
    expect(campo({ tipos: [{ ...budget, tolerancia: 120, horas: ["09:00", "12:00"] }] })).toBeNull();
  });

  it("tolerancia y excepto: opcionales; solo se guardan si dicen algo", () => {
    const uno = (extra: object) => validarHorarios({ tipos: [{ ...budget, ...extra }] }, IDS)[0];
    expect(uno({ tolerancia: 30, excepto: [] })).toEqual({ tipo: "budget", vigilar: true, cada: "semana", dias: [0, 3], horas: ["17:05"] });
    expect(uno({ tolerancia: 120, excepto: [-1, 15, 1] })).toMatchObject({ tolerancia: 120, excepto: [1, 15, -1] });
    for (const tolerancia of [29, 241, 45.5, "60", null]) expect(campo({ tipos: [{ ...budget, tolerancia }] })).toBe("horarios.budget.tolerancia");
    for (const excepto of [[0], [32], [1, 1], [1.5], "1"]) expect(campo({ tipos: [{ ...budget, excepto }] })).toBe("horarios.budget.excepto");
    expect(campo({ tipos: [{ ...budget, cada: "mes", dias: [1], excepto: [1] }] })).toBe("horarios.budget.excepto");
  });

  it("no toma `desde` del cuerpo", () => {
    expect(validarHorarios({ tipos: [{ ...budget, desde: "2020-01-01T00:00:00.000Z" }] }, IDS)[0]).not.toHaveProperty("desde");
  });
});

describe("desde de cada horario (conDesde, desdeDe)", () => {
  const AHORA = "2026-12-10T16:00:00.000Z";
  const GENERAL = "2026-12-06T23:05:00.000Z";
  const viejo = "2026-12-08T15:00:00.000Z";
  const de = (lista: Horario[], tipo: string) => lista.find((h) => h.tipo === tipo)!;

  it("lo que no cambió conserva su `desde` (o sigue sin él)", () => {
    const r = conDesde([BUDGET, { ...ICEBREAKERS }], [BUDGET, { ...ICEBREAKERS, desde: viejo }], AHORA);
    expect(de(r, "budget")).toEqual(BUDGET);
    expect(de(r, "icebreakers").desde).toBe(viejo);
  });

  it("un horario nuevo, con otros días u horas, u otro `cada`, cuenta desde ahora", () => {
    const guardados = [BUDGET, QUINCENA];
    expect(conDesde([ICEBREAKERS], guardados, AHORA)[0].desde).toBe(AHORA);
    expect(conDesde([{ ...BUDGET, horas: ["19:00"] }], guardados, AHORA)[0].desde).toBe(AHORA);
    expect(conDesde([{ ...BUDGET, dias: [0] }], guardados, AHORA)[0].desde).toBe(AHORA);
    expect(conDesde([{ ...QUINCENA, cada: "semana", dias: [1] }], guardados, AHORA)[0].desde).toBe(AHORA);
  });

  it("cambiar las excepciones cuenta desde ahora; cambiar la tolerancia no", () => {
    const guardado = { ...BUDGET, desde: viejo };
    expect(conDesde([{ ...BUDGET, excepto: [1] }], [guardado], AHORA)[0].desde).toBe(AHORA);
    expect(conDesde([{ ...BUDGET, tolerancia: 120 }], [guardado], AHORA)[0].desde).toBe(viejo);
  });

  it("encender Vigilar cuenta desde ahora; apagarlo no mueve nada", () => {
    const apagado = { ...BUDGET, vigilar: false, desde: viejo };
    expect(conDesde([BUDGET], [apagado], AHORA)[0].desde).toBe(AHORA);
    expect(conDesde([{ ...BUDGET, vigilar: false }], [{ ...BUDGET, desde: viejo }], AHORA)[0].desde).toBe(viejo);
  });

  it("se vigila desde lo más tarde entre el inicio general y el del horario", () => {
    expect(desdeDe(BUDGET, GENERAL)).toBe(Date.parse(GENERAL));
    expect(desdeDe({ ...BUDGET, desde: AHORA }, GENERAL)).toBe(Date.parse(AHORA));
    expect(desdeDe({ ...BUDGET, desde: "2026-12-01T00:00:00.000Z" }, GENERAL)).toBe(Date.parse(GENERAL));
  });
});
