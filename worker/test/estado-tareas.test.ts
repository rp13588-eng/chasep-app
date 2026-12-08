import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { leerEstado } from "../src/estado-tareas";
import type { FilaEstado } from "../src/estado-tareas";
import { ingestar, pedir, sesionDePrueba } from "./ayudas";

/** Milisegundos de una fecha y hora de CDMX (UTC−6). */
const cdmx = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm}:00-06:00`);
const isoCdmx = (dia: string, hhmm: string) => new Date(cdmx(dia, hhmm)).toISOString();

const horariosDeFabrica = (await env.DB.prepare("SELECT valor FROM config WHERE clave = 'horarios'").first<{ valor: string }>())!.valor;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM llegadas"),
    env.DB.prepare("DELETE FROM faltas"),
    env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'horarios'").bind(horariosDeFabrica),
  ]);
});

const llegadasDe = async (id: string) =>
  (await env.DB.prepare("SELECT tipo, en FROM llegadas WHERE card_id = ? ORDER BY en").bind(id).all<{ tipo: string; en: string }>()).results;

/** Crea la tarjeta y deja como su única llegada la de la hora indicada. */
async function llego(tipo: string, id: string, ...horas: string[]) {
  await ingestar({ tipo, id, titulo: `Tarjeta ${id}` });
  await env.DB.prepare("DELETE FROM llegadas WHERE card_id = ?").bind(id).run();
  for (const en of horas) await env.DB.prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES (?, ?, ?)").bind(id, tipo, en).run();
}

const fila = (filas: FilaEstado[], tipo: string) => filas.find((f) => f.tipo === tipo)!;

/** De fábrica Icebreakers va sin vigilar (solo deja tarjeta si hay corte nuevo); aquí se enciende para probar dos corridas al día. */
async function vigilarIcebreakers() {
  const h = JSON.parse(horariosDeFabrica);
  h.tipos = h.tipos.map((t: { tipo: string }) => (t.tipo === "icebreakers" ? { ...t, vigilar: true } : t));
  await env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'horarios'").bind(JSON.stringify(h)).run();
}

describe("llegadas al ingestar", () => {
  it("un envío nuevo y su repetición dejan dos llegadas con el tipo de la tarjeta", async () => {
    const id = `budget-${crypto.randomUUID()}`;
    expect((await ingestar({ tipo: "budget", id })).status).toBe(201);
    expect((await ingestar({ tipo: "budget", id })).status).toBe(200);
    const filas = await llegadasDe(id);
    expect(filas.map((f) => f.tipo)).toEqual(["budget", "budget"]);
    expect(Math.abs(Date.parse(filas[0].en) - Date.now())).toBeLessThan(60_000);
  });

  it("un tipo que no existe llega como `otros`, y una importación no deja llegada", async () => {
    const id = `raro-${crypto.randomUUID()}`;
    await ingestar({ tipo: "no-existe", id });
    expect((await llegadasDe(id)).map((f) => f.tipo)).toEqual(["otros"]);
    const importada = `imp-${crypto.randomUUID()}`;
    expect((await ingestar({ tipo: "budget", id: importada, importado: true, estado_inicial: "reenviada" })).status).toBe(201);
    expect(await llegadasDe(importada)).toEqual([]);
  });
});

describe("GET /estado", () => {
  it("exige sesión", async () => {
    expect((await pedir("/estado")).status).toBe(401);
    expect((await pedir("/horarios", { method: "PUT", body: "{}" })).status).toBe(401);
  });

  it("trae los 18 tipos en el orden de la config, con horario solo los que lo tienen", async () => {
    const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    const r = await pedir("/estado", { headers: auth });
    expect(r.status).toBe(200);
    const { ahora, filas } = await r.json<{ ahora: string; filas: FilaEstado[] }>();
    const config = await (await pedir("/config", { headers: auth })).json<{ tipos: { id: string; nombre: string }[] }>();
    expect(filas.map((f) => f.tipo)).toEqual(config.tipos.map((t) => t.id));
    expect(filas).toHaveLength(19);
    expect(Math.abs(Date.parse(ahora) - Date.now())).toBeLessThan(60_000);
    expect(fila(filas, "budget")).toMatchObject({ nombre: "Budget", horario: { tipo: "budget", vigilar: true, cada: "semana", dias: [0, 3], horas: ["17:05"] } });
    expect(filas.filter((f) => f.horario).map((f) => f.tipo).sort()).toEqual(
      ["bootcamp_corte", "budget", "chasep_interno", "compras", "hycite", "icebreakers", "kof", "quincena", "smartick", "tmr_recordatorio"],
    );
    expect(fila(filas, "radiografia")).toMatchObject({ horario: null, esperada: null, proxima: null, llegada: null, semaforo: "gris" });
  });
});

describe("semáforo por tipo (leerEstado)", () => {
  it("verde si llegó a tiempo, con su última tarjeta y la próxima corrida", async () => {
    await llego("budget", "budget-X-2026-12-09", isoCdmx("2026-12-09", "17:12"));
    const f = fila(await leerEstado(env.DB, cdmx("2026-12-09", "17:40")), "budget");
    expect(f).toMatchObject({
      semaforo: "verde",
      esperada: isoCdmx("2026-12-09", "17:05"),
      llegada: isoCdmx("2026-12-09", "17:12"),
      proxima: isoCdmx("2026-12-13", "17:05"),
      ultima: { id: "budget-X-2026-12-09", titulo: "Tarjeta budget-X-2026-12-09", en: isoCdmx("2026-12-09", "17:12") },
    });
  });

  it("amarillo mientras se espera o si llegó tarde; rojo a los 30 min sin llegar", async () => {
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-09", "17:20")), "budget").semaforo).toBe("amarillo");
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-09", "17:35")), "budget")).toMatchObject({ semaforo: "rojo", llegada: null });
    await llego("budget", "budget-X-tarde", isoCdmx("2026-12-09", "18:20"));
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-09", "19:00")), "budget")).toMatchObject({ semaforo: "amarillo", llegada: isoCdmx("2026-12-09", "18:20") });
  });

  it("reintento de la semana: lo que llega un miércoles cuenta, tarde, para el lunes; de martes a sábado no se espera nada", async () => {
    for (const [tipo, hora] of [["compras", "17:52"], ["chasep_interno", "09:28"]] as const) {
      const antes = fila(await leerEstado(env.DB, cdmx("2026-12-16", "08:00")), tipo);
      expect(antes).toMatchObject({ semaforo: "rojo", llegada: null, esperada: isoCdmx("2026-12-14", hora), proxima: isoCdmx("2026-12-21", hora) });
      await llego(tipo, `${tipo}-2026-12-16`, isoCdmx("2026-12-16", "18:05"));
      const despues = fila(await leerEstado(env.DB, cdmx("2026-12-17", "08:00")), tipo);
      expect(despues).toMatchObject({ semaforo: "amarillo", llegada: isoCdmx("2026-12-16", "18:05"), esperada: isoCdmx("2026-12-14", hora) });
    }
  });

  it("la primera llegada decide: una corrección días después no la vuelve tardía", async () => {
    await llego("budget", "budget-D-corregido", isoCdmx("2026-12-13", "17:10"), isoCdmx("2026-12-15", "09:00"));
    const f = fila(await leerEstado(env.DB, cdmx("2026-12-15", "12:00")), "budget");
    expect(f).toMatchObject({ semaforo: "verde", llegada: isoCdmx("2026-12-13", "17:10") });
    expect(f.ultima?.en).toBe(isoCdmx("2026-12-15", "09:00"));
  });

  it("Icebreakers usa el mismo id dos veces al día: la corrida de las 19:25 cuenta su propia llegada", async () => {
    await vigilarIcebreakers();
    await llego("icebreakers", "icebreakers-2026-12-07", isoCdmx("2026-12-07", "11:27"));
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "15:00")), "icebreakers").semaforo).toBe("verde");
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "20:00")), "icebreakers")).toMatchObject({ semaforo: "rojo", llegada: null });
    await env.DB.prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES ('icebreakers-2026-12-07', 'icebreakers', ?)").bind(isoCdmx("2026-12-07", "19:31")).run();
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "20:00")), "icebreakers")).toMatchObject({ semaforo: "verde", llegada: isoCdmx("2026-12-07", "19:31") });
  });

  it("una corrida adelantada hasta 60 min cuenta para la que sigue, no para la anterior", async () => {
    await vigilarIcebreakers();
    await llego("icebreakers", "icebreakers-adelantado", isoCdmx("2026-12-07", "18:40"));
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "18:45")), "icebreakers")).toMatchObject({ esperada: isoCdmx("2026-12-07", "11:25"), llegada: null, semaforo: "rojo" });
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "19:30")), "icebreakers")).toMatchObject({ llegada: isoCdmx("2026-12-07", "18:40"), semaforo: "verde" });
  });

  it("de fábrica: Icebreakers sin vigilar; CHASEP interno y HyCite con 2 h de tolerancia; CHASEP interno no corre en día 1", async () => {
    const tipos = JSON.parse(horariosDeFabrica).tipos as { tipo: string; vigilar: boolean; tolerancia?: number; excepto?: number[] }[];
    const de = (tipo: string) => tipos.find((t) => t.tipo === tipo)!;
    expect(tipos.filter((t) => !t.vigilar).map((t) => t.tipo)).toEqual(["icebreakers"]);
    expect(tipos.filter((t) => t.tolerancia !== undefined).map((t) => [t.tipo, t.tolerancia])).toEqual([["chasep_interno", 120], ["hycite", 120]]);
    expect(de("chasep_interno").excepto).toEqual([1]);

    // Lunes 7-dic: CHASEP interno a las 9:28. A los 90 min sigue en espera; si llega a las 11:20, a tiempo; a las 2 h sin llegar, rojo.
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "10:58")), "chasep_interno").semaforo).toBe("amarillo");
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "11:28")), "chasep_interno").semaforo).toBe("rojo");
    await llego("chasep_interno", "chasep_interno-2026-12-07", isoCdmx("2026-12-07", "11:20"));
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-07", "11:28")), "chasep_interno").semaforo).toBe("verde");

    // Lunes 1-feb-2027: no se espera corrida; la última sigue siendo la del 25-ene y la próxima, la del 8-feb.
    expect(fila(await leerEstado(env.DB, cdmx("2027-02-01", "12:00")), "chasep_interno")).toMatchObject({
      esperada: isoCdmx("2027-01-25", "09:28"), proxima: isoCdmx("2027-02-08", "09:28"),
    });
  });

  it("gris: lo anterior al inicio de la vigilancia, y un tipo sin vigilar", async () => {
    // El 6-dic a las 17:00 la última corrida de budget fue el 2-dic, antes de `desde`.
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-06", "17:00")), "budget")).toMatchObject({ esperada: isoCdmx("2026-12-02", "17:05"), semaforo: "gris" });
    const h = JSON.parse(horariosDeFabrica);
    h.tipos = h.tipos.map((t: { tipo: string }) => (t.tipo === "budget" ? { ...t, vigilar: false } : t));
    await env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'horarios'").bind(JSON.stringify(h)).run();
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-09", "19:00")), "budget")).toMatchObject({ semaforo: "gris", esperada: isoCdmx("2026-12-09", "17:05") });
  });

  it("la última tarjeta ignora las borradas", async () => {
    await llego("compras", "compras-vieja", isoCdmx("2026-12-07", "17:55"));
    await llego("compras", "compras-borrada", isoCdmx("2026-12-08", "10:00"));
    await env.DB.prepare("DELETE FROM cards WHERE id = 'compras-borrada'").run();
    expect(fila(await leerEstado(env.DB, cdmx("2026-12-08", "12:00")), "compras").ultima?.id).toBe("compras-vieja");
  });
});

describe("PUT /horarios", () => {
  const poner = async (cuerpo: unknown) => {
    const token = await sesionDePrueba();
    return pedir("/horarios", { method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  };
  const guardados = async () => JSON.parse((await env.DB.prepare("SELECT valor FROM config WHERE clave = 'horarios'").first<{ valor: string }>())!.valor);

  it("guarda la lista, conserva `desde` y GET /estado lo refleja", async () => {
    const r = await poner({ tipos: [{ tipo: "radiografia", vigilar: true, cada: "semana", dias: [6, 0], horas: ["10:40"] }] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ tipos: [{ tipo: "radiografia", vigilar: true, cada: "semana", dias: [0, 6], horas: ["10:40"] }] });
    expect((await guardados()).desde).toBe(JSON.parse(horariosDeFabrica).desde);
    // Sábado 5-ene-2030: lejos de hoy, porque el horario recién guardado cuenta desde ahora.
    const filas = await leerEstado(env.DB, cdmx("2030-01-05", "12:00"));
    expect(fila(filas, "radiografia")).toMatchObject({ esperada: isoCdmx("2030-01-05", "10:40"), semaforo: "rojo" });
    expect(fila(filas, "budget")).toMatchObject({ horario: null, semaforo: "gris" });
  });

  it("un horario que cambia cuenta desde ahora; los que se guardan igual no se mueven", async () => {
    const deFabrica = JSON.parse(horariosDeFabrica).tipos as { tipo: string; horas: string[] }[];
    const antes = Date.now();
    const r = await poner({ tipos: deFabrica.map((h) => (h.tipo === "budget" ? { ...h, horas: ["19:00"] } : h)) });
    expect(r.status).toBe(200);
    const tipos = (await guardados()).tipos as { tipo: string; desde?: string }[];
    const budget = tipos.find((h) => h.tipo === "budget")!;
    expect(Date.parse(budget.desde!)).toBeGreaterThanOrEqual(antes);
    expect(tipos.filter((h) => h.tipo !== "budget").every((h) => h.desde === undefined)).toBe(true);

    // Guardar otra vez lo mismo no vuelve a mover el de budget.
    await poner({ tipos: deFabrica.map((h) => (h.tipo === "budget" ? { ...h, horas: ["19:00"] } : h)) });
    expect(((await guardados()).tipos as { tipo: string; desde?: string }[]).find((h) => h.tipo === "budget")!.desde).toBe(budget.desde);

    // La última corrida con el horario nuevo es anterior al cambio: gris, no "No llegó".
    expect(fila(await leerEstado(env.DB, Date.now()), "budget").semaforo).toBe("gris");
  });

  it("con datos malos responde 400 con el campo y no cambia lo guardado", async () => {
    for (const [cuerpo, campo] of [
      [{ tipos: [{ tipo: "no-existe", vigilar: true, cada: "semana", dias: [1], horas: ["09:00"] }] }, "horarios"],
      [{ tipos: [{ tipo: "budget", vigilar: true, cada: "semana", dias: [9], horas: ["09:00"] }] }, "horarios.budget.dias"],
      [{ tipos: [{ tipo: "budget", vigilar: true, cada: "semana", dias: [1], horas: ["25:00"] }] }, "horarios.budget.horas"],
      [{ tipos: [{ tipo: "budget", vigilar: true, cada: "semana", dias: [1], horas: [] }] }, "horarios.budget.horas"],
      [{}, "horarios"],
    ] as const) {
      const r = await poner(cuerpo);
      expect(r.status).toBe(400);
      expect((await r.json<{ campo: string }>()).campo).toBe(campo);
    }
    const token = await sesionDePrueba();
    const r = await pedir("/horarios", { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: "no es json" });
    expect(r.status).toBe(400);
    expect(await guardados()).toEqual(JSON.parse(horariosDeFabrica));
  });

  it("GET /config y PUT /config siguen igual: los horarios no viajan ahí ni se pierden al guardar", async () => {
    const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    const config = await (await pedir("/config", { headers: auth })).json<Record<string, unknown>>();
    expect(Object.keys(config).sort()).toEqual(["actualizado", "silencio", "tipos"]);
    const r = await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(config) });
    expect(r.status).toBe(200);
    expect(await guardados()).toEqual(JSON.parse(horariosDeFabrica));
  });
});
