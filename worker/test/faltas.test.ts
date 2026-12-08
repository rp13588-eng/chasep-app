import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alCron } from "../src/index";
import { ultimaCorrida } from "../src/horarios";
import type { Horario } from "../src/horarios";
import { resumenDeLas7, revisarFaltas } from "../src/notificar";
import { ingestar, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

/** Milisegundos de una fecha y hora de CDMX (UTC−6). */
const cdmx = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm}:00-06:00`);
const isoCdmx = (dia: string, hhmm: string) => new Date(cdmx(dia, hhmm)).toISOString();

const horariosDeFabrica = (await env.DB.prepare("SELECT valor FROM config WHERE clave = 'horarios'").first<{ valor: string }>())!.valor;
let llamadas: string[];

async function ponerSilencio(silencio: { activo: boolean; inicio: string; fin: string }) {
  const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  const config = await (await pedir("/config", { headers: auth })).json<Record<string, unknown>>();
  const r = await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ...config, silencio }) });
  expect(r.status).toBe(200);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM llegadas"),
    env.DB.prepare("DELETE FROM faltas"),
    env.DB.prepare("DELETE FROM suscripciones"),
    env.DB.prepare("DELETE FROM avisos_pendientes"),
    env.DB.prepare("DELETE FROM cards"),
    env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'horarios'").bind(horariosDeFabrica),
  ]);
  await ponerSilencio({ activo: true, inicio: "22:00", fin: "07:00" });
  llamadas = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada, init) => {
    llamadas.push(new Request(entrada as RequestInfo, init).url);
    return new Response(null, { status: 201 });
  });
  const s = await suscripcionDePrueba("https://web.push.apple.com/iphone");
  const r = await pedir("/subscribe", {
    method: "POST",
    headers: { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" },
    body: JSON.stringify(s),
  });
  expect(r.status).toBe(201);
});
afterEach(() => vi.restoreAllMocks());

const faltas = async () =>
  (await env.DB.prepare("SELECT tipo, esperada, avisada FROM faltas ORDER BY esperada, tipo").all<{ tipo: string; esperada: string; avisada: string | null }>()).results;

const llegada = (tipo: string, en: string) =>
  env.DB.prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES (?, ?, ?)").bind(`${tipo}-x`, tipo, en).run();

/** Deja llegada a tiempo la última corrida de cada tipo con horario, menos las de `faltan`. */
async function llegoTodoMenos(ahoraMs: number, ...faltan: string[]) {
  for (const h of JSON.parse(horariosDeFabrica).tipos as Horario[]) {
    const esperada = ultimaCorrida(h, ahoraMs);
    if (esperada !== null && !faltan.includes(h.tipo)) await llegada(h.tipo, new Date(esperada + 60_000).toISOString());
  }
}

// Miércoles 9-dic-2026: Budget X a las 17:05.
describe("revisarFaltas", () => {
  it("a los 29 min no hace nada; a los 30 anota la falta y avisa una sola vez", async () => {
    await llegoTodoMenos(cdmx("2026-12-09", "17:34"), "budget");
    expect(await revisarFaltas(env, cdmx("2026-12-09", "17:34"))).toEqual([]);
    expect(llamadas).toEqual([]);

    expect(await revisarFaltas(env, cdmx("2026-12-09", "17:40"))).toEqual(["budget"]);
    expect(llamadas).toEqual(["https://web.push.apple.com/iphone"]);
    expect(await faltas()).toEqual([{ tipo: "budget", esperada: isoCdmx("2026-12-09", "17:05"), avisada: isoCdmx("2026-12-09", "17:40") }]);

    expect(await revisarFaltas(env, cdmx("2026-12-09", "17:50"))).toEqual([]);
    expect(await revisarFaltas(env, cdmx("2026-12-09", "18:00"))).toEqual([]);
    expect(llamadas).toHaveLength(1);
    expect(await faltas()).toHaveLength(1);
  });

  it("si llegó (a tiempo o tarde) no hay falta", async () => {
    await llegoTodoMenos(cdmx("2026-12-09", "17:40"), "budget");
    await llegada("budget", isoCdmx("2026-12-09", "17:38"));
    expect(await revisarFaltas(env, cdmx("2026-12-09", "17:40"))).toEqual([]);
    expect(await faltas()).toEqual([]);
    expect(llamadas).toEqual([]);
  });

  it("no avisa lo anterior al inicio de la vigilancia, lo de hace más de 24 h, ni un tipo sin vigilar", async () => {
    // 6-dic 16:00: la última corrida de budget fue el 2-dic (antes de `desde`) y la de smartick, el 5-dic a las 21:39.
    expect(await revisarFaltas(env, cdmx("2026-12-06", "16:00"))).toEqual([]);
    // 11-dic 18:00: la de budget (9-dic) ya tiene más de 24 h; las del día sí se anotan.
    const anotadas = await revisarFaltas(env, cdmx("2026-12-11", "18:00"));
    expect(anotadas).not.toContain("budget");
    expect(anotadas).toContain("smartick");
    // Icebreakers va sin vigilar de fábrica: no se anota aunque no haya llegado.
    expect(anotadas).not.toContain("icebreakers");

    await env.DB.prepare("DELETE FROM faltas").run();
    const h = JSON.parse(horariosDeFabrica);
    h.tipos = h.tipos.map((t: { tipo: string }) => ({ ...t, vigilar: t.tipo === "budget" ? false : true }));
    await env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'horarios'").bind(JSON.stringify(h)).run();
    expect(await revisarFaltas(env, cdmx("2026-12-09", "17:40"))).not.toContain("budget");
  });

  it("un horario cambiado no avisa por la corrida anterior al cambio; la siguiente sí", async () => {
    // Miércoles 9-dic a las 18:00 se cambia Budget a 17:05 → mismo horario, pero con `desde` de ese momento.
    const h = JSON.parse(horariosDeFabrica) as { desde: string; tipos: Horario[] };
    h.tipos = h.tipos.map((x) => (x.tipo === "budget" ? { ...x, desde: isoCdmx("2026-12-09", "18:00") } : x));
    await env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'horarios'").bind(JSON.stringify(h)).run();

    await llegoTodoMenos(cdmx("2026-12-09", "18:10"), "budget");
    expect(await revisarFaltas(env, cdmx("2026-12-09", "18:10"))).toEqual([]);
    expect(llamadas).toEqual([]);

    // Domingo 13-dic: esa corrida ya es posterior al cambio.
    await llegoTodoMenos(cdmx("2026-12-13", "17:40"), "budget");
    expect(await revisarFaltas(env, cdmx("2026-12-13", "17:40"))).toEqual(["budget"]);
  });

  it("si el aviso falla, la falta queda pendiente para el resumen de las 7:00", async () => {
    await llegoTodoMenos(cdmx("2026-12-09", "17:40"), "budget");
    // Sin la tabla de suscripciones, mandar el aviso truena después de anotar la falta.
    await env.DB.prepare("ALTER TABLE suscripciones RENAME TO suscripciones_x").run();
    try {
      await expect(revisarFaltas(env, cdmx("2026-12-09", "17:40"))).rejects.toThrow();
    } finally {
      await env.DB.prepare("ALTER TABLE suscripciones_x RENAME TO suscripciones").run();
    }
    expect(await faltas()).toEqual([{ tipo: "budget", esperada: isoCdmx("2026-12-09", "17:05"), avisada: null }]);
    const enviado = await resumenDeLas7(env, cdmx("2026-12-10", "07:00"));
    expect(enviado).toMatchObject({ titulo: "📬 1 no llegó", cuerpo: "• ⚠️ No llegó Budget" });
  });

  it("dos reportes que faltan a la vez: un aviso por cada uno", async () => {
    // Lunes 7-dic a las 18:30: faltan CHASEP interno (9:28) y Compras (17:52). Icebreakers no se vigila.
    await llegoTodoMenos(cdmx("2026-12-07", "18:30"), "chasep_interno", "icebreakers", "compras");
    expect((await revisarFaltas(env, cdmx("2026-12-07", "18:30"))).sort()).toEqual(["chasep_interno", "compras"]);
    expect(llamadas).toHaveLength(2);
  });

  it("con 2 h de tolerancia (CHASEP interno), la falta se anota a las 2 h, no a los 30 min", async () => {
    // Lunes 7-dic: CHASEP interno a las 9:28.
    await llegoTodoMenos(cdmx("2026-12-07", "11:20"), "chasep_interno");
    expect(await revisarFaltas(env, cdmx("2026-12-07", "10:00"))).toEqual([]);
    expect(await revisarFaltas(env, cdmx("2026-12-07", "11:20"))).toEqual([]);
    expect(await revisarFaltas(env, cdmx("2026-12-07", "11:30"))).toEqual(["chasep_interno"]);
    expect(await faltas()).toEqual([{ tipo: "chasep_interno", esperada: isoCdmx("2026-12-07", "09:28"), avisada: isoCdmx("2026-12-07", "11:30") }]);
  });

  it("un lunes día 1 no se espera CHASEP interno: no hay falta", async () => {
    // Lunes 1-feb-2027 a las 12:00. HyCite (día 1, 10:49) sí se espera, pero con 2 h aún no vence.
    await llegoTodoMenos(cdmx("2027-02-01", "12:00"), "chasep_interno", "hycite");
    expect(await revisarFaltas(env, cdmx("2027-02-01", "12:00"))).toEqual([]);
    expect(await revisarFaltas(env, cdmx("2027-02-01", "12:50"))).toEqual(["hycite"]);
  });

  it("en silencio anota la falta sin avisar; el resumen de las 7:00 la incluye y la marca", async () => {
    // Smartick: 21:39 + 30 min = 22:09, ya en silencio.
    await llegoTodoMenos(cdmx("2026-12-09", "22:10"), "smartick");
    expect(await revisarFaltas(env, cdmx("2026-12-09", "22:10"))).toEqual(["smartick"]);
    expect(llamadas).toEqual([]);
    expect(await faltas()).toEqual([{ tipo: "smartick", esperada: isoCdmx("2026-12-09", "21:39"), avisada: null }]);
    expect(await revisarFaltas(env, cdmx("2026-12-09", "22:20"))).toEqual([]);

    const enviado = await resumenDeLas7(env, cdmx("2026-12-10", "07:00"));
    expect(enviado).toMatchObject({ titulo: "📬 1 no llegó", cuerpo: "• ⚠️ No llegó Smartick", tag: "resumen" });
    expect(llamadas).toHaveLength(1);
    expect((await faltas())[0].avisada).toBe(isoCdmx("2026-12-10", "07:00"));
    // Ya avisada: el resumen del día siguiente no la repite.
    expect(await resumenDeLas7(env, cdmx("2026-12-11", "07:00"))).toBeNull();
  });

  it("sin la tabla de faltas, el resumen de las 7:00 sale igual con lo de siempre", async () => {
    await ponerSilencio({ activo: true, inicio: "22:00", fin: "07:00" });
    const r = await ingestar({ id: "budget-nocturna", tipo: "budget", titulo: "Corte de noche" });
    expect(r.status).toBe(201);
    // OR REPLACE: si la prueba corre de noche (22:00–7:00), el propio ingest ya dejó el aviso pendiente.
    await env.DB.prepare("INSERT OR REPLACE INTO avisos_pendientes (card_id, motivo, creado) VALUES ('budget-nocturna', 'nueva', ?)")
      .bind(isoCdmx("2026-12-09", "23:00")).run();
    await env.DB.prepare("ALTER TABLE faltas RENAME TO faltas_x").run();
    try {
      const enviado = await resumenDeLas7(env, cdmx("2026-12-10", "07:00"));
      expect(enviado).toMatchObject({ titulo: "📬 1 nueva", cuerpo: "• Corte de noche" });
    } finally {
      await env.DB.prepare("ALTER TABLE faltas_x RENAME TO faltas").run();
    }
  });

  it("si la tarjeta llegó de madrugada, el resumen no dice que faltó", async () => {
    await llegoTodoMenos(cdmx("2026-12-09", "22:10"), "smartick");
    await revisarFaltas(env, cdmx("2026-12-09", "22:10"));
    await llegada("smartick", isoCdmx("2026-12-09", "23:50"));
    expect(await resumenDeLas7(env, cdmx("2026-12-10", "07:00"))).toBeNull();
    expect(llamadas).toEqual([]);
    expect((await faltas())[0].avisada).not.toBeNull();
  });

  it("el resumen junta lo de siempre con las faltas", async () => {
    await ponerSilencio({ activo: true, inicio: "00:00", fin: "23:59" });
    expect((await ingestar({ tipo: "budget", id: "budget-noche", titulo: "Corte budget X" })).status).toBe(201);
    await ponerSilencio({ activo: true, inicio: "22:00", fin: "07:00" });
    await env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada, avisada) VALUES ('smartick', ?, ?, NULL)")
      .bind(isoCdmx("2026-12-09", "21:39"), isoCdmx("2026-12-09", "22:10")).run();
    const enviado = await resumenDeLas7(env, cdmx("2026-12-10", "07:00"));
    expect(enviado?.titulo).toBe("📬 1 nueva · 1 no llegó");
    expect(enviado?.cuerpo).toBe("• Corte budget X\n• ⚠️ No llegó Smartick");
  });
});

describe("cron (cada 10 min)", () => {
  it("revisa las faltas en cada disparo y solo corre el resumen en el minuto 0", async () => {
    await env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada, avisada) VALUES ('smartick', ?, ?, NULL)")
      .bind(isoCdmx("2026-12-09", "21:39"), isoCdmx("2026-12-09", "22:10")).run();
    await alCron(env, cdmx("2026-12-10", "07:10"));
    expect((await faltas()).find((f) => f.tipo === "smartick")?.avisada).toBeNull();
    await alCron(env, cdmx("2026-12-10", "07:00"));
    expect((await faltas()).find((f) => f.tipo === "smartick")?.avisada).toBe(isoCdmx("2026-12-10", "07:00"));
  });
});
