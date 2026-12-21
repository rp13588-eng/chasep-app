import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaCdmx } from "../src/agenda";
import { alCronAvisos } from "../src/index";
import { cuandoLeyo, venceRec, VIEJA_MS, vigilarRecordatorios } from "../src/recordatorios-icloud";
import { seccionPendientes } from "../src/resumen";
import { conToken, contarConsultas, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const json = (h: Record<string, string>) => ({ ...h, "Content-Type": "application/json" });
const DIA = 86_400_000;
const ahora = Date.now();
const hoy = diaCdmx(ahora);
const todoElDia = (dias: number) => `${diaCdmx(ahora + dias * DIA)}T06:00:00.000Z`; // medianoche de CDMX

const subir = (recordatorios: unknown[]) =>
  pedir("/ingest/recordatorios/lista", { method: "POST", headers: json(conToken()), body: JSON.stringify({ recordatorios }) });
const lista = async () => (await (await pedir("/pendientes", { headers: auth })).json()) as { abiertos: any[]; por_venir: any[]; hechos: any[]; recordatorios: string | null };
const palomear = (id: string, hecho: boolean) => pedir(`/pendientes/${encodeURIComponent(id)}`, { method: "PATCH", headers: json(auth), body: JSON.stringify({ hecho }) });
const acciones = async () => ((await (await pedir("/ingest/recordatorios/acciones", { headers: conToken() })).json()) as { acciones: any[] }).acciones;

const FOTO = [
  { id: "x-apple-reminder://A", titulo: "Pagar la tarjeta", lista: "Personal", vence: todoElDia(-1), todo_el_dia: true },
  { id: "x-apple-reminder://B", titulo: "Llamar al notario", lista: "Trabajo", vence: todoElDia(0), todo_el_dia: true },
  { id: "x-apple-reminder://C", titulo: "Revisar renta", lista: "Trabajo", vence: todoElDia(2), todo_el_dia: true },
  { id: "x-apple-reminder://D", titulo: "Muy lejos", lista: "Trabajo", vence: todoElDia(10), todo_el_dia: true },
];

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM pendientes"),
    env.DB.prepare("DELETE FROM icloud_recordatorios"),
    env.DB.prepare("DELETE FROM icloud_recordatorios_accion"),
    env.DB.prepare("DELETE FROM icloud_recordatorios_lectura"),
    env.DB.prepare("DELETE FROM recordatorios_orden"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("recordatorios de iCloud", () => {
  it("la foto de la Mac mini sale en Pendientes: vencidos y hoy arriba, mañana a 3 días en Por venir", async () => {
    expect((await lista()).recordatorios).toBeNull();
    expect((await pedir("/ingest/recordatorios/lista", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await subir(FOTO)).status).toBe(200);
    const l = await lista();
    expect(l.recordatorios).toBeTruthy();
    expect(l.abiertos.map((p) => [p.id, p.vence, p.lista, p.origen])).toEqual([
      ["rec:x-apple-reminder://A", "vencido", "Personal", "recordatorio"],
      ["rec:x-apple-reminder://B", "hoy", "Trabajo", "recordatorio"],
    ]);
    expect(l.abiertos[1].fecha_limite).toBe(hoy);
    expect(l.abiertos[1].hora).toBeNull();
    expect(l.por_venir.map((p) => p.texto)).toEqual(["Revisar renta"]);
    // Una foto nueva reemplaza la anterior.
    await subir([FOTO[1]]);
    expect((await lista()).abiertos.map((p) => p.texto)).toEqual(["Llamar al notario"]);
    expect((await subir([{ id: "x" }])).status).toBe(200); // sin fecha: se ignora
    expect((await lista()).abiertos).toHaveLength(0);
    expect((await subir(Array(501).fill(FOTO[0]))).status).toBe(400);
  });

  it("palomear deja la acción para la Mac mini; desmarcar la cancela o lo reabre", async () => {
    await subir(FOTO);
    expect((await palomear("rec:x-apple-reminder://A", true)).status).toBe(200);
    let l = await lista();
    expect(l.abiertos.map((p) => p.texto)).toEqual(["Llamar al notario"]);
    expect(l.hechos.map((p) => p.texto)).toEqual(["Pagar la tarjeta"]);
    // Una lectura vieja que aún lo trae no lo revive.
    await subir(FOTO);
    expect((await lista()).abiertos.map((p) => p.texto)).toEqual(["Llamar al notario"]);
    // Desmarcar antes de que la Mac lo complete: se cancela, sin acción pendiente.
    await palomear("rec:x-apple-reminder://A", false);
    expect(await acciones()).toEqual([]);
    expect((await lista()).abiertos).toHaveLength(2);

    await palomear("rec:x-apple-reminder://B", true);
    const [a] = await acciones();
    expect(a).toMatchObject({ rid: "x-apple-reminder://B", accion: "completar" });
    expect((await pedir(`/ingest/recordatorios/acciones/${a.id}`, { method: "POST", headers: json(conToken()), body: "{}" })).status).toBe(200);
    await subir([FOTO[0], FOTO[2]]); // ya completado en Recordatorios: la foto no lo trae
    await palomear("rec:x-apple-reminder://B", false);
    expect((await acciones()).map((x) => x.accion)).toEqual(["reabrir"]);
    expect((await lista()).abiertos.map((p) => p.texto)).toContain("Llamar al notario");
    expect((await palomear("rec:no-existe", true)).status).toBe(404);
    expect((await palomear("rec:x-apple-reminder://C", "si" as any)).status).toBe(400);
  });

  it("Nuevo recordatorio deja la orden para la Mac mini", async () => {
    const crear = (cuerpo: unknown) => pedir("/recordatorios", { method: "POST", headers: json(auth), body: JSON.stringify(cuerpo) });
    expect((await crear({ titulo: "Comprar pastel", fecha: hoy })).status).toBe(201);
    expect((await crear({ titulo: "", fecha: hoy })).status).toBe(400);
    expect((await crear({ titulo: "x", fecha: "2020-01-01" })).status).toBe(400);
    const { results } = await env.DB.prepare("SELECT titulo, vence FROM recordatorios_orden").all();
    expect(results).toEqual([{ titulo: "Comprar pastel", vence: hoy }]);
    await subir(FOTO);
    const r = (await (await pedir("/recordatorios", { headers: auth })).json()) as { recordatorios: any[]; leido: string };
    expect(r.recordatorios.map((p) => p.texto)).toEqual(["Pagar la tarjeta", "Llamar al notario", "Revisar renta"]);
    expect(r.leido).toBeTruthy();
  });

  it("vence: uno con hora ya pasada hoy cuenta como vencido", () => {
    expect(venceRec({ vence: new Date(ahora - 60_000).toISOString(), todo_el_dia: 0 }, ahora)).toBe("vencido");
    expect(venceRec({ vence: todoElDia(0), todo_el_dia: 1 }, ahora)).toBe("hoy");
    expect(venceRec({ vence: todoElDia(3), todo_el_dia: 1 }, ahora)).toBe("pronto");
    expect(venceRec({ vence: todoElDia(4), todo_el_dia: 1 }, ahora)).toBeNull();
  });
});

describe("la Mac mini dejó de leer Recordatorios", () => {
  let pushes: string[];
  const leidoHace = (ms: number) =>
    env.DB.prepare("INSERT OR REPLACE INTO icloud_recordatorios_lectura (id, leido, n) VALUES (1, ?, 0)").bind(new Date(ahora - ms).toISOString()).run();
  const silencio = (activo: boolean) =>
    env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'silencio'").bind(JSON.stringify({ activo, inicio: "00:00", fin: "23:59" })).run();

  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare("DELETE FROM config WHERE clave = 'recordatorios_aviso'"), env.DB.prepare("DELETE FROM suscripciones")]);
    await silencio(false);
    pushes = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      pushes.push(String(url));
      return new Response(null, { status: 201 });
    });
    const r = await pedir("/subscribe", { method: "POST", headers: json(auth), body: JSON.stringify(await suscripcionDePrueba("https://web.push.apple.com/iphone")) });
    expect(r.status).toBe(201);
  });
  afterEach(() => vi.restoreAllMocks());

  it("a las 2 h avisa una sola vez; si vuelve a leer y se detiene otra vez, avisa de nuevo", async () => {
    await leidoHace(VIEJA_MS - 60_000);
    expect(await vigilarRecordatorios(env, ahora)).toBe(false);
    await leidoHace(VIEJA_MS);
    await alCronAvisos(env, ahora); // el cron de los avisos libres lo corre
    expect(pushes).toHaveLength(1);
    expect(await vigilarRecordatorios(env, ahora + 600_000)).toBe(false);
    expect(pushes).toHaveLength(1);
    await leidoHace(0);
    expect(await vigilarRecordatorios(env, ahora)).toBe(false);
    expect(await vigilarRecordatorios(env, ahora + VIEJA_MS)).toBe(true);
    expect(pushes).toHaveLength(2);
  });

  it("en silencio espera; sin ninguna lectura no avisa; al día gasta una consulta", async () => {
    expect(await vigilarRecordatorios(env, ahora)).toBe(false);
    await leidoHace(0);
    const c = contarConsultas(env.DB);
    await vigilarRecordatorios({ ...env, DB: c.db }, ahora);
    expect(c.n()).toBe(1);
    await leidoHace(VIEJA_MS);
    // Silencio las 24 h salvo un minuto: si la prueba cae justo en ese minuto, se mueve.
    await silencio(true);
    const enSilencio = new Date(ahora).toISOString().slice(11, 16) === "05:59" ? ahora + 120_000 : ahora;
    expect(await vigilarRecordatorios(env, enSilencio)).toBe(false);
    expect(pushes).toHaveLength(0);
    await silencio(false);
    expect(await vigilarRecordatorios(env, enSilencio)).toBe(true);
  });

  it("dice el día y la hora de CDMX, y el resumen lo pone en la primera línea", () => {
    expect(cuandoLeyo("2026-12-17T22:22:12.000Z")).toBe("jue 17, 16:22");
    expect(cuandoLeyo("2026-12-18T03:00:00.000Z")).toBe("jue 17, 21:00");
    const nada = { estado: "ok", eventos: [] } as unknown as Parameters<typeof seccionPendientes>[2];
    expect(seccionPendientes([], [], nada, "2026-12-17T22:22:12.000Z")).toEqual({
      abiertos: 0, lineas: [{ texto: "Recordatorios sin leer desde el jue 17, 16:22", ruta: "#/recordatorios" }],
    });
    expect(seccionPendientes([], [], nada).lineas).toEqual([]);
  });
});
