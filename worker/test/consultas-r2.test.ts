import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CacheR2, leerJson } from "../src/consultas/r2";
import { consultarHycite, HERR_HYCITE } from "../src/consultas/hycite";
import { consultarIcebreakers, HERR_ICEBREAKERS } from "../src/consultas/icebreakers";
import { consultarRadiografia, HERR_RADIOGRAFIA } from "../src/consultas/radiografia";
import { conPresupuesto } from "../src/consultas/tabla";

// Todo inventado: ALFA y BETA son subterritorios; los directores son DIRECTOR UNO, DOS…
const doce = (vals: number[]) => Array.from({ length: 12 }, (_, i) => vals[i] ?? 0);
const T = (id: string, n: string, a: number[], b: number[]) => ({ id, n, a: doce(a), b: doce(b), y: [a.reduce((x, y) => x + y, 0), b.reduce((x, y) => x + y, 0)] });
const anioCrec = (year: number, cur: number, cutDay: number, extra: object = {}) => ({
  year, cur, cutDay, cutDate: `${year}-${String(cur + 1).padStart(2, "0")}-15`, annualOnly: false, nat: { m25: [], m26: [], y: [0, 0] },
  T: [
    T("OTROS", "Otros (sin director asignado)", [500, 500, 500], [900, 900, 900]),
    T("10358", "CORPORATIVO", [10, 10, 10], [10, 10, 10]),
    T("13588", "CHASEP DIRECTOR", [100, 100, 100], [110, 130, 150]),
    T("29365", "MEJAB DIRECTOR", [50, 50, 50], [40, 60, 70]),
    T("2", "DIRECTOR DOS", [20, 20, 20], [300, 10, 10]),
    T("3", "DIRECTOR TRES", [200, 200, 200], [250, 250, 250]),
    T("4", "DIRECTOR CUATRO", [5, 5, 5], [900, 900, 900]),
  ],
  ...extra,
});
const CREC = {
  current: 2026,
  years: {
    "2020": { ...anioCrec(2020, 11, 1), annualOnly: true, T: [T("13588", "CHASEP DIRECTOR", [0], [0]), { ...T("2", "DIRECTOR DOS", [], []), y: [1000, 1300] }] },
    "2023": anioCrec(2023, 2, 1),
    "2026": anioCrec(2026, 2, 15),
  },
};
const ANIOS_2020_2026 = { ...CREC, years: { ...CREC.years, "2021": anioCrec(2021, 2, 1), "2022": anioCrec(2022, 2, 1), "2024": anioCrec(2024, 2, 1), "2025": anioCrec(2025, 2, 1) } };

const MESES = Array.from({ length: 24 }, (_, i) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`);
const m24 = (vals: Record<string, number>) => MESES.map((k) => vals[k] ?? 0);
const ICE_DASH = {
  corte: "2026-12-06", mes_actual: "2026-12", mes_cerrado: false, meses: MESES, prev_same: { a1: 5, b1: 1 },
  dist: [
    { id: "a1", sub: "ALFA", m: m24({ "2026-12": 3, "2026-11": 10, "2025-11": 8, "2025-12": 40 }) },
    { id: "a2", sub: "alfa ", m: m24({ "2026-11": 2, "2025-11": 1 }) },
    { id: "b1", sub: "BETA", m: m24({ "2026-12": 1, "2026-11": 4, "2025-11": 0, "2025-12": 9 }) },
  ],
};
// Copia de respaldo en R2 (el state.json de ice.py): sin subterritorio, solo la red por distribuidor.
const ICE_R2 = {
  cum: { "2025": { "1": { x: 2 }, "2": { x: 5 } }, "2026": { "1": { x: 3, y: 1 }, "2": { x: 7, y: 1 } } },
  partial: { asof: "2026-03-10", closed: false, mtd: { x: 2, y: 4 }, prev_same: { x: 1 }, totals: {}, ym: "2026-03" },
  prem: { x: "CHASEP", y: "MEJAB" }, overrides: {}, ivan: {}, reports: [],
};
const RADIO = {
  corte: "202609", fecha_reporte: "2026-10-29", distribuidores: 105, territorio_ytd: [3000000, 3300000], ordenes_ytd: [2700, 3100], recl_ytd: [200, 400],
  ultimo_mes: "2026-09", ultimo_mes_territorio: 317780.5, alertas: 46, alertas_por_tipo: { "Sin órdenes": 12, Recompra: 3 }, top: [["HL ALFA", 1.6]],
};

const poner = (nombre: string, v: unknown) => env.ARCHIVOS.put(`historico/${nombre}.json`, JSON.stringify(v));
const presupuesto = () => conPresupuesto(env);
const cacheNueva = (): CacheR2 => new Map();
const celdas = (t: { filas: { grupo: string; celdas: string[] }[] }) => t.filas.map((f) => [f.grupo, ...f.celdas]);

beforeEach(async () => {
  for (const n of ["crecimiento", "icebreakers", "radiografia"]) await env.ARCHIVOS.delete(`historico/${n}.json`);
});
afterEach(() => vi.restoreAllMocks());

describe("hycite_mexico", () => {
  it("el schema es estricto y pide anio, mes, vista, limite y directores", () => {
    expect(HERR_HYCITE.name).toBe("hycite_mexico");
    expect(HERR_HYCITE.strict).toBe(true);
    expect(HERR_HYCITE.input_schema.required).toEqual(["anio", "mes", "vista", "limite", "directores"]);
  });

  it("2023 acumulado: ranking por compras, CHASEP con su lugar aunque el límite lo deje fuera, Otros sin lugar", async () => {
    await poner("crecimiento", CREC);
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2023, mes: 0, vista: "ranking", limite: 3, directores: [] });
    expect(t.columnas).toEqual(["Director", "Lugar", "Compras", "Año anterior", "Dif.", "%"]);
    const f = celdas(t);
    // Acumulado ene–mar (cur = 2): DIRECTOR CUATRO 2,700; TRES 750; CHASEP 390; DOS 320; MEJAB 170; CORPORATIVO 30.
    expect(f.map((x) => [x[0], x[1]])).toEqual([["DIRECTOR CUATRO", "1"], ["DIRECTOR TRES", "2"], ["CHASEP DIRECTOR", "3"], ["MEJAB DIRECTOR", "5"], ["Otros (sin director asignado)", "—"]]);
    expect(f[2]).toEqual(["CHASEP DIRECTOR", "3", "$390", "$300", "$90", "+30.0%"]);
    expect(t.fuente).toBe("HyCite · Mexico Purchase Growth");
    expect(t.corte).toBe("2023-03-15");
    expect(t.faltan).toEqual([]);
  });

  it("un mes: compara contra ese mes del año anterior; el mes en curso parcial lleva nota", async () => {
    await poner("crecimiento", CREC);
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2026, mes: 3, vista: "ranking", limite: 0, directores: [] });
    expect(celdas(t)[0]).toEqual(["DIRECTOR CUATRO", "1", "$900", "$5", "$895", "+17900.0%"]);
    expect(t.nota).toContain("parcial");
    expect(t.nota).toContain("15 de marzo");
  });

  it("vista total: México completo (con Otros), CHASEP y MEJAB", async () => {
    await poner("crecimiento", CREC);
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2023, mes: 1, vista: "total", limite: 0, directores: [] });
    expect(celdas(t).map((x) => x[0])).toEqual(["Total México", "CHASEP DIRECTOR", "MEJAB DIRECTOR"]);
    // Enero 2023: 900+10+110+40+300+250+900 = 2,510 contra 500+10+100+50+20+200+5 = 885.
    expect(celdas(t)[0]).toEqual(["Total México", "—", "$2,510", "$885", "$1,625", "+183.6%"]);
  });

  it("un año que no está dice qué años hay", async () => {
    await poner("crecimiento", ANIOS_2020_2026);
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2019, mes: 0, vista: "ranking", limite: 0, directores: [] });
    expect(t.filas).toEqual([]);
    expect(t.faltan[0]).toContain("2019");
    expect(t.faltan[0]).toContain("2020 a 2026");
  });

  it("un mes que no está cargado dice hasta qué mes hay", async () => {
    await poner("crecimiento", CREC);
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2023, mes: 9, vista: "ranking", limite: 0, directores: [] });
    expect(t.filas).toEqual([]);
    expect(t.faltan[0]).toContain("enero a marzo");
  });

  it("un año solo anual no da meses pero sí el acumulado del año", async () => {
    await poner("crecimiento", CREC);
    const mes = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2020, mes: 5, vista: "ranking", limite: 0, directores: [] });
    expect(mes.filas).toEqual([]);
    expect(mes.faltan[0]).toContain("solo anual");
    const anual = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2020, mes: 0, vista: "ranking", limite: 0, directores: [] });
    expect(celdas(anual)[0]).toEqual(["DIRECTOR DOS", "1", "$1,300", "$1,000", "$300", "+30.0%"]);
  });

  it("sin el archivo en R2 lo dice en faltan", async () => {
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: 2026, mes: 0, vista: "ranking", limite: 0, directores: [] });
    expect(t.filas).toEqual([]);
    expect(t.faltan).toHaveLength(1);
  });

  it("limite se recorta a 30 y entradas raras no truenan", async () => {
    await poner("crecimiento", CREC);
    const t = await consultarHycite(presupuesto(), cacheNueva(), { anio: "2023" as any, mes: 0, vista: "rara" as any, limite: 999, directores: [] });
    expect(t.filas.length).toBeGreaterThan(0);
  });
});

describe("hycite_mexico · directores por nombre", () => {
  // Nombres inventados con acentos y nombres compuestos; el ranking de 2023 acumulado: CUATRO 1, TRES 2, CHASEP 3, DOS 4, MEJAB 5, CORPORATIVO 6.
  const conNombres = {
    ...CREC,
    years: {
      ...CREC.years,
      "2023": {
        ...anioCrec(2023, 2, 1),
        T: [
          ...anioCrec(2023, 2, 1).T.filter((t) => !["2", "3", "4"].includes(t.id)),
          T("2", "JOSE ÁLVARO RUIZ PEÑA", [20, 20, 20], [300, 10, 10]),
          T("3", "ÁLVARO TORRES DÍAZ", [200, 200, 200], [250, 250, 250]),
          T("4", "LUIS ÁLVARO GÓMEZ", [5, 5, 5], [900, 900, 900]),
        ],
      },
    },
  };
  const pedir = (directores: string[], vista: "ranking" | "total" = "ranking") =>
    consultarHycite(presupuesto(), cacheNueva(), { anio: 2023, mes: 0, vista, limite: 0, directores });

  it("encuentra por parte del nombre y sin acentos, con su lugar real en México y en el orden pedido", async () => {
    await poner("crecimiento", conNombres);
    const t = await pedir(["Alvaro Torres", "ruiz pena"]);
    expect(celdas(t).map((x) => [x[0], x[1]])).toEqual([["ÁLVARO TORRES DÍAZ", "2"], ["JOSE ÁLVARO RUIZ PEÑA", "4"], ["Total (2 directores)", "—"]]);
    expect(celdas(t)[0]).toEqual(["ÁLVARO TORRES DÍAZ", "2", "$750", "$600", "$150", "+25.0%"]);
    expect(t.faltan).toEqual([]);
    expect(t.resumen).toContain("ÁLVARO TORRES DÍAZ");
  });

  it("un director fuera de los primeros 30 lugares también sale", async () => {
    const muchos = Array.from({ length: 35 }, (_, i) => T(String(100 + i), `DIRECTOR RELLENO ${i}`, [1000], [1000 + i]));
    await poner("crecimiento", { ...CREC, years: { "2023": { ...anioCrec(2023, 2, 1), T: [...anioCrec(2023, 2, 1).T, ...muchos] } } });
    const t = await pedir(["director dos"]);
    expect(celdas(t).map((x) => [x[0], x[1]])).toEqual([["DIRECTOR DOS", "39"]]);
  });

  it("con vista total agrega el total de México arriba; también busca por id", async () => {
    await poner("crecimiento", conNombres);
    const t = await pedir(["29365"], "total");
    expect(celdas(t).map((x) => x[0])).toEqual(["Total México", "MEJAB DIRECTOR"]);
  });

  it("lo que no encuentra va a Falta con parecidos y no tumba a los demás", async () => {
    await poner("crecimiento", conNombres);
    const t = await pedir(["Torres", "Alvaro Ruis"]);
    expect(celdas(t).map((x) => x[0])).toEqual(["ÁLVARO TORRES DÍAZ"]);
    expect(t.faltan).toHaveLength(1);
    expect(t.faltan[0]).toContain('No encontré a "Alvaro Ruis"');
    expect(t.faltan[0]).toContain("JOSE ÁLVARO RUIZ PEÑA");
  });

  it("un nombre que coincide con muchos pide más detalle; sin ninguno encontrado la tabla queda vacía con Falta", async () => {
    const otro = { ...conNombres, years: { "2023": { ...conNombres.years["2023"], T: [...conNombres.years["2023"].T, T("5", "ÁLVARO NIEVES", [1], [1])] } } };
    await poner("crecimiento", otro);
    const t = await pedir(["Álvaro"]);
    expect(t.filas).toEqual([]);
    expect(t.faltan[0]).toContain("coincide con 4 directores");
    expect(t.resumen).toContain("coincide con 4 directores");
  });

  it("los repetidos salen una vez, los vacíos se ignoran y busca a lo más 10", async () => {
    await poner("crecimiento", conNombres);
    const t = await pedir(["Torres", "ALVARO TORRES DIAZ", "  ", ...Array(10).fill("ruiz")]);
    expect(celdas(t).map((x) => x[0])).toEqual(["ÁLVARO TORRES DÍAZ", "JOSE ÁLVARO RUIZ PEÑA", "Total (2 directores)"]);
    expect(t.faltan.join(" ")).toContain("primeros 10");
  });
});

describe("icebreakers", () => {
  const dashboard = () => vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(JSON.stringify(ICE_DASH)));

  it("noviembre por subterritorio (mes cerrado: contra noviembre del año anterior); alfa y ALFA juntos", async () => {
    dashboard();
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 11, por: "subterritorio" });
    expect(t.columnas).toEqual(["Subterritorio", "Icebreakers", "Año anterior", "Dif.", "%"]);
    expect(celdas(t)).toEqual([["ALFA", "12", "9", "3", "+33.3%"], ["BETA", "4", "0", "4", "—"], ["Total", "16", "9", "7", "+77.8%"]]);
    expect(t.fuente).toBe("Dashboard Icebreakers");
    expect(t.corte).toBe("2026-12-06");
  });

  it("solo los subterritorios pedidos, con el Total de ellos (no el del territorio)", async () => {
    dashboard();
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 11, por: "subterritorio", subterritorios: ["alfa", "Beta"] });
    expect(celdas(t)).toEqual([["ALFA", "12", "9", "3", "+33.3%"], ["BETA", "4", "0", "4", "—"], ["Total (2 subterritorios)", "16", "9", "7", "+77.8%"]]);
    const uno = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 11, por: "subterritorio", subterritorios: ["ALFA", "ZETA"] });
    expect(celdas(uno)).toEqual([["ALFA", "12", "9", "3", "+33.3%"]]);
    expect(uno.faltan.join(" ")).toContain("No encontré ZETA");
  });

  it("el mes abierto se compara contra prev_same, con nota de parcial", async () => {
    dashboard();
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 12, por: "subterritorio" });
    expect(celdas(t)).toEqual([["ALFA", "3", "5", "-2", "-40.0%"], ["BETA", "1", "1", "0", "0.0%"], ["Total", "4", "6", "-2", "-33.3%"]]);
    expect(t.nota).toContain("parcial");
  });

  it("mes 0 es el acumulado de enero al último mes cargado; por total da una fila", async () => {
    dashboard();
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 0, por: "total" });
    expect(celdas(t)).toEqual([["Total", "20", "15", "5", "+33.3%"]]);
    expect(t.nota).toContain("enero a diciembre");
  });

  it("un periodo que no está dice desde cuándo hay datos", async () => {
    dashboard();
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2024, mes: 5, por: "total" });
    expect(t.filas).toEqual([]);
    expect(t.faltan[0]).toContain("2025-01");
    expect(t.faltan[0]).toContain("2026-12");
  });

  it("si el dashboard falla usa la copia de R2 (por red, sin subterritorio) y lo avisa", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("no", { status: 500 }));
    await poner("icebreakers", ICE_R2);
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 2, por: "subterritorio" });
    expect(celdas(t)).toEqual([["CHASEP", "4", "3", "1", "+33.3%"]]);
    expect(t.nota).toContain("copia de respaldo");
    expect(t.corte).toBe("2026-03-10");
    const abierto = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 3, por: "total" });
    expect(celdas(abierto)).toEqual([["Total", "6", "1", "5", "+500.0%"]]);
  });

  it("si el año anterior no está cargado no inventa ceros: faltan y — en Año anterior, Dif. y %", async () => {
    dashboard();
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2025, mes: 11, por: "subterritorio" });
    expect(celdas(t)).toEqual([["ALFA", "9", "—", "—", "—"]]);
    expect(t.faltan[0]).toContain("noviembre de 2024 para comparar");
    const anual = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2025, mes: 0, por: "total" });
    expect(celdas(anual)[0].slice(2)).toEqual(["—", "—", "—"]);
    expect(anual.faltan[0]).toContain("2024 para comparar");
  });

  it("lo mismo con la copia de R2 (empieza en 2025-01)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("no", { status: 500 }));
    await poner("icebreakers", ICE_R2);
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2025, mes: 2, por: "total" });
    expect(celdas(t)).toEqual([["Total", "3", "—", "—", "—"]]);
    expect(t.faltan[0]).toContain("febrero de 2024 para comparar");
  });

  it("sin dashboard ni R2 lo dice en faltan", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("red"));
    const t = await consultarIcebreakers(presupuesto(), cacheNueva(), { anio: 2026, mes: 2, por: "total" });
    expect(t.filas).toEqual([]);
    expect(t.faltan).toHaveLength(1);
    expect(HERR_ICEBREAKERS.name).toBe("icebreakers");
  });
});

describe("radiografia", () => {
  it("una tabla con el corte del archivo", async () => {
    await poner("radiografia", RADIO);
    const t = await consultarRadiografia(presupuesto(), cacheNueva());
    expect(t.corte).toBe("202609");
    expect(t.fuente).toBe("Radiografía");
    expect(t.columnas).toEqual(["Indicador", "Actual", "Año anterior", "Dif.", "%"]);
    const f = Object.fromEntries(celdas(t).map((x) => [x[0], x.slice(1)]));
    expect(f["Compras del territorio, año a la fecha"]).toEqual(["$3,300,000", "$3,000,000", "$300,000", "+10.0%"]);
    expect(f["Órdenes, año a la fecha"]).toEqual(["3,100", "2,700", "400", "+14.8%"]);
    expect(f["Reclutamiento, año a la fecha"]).toEqual(["400", "200", "200", "+100.0%"]);
    expect(f["Distribuidores activos"][0]).toBe("105");
    expect(f["Compras del territorio, 2026-09"][0]).toBe("$317,781");
    expect(f["Alertas"][0]).toBe("46");
    expect(t.nota).toContain("2026-10-29");
    expect(HERR_RADIOGRAFIA.name).toBe("radiografia");
  });

  it("sin archivo: faltan", async () => {
    const t = await consultarRadiografia(presupuesto(), cacheNueva());
    expect(t.filas).toEqual([]);
    expect(t.faltan).toHaveLength(1);
  });
});

describe("leerJson", () => {
  it("lee crecimiento.json de R2 una sola vez con el mismo cache", async () => {
    await poner("crecimiento", CREC);
    const espia = vi.spyOn(env.ARCHIVOS, "get");
    const cache = cacheNueva();
    const p = presupuesto();
    await consultarHycite(p, cache, { anio: 2023, mes: 0, vista: "ranking", limite: 0, directores: [] });
    await consultarHycite(p, cache, { anio: 2026, mes: 1, vista: "total", limite: 0, directores: [] });
    expect(espia.mock.calls.filter((c) => c[0] === "historico/crecimiento.json")).toHaveLength(1);
    expect(await leerJson(env, cache, "crecimiento")).toMatchObject({ current: 2026 });
  });
});
