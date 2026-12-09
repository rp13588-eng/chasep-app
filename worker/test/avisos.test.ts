import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cuerpoAviso, resumenDeLas7 } from "../src/notificar";
import { enSilencio } from "../src/silencio";
import { ingestar, pedir, sesionDePrueba, subirArchivo, suscripcionDePrueba } from "./ayudas";

const SILENCIO = { activo: true, inicio: "22:00", fin: "07:00" };
/** Milisegundos de una hora de CDMX (UTC−6) del 7-dic-2026. */
const cdmx = (hhmm: string) => Date.parse(`2026-12-07T${hhmm}:00-06:00`);

describe("enSilencio (22:00–07:00 en CDMX)", () => {
  it("vale a las 23:30 y a las 6:59, y no a las 7:00 ni a las 21:59", () => {
    expect(enSilencio(SILENCIO, cdmx("23:30"))).toBe(true);
    expect(enSilencio(SILENCIO, cdmx("06:59"))).toBe(true);
    expect(enSilencio(SILENCIO, cdmx("07:00"))).toBe(false);
    expect(enSilencio(SILENCIO, cdmx("21:59"))).toBe(false);
    expect(enSilencio(SILENCIO, cdmx("22:00"))).toBe(true);
  });
  it("apagado nunca es silencio, y un horario que no cruza la medianoche también funciona", () => {
    expect(enSilencio({ ...SILENCIO, activo: false }, cdmx("23:30"))).toBe(false);
    expect(enSilencio({ activo: true, inicio: "13:00", fin: "15:00" }, cdmx("14:00"))).toBe(true);
    expect(enSilencio({ activo: true, inicio: "13:00", fin: "15:00" }, cdmx("15:00"))).toBe(false);
  });
});

// ---------- Cuándo avisa ----------

let llamadas: { url: string; cuerpo: Uint8Array }[];
let respuesta: (url: string) => number;

async function suscribir(endpoint: string) {
  const token = await sesionDePrueba();
  const s = await suscripcionDePrueba(endpoint);
  const r = await pedir("/subscribe", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(s),
  });
  expect(r.status).toBe(201);
}

async function ponerSilencio(silencio: typeof SILENCIO) {
  const token = await sesionDePrueba();
  const auth = { Authorization: `Bearer ${token}` };
  const config = await (await pedir("/config", { headers: auth })).json<Record<string, unknown>>();
  const r = await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ...config, silencio }) });
  expect(r.status).toBe(200);
}

async function apagarTipo(id: string) {
  const token = await sesionDePrueba();
  const auth = { Authorization: `Bearer ${token}` };
  const config = await (await pedir("/config", { headers: auth })).json<{ tipos: { id: string; aviso: boolean }[] }>();
  config.tipos = config.tipos.map((t) => (t.id === id ? { ...t, aviso: false } : t));
  await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(config) });
}

const pendientes = async () =>
  (await env.DB.prepare("SELECT card_id, motivo FROM avisos_pendientes ORDER BY card_id").all<{ card_id: string; motivo: string }>()).results;

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM suscripciones"), env.DB.prepare("DELETE FROM avisos_pendientes")]);
  await ponerSilencio({ ...SILENCIO, activo: false });
  llamadas = [];
  respuesta = () => 201;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada, init) => {
    const q = new Request(entrada as RequestInfo, init);
    llamadas.push({ url: q.url, cuerpo: new Uint8Array(await q.arrayBuffer()) });
    return new Response(null, { status: respuesta(q.url) });
  });
  await suscribir("https://web.push.apple.com/iphone");
});
afterEach(() => vi.restoreAllMocks());

describe("avisos al ingestar", () => {
  it("una tarjeta nueva fuera del silencio avisa a cada equipo", async () => {
    await suscribir("https://fcm.googleapis.com/fcm/send/mac");
    expect((await ingestar({ tipo: "budget", titulo: "Corte budget D", kpi: "92%" })).status).toBe(201);
    expect(llamadas.map((l) => l.url).sort()).toEqual(["https://fcm.googleapis.com/fcm/send/mac", "https://web.push.apple.com/iphone"]);
  });

  it("en silencio la deja pendiente y no avisa", async () => {
    await ponerSilencio({ activo: true, inicio: "00:00", fin: "23:59" });
    const id = `budget-silencio-${crypto.randomUUID()}`;
    await ingestar({ id, tipo: "budget" });
    expect(llamadas).toHaveLength(0);
    expect(await pendientes()).toEqual([{ card_id: id, motivo: "nueva" }]);
  });

  it("reingestar sin cambios no avisa", async () => {
    const id = `budget-dos-${crypto.randomUUID()}`;
    await ingestar({ id, tipo: "budget" });
    llamadas = [];
    expect((await ingestar({ id, tipo: "budget" })).status).toBe(200);
    expect(llamadas).toHaveLength(0);
  });

  it("una tarjeta importada o ya reenviada no avisa", async () => {
    await ingestar({ tipo: "budget", importado: true, estado_inicial: "reenviada" });
    await ingestar({ tipo: "budget", estado_inicial: "reenviada" });
    expect(llamadas).toHaveLength(0);
  });

  it("un cambio tras reenviar avisa (con 🔄 en el título)", async () => {
    const id = `budget-cambio-${crypto.randomUUID()}`;
    const sha1 = await subirArchivo(`uno ${id}`, "image/png");
    await ingestar({ id, tipo: "budget", destinos: ["LÍDERES"], archivos: [{ nombre: "a.png", sha256: sha1, mime: "image/png", bytes: 10 }] });
    await env.DB.prepare("UPDATE card_destinos SET marcado_en = ?, marcado_por = 'prueba' WHERE card_id = ?").bind(new Date().toISOString(), id).run();
    llamadas = [];
    const sha2 = await subirArchivo(`dos ${id}`, "image/png");
    await ingestar({ id, tipo: "budget", destinos: ["LÍDERES"], archivos: [{ nombre: "a.png", sha256: sha2, mime: "image/png", bytes: 10 }] });
    expect(llamadas).toHaveLength(1);
    const fila = await env.DB.prepare("SELECT cambio_tras_reenvio FROM cards WHERE id = ?").bind(id).first<{ cambio_tras_reenvio: string }>();
    expect(fila!.cambio_tras_reenvio).not.toBeNull();
  });

  it("un tipo con el aviso apagado no avisa", async () => {
    await apagarTipo("smartick");
    await ingestar({ tipo: "smartick" });
    expect(llamadas).toHaveLength(0);
  });

  it("410 borra la suscripción y los demás sí reciben", async () => {
    await suscribir("https://fcm.googleapis.com/fcm/send/vieja");
    respuesta = (url) => (url.endsWith("/vieja") ? 410 : 201);
    await ingestar({ tipo: "budget" });
    expect(llamadas).toHaveLength(2);
    const quedan = await env.DB.prepare("SELECT endpoint FROM suscripciones").all<{ endpoint: string }>();
    expect(quedan.results.map((r) => r.endpoint)).toEqual(["https://web.push.apple.com/iphone"]);
  });

  it("un servicio de push caído no tumba la ingesta", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("red"));
    expect((await ingestar({ tipo: "budget" })).status).toBe(201);
  });
});

// ---------- Resumen de las 7:00 ----------

describe("resumenDeLas7", () => {
  it("el cron de las 13:00 UTC (7:00 CDMX) manda un solo aviso y vacía la tabla", async () => {
    await ponerSilencio({ activo: true, inicio: "00:00", fin: "23:59" });
    await ingestar({ tipo: "budget", titulo: "Uno" });
    await ingestar({ tipo: "budget", titulo: "Dos" });
    await ponerSilencio(SILENCIO);
    expect((await pendientes()).length).toBe(2);
    await resumenDeLas7(env, Date.parse("2026-12-07T13:00:00Z"));
    expect(llamadas).toHaveLength(1);
    expect(await pendientes()).toEqual([]);
  });

  it("el cron de las 12:00 UTC (6:00 CDMX) no hace nada", async () => {
    await ponerSilencio({ activo: true, inicio: "00:00", fin: "23:59" });
    await ingestar({ tipo: "budget" });
    await ponerSilencio(SILENCIO);
    await resumenDeLas7(env, Date.parse("2026-12-07T12:00:00Z"));
    expect(llamadas).toHaveLength(0);
    expect((await pendientes()).length).toBe(1);
  });

  it("no cuenta las que ya se reenviaron, separa las que cambiaron y las atrasadas respetan el switch del tipo", async () => {
    await env.DB.prepare("UPDATE cards SET estado = 'reenviada'").run();
    await ponerSilencio({ activo: true, inicio: "00:00", fin: "23:59" });
    const nueva = `budget-n-${crypto.randomUUID()}`;
    const yaReenviada = `budget-r-${crypto.randomUUID()}`;
    await ingestar({ id: nueva, tipo: "budget", titulo: "Nueva" });
    await ingestar({ id: yaReenviada, tipo: "budget", titulo: "Ya reenviada" });
    await env.DB.prepare("UPDATE cards SET estado = 'reenviada' WHERE id = ?").bind(yaReenviada).run();
    await env.DB.prepare("INSERT INTO avisos_pendientes (card_id, motivo, creado) VALUES (?, 'cambio', ?)")
      .bind(`budget-c-${crypto.randomUUID()}`, new Date().toISOString()).run(); // de una tarjeta que ya no existe: no cuenta
    const cambio = `budget-c2-${crypto.randomUUID()}`;
    await ingestar({ id: cambio, tipo: "budget", titulo: "Cambió" });
    await env.DB.prepare("UPDATE avisos_pendientes SET motivo = 'cambio' WHERE card_id = ?").bind(cambio).run();
    // Atrasada de un tipo con el aviso apagado: no entra.
    await ingestar({ tipo: "smartick", titulo: "Smartick viejo", generado: "2026-12-01T21:40:00-06:00", fecha: "2026-12-01T21:40:00-06:00" });
    await apagarTipo("smartick");
    await ponerSilencio(SILENCIO);

    const enviado = await resumenDeLas7(env, Date.parse("2026-12-07T13:00:00Z"));
    expect(enviado?.titulo).toBe("📬 1 nueva · 1 cambió");
    expect(enviado?.cuerpo).toContain("Nueva");
    expect(enviado?.cuerpo).toContain("Cambió");
    expect(enviado?.cuerpo).not.toContain("Ya reenviada");
    expect(enviado?.cuerpo).not.toContain("Smartick viejo");
    expect(await pendientes()).toEqual([]);
  });

  it("sin pendientes ni atrasadas no manda nada", async () => {
    await env.DB.prepare("UPDATE cards SET estado = 'reenviada'").run();
    await resumenDeLas7(env, Date.parse("2026-12-07T13:00:00Z"));
    expect(llamadas).toHaveLength(0);
  });
});

describe("cuerpoAviso: lo que dice el push debajo del título", () => {
  const PIE = "🎙️ *Nueva nota:* brindis\n5 acciones\n👉 https://claude.ai/artifact/abc123";
  const aviso = { id: "x", tipo: "avisos", titulo: "Plaud", kpi: null as string | null, estado: "aviso", pie: PIE };
  it("el kpi manda; sin kpi, un aviso lleva las primeras líneas de su pie", () => {
    expect(cuerpoAviso({ ...aviso, kpi: "92%" }, "nueva")).toBe("92%");
    expect(cuerpoAviso(aviso, "nueva")).toBe("🎙️ Nueva nota: brindis\n5 acciones");
    expect(cuerpoAviso({ ...aviso, pie: "👉 https://claude.ai/artifact/abc123" }, "nueva")).toBe("");
  });
  it("una tarjeta que se reenvía no usa su pie: sigue vacío, o dice que cambió", () => {
    const budget = { ...aviso, tipo: "budget", estado: "por_reenviar" };
    expect(cuerpoAviso(budget, "nueva")).toBe("");
    expect(cuerpoAviso(budget, "cambio")).toBe("Cambió después de reenviar");
    expect(cuerpoAviso({ id: "x", tipo: "budget", titulo: "t", kpi: null }, "nueva")).toBe("");
  });
});
