import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resumenDeLas7 } from "../src/notificar";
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

  it("sin pendientes ni atrasadas no manda nada", async () => {
    await env.DB.prepare("UPDATE cards SET estado = 'reenviada'").run();
    await resumenDeLas7(env, Date.parse("2026-12-07T13:00:00Z"));
    expect(llamadas).toHaveLength(0);
  });
});
