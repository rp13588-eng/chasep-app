import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eventosDe, partirAgenda } from "../src/agenda";
import { forzarRespuestaClaude, mensajeClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { fijarAgendaSimulada, llamadasAgendaSimuladas, llamadasGmailSimuladas, reiniciarSimulado } from "../src/gmail-simulado";
import { ErrorIcloud, usarTransporte } from "../src/icloud";
import { app } from "../src/index";
import { armarResumen, avisoDe, avisosDeCalendario, resumenDeLas6 } from "../src/resumen";
import { ingestar, sesionDePrueba, subirArchivo } from "./ayudas";

const E = { ...env, CLAUDE_SIMULADO: "1", CORREO_SIMULADO: "1" } as Cloudflare.Env;
/** Martes 15-dic-2026, 6:00 de CDMX: quincena. */
const SEIS = Date.parse("2026-12-15T12:00:00Z");

let auth: Record<string, string>;
const pedir = (ruta: string, init: RequestInit = {}) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, E));

async function conectar() {
  const r = await pedir("/correo/conectar", { method: "POST" });
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  expect((await pedir(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`)).status).toBe(200);
}

async function reporte(id: string, tipo: string, fecha: string, kpi: string | null, archivo: { nombre: string; mime: string }) {
  const datos = `${id}-datos`;
  const sha = await subirArchivo(datos, archivo.mime);
  const r = await ingestar({ id, tipo, fecha, generado: fecha, kpi, archivos: [{ ...archivo, bytes: datos.length, sha256: sha }] });
  expect(r.status).toBeLessThan(300);
}

async function reportesDeVentas() {
  await reporte("budget-X-2026-12-09", "budget", "2026-12-09T17:05:00-06:00", "CHASEP DIRECTO: $74,028 de $309,068 (24.0%) · ritmo 83%", {
    nombre: "01 Global por subterritorio X09.png", mime: "image/png",
  });
  await reporte("chasep-interno-2026-12-14", "chasep_interno", "2026-12-14T09:28:00-06:00", "Compras mes -8.8% · año -4.2% vs 2025", {
    nombre: "CHASEP_interno_2026-12-14.pdf", mime: "application/pdf",
  });
  await reporte("hycite-2026-12-01", "hycite", "2026-12-01T10:00:00-06:00", null, { nombre: "Compras_HyCite_2026-12-01.pdf", mime: "application/pdf" });
}

const importante = (mensaje: string, recibido: string, opinion: string | null = null) =>
  env.DB.prepare(
    `INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, clasificado, intentos, opinion)
     VALUES (?1, 'h-' || ?1, 'Banco', 'avisos@banco.ejemplo', 'Asunto ' || ?1, ?2, 1, 'Te toca revisarlo', ?2, 1, ?3)`,
  ).bind(mensaje, recibido, opinion).run();

beforeEach(async () => {
  // El reloj fijo en SEIS: con el reloj real, después de las 22:00 de CDMX (silencio) ingestar deja avisos de la noche
  // en avisos_pendientes y las pruebas que los insertan a mano chocaban con su UNIQUE.
  vi.setSystemTime(SEIS);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM cards"),
    env.DB.prepare("DELETE FROM resumen_diario"),
    env.DB.prepare("DELETE FROM correo_importancia"),
    env.DB.prepare("DELETE FROM correo_cuenta"),
    env.DB.prepare("DELETE FROM avisos_pendientes"),
    env.DB.prepare("DELETE FROM faltas"),
    env.DB.prepare("DELETE FROM llegadas"),
    env.DB.prepare("DELETE FROM pendientes"),
  ]);
  reiniciarSimulado();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarClaudeSimulado();
  fijarAgendaSimulada("ok");
  // Silencio de 22:00 a 6:00, como en producción: el resumen sale a las 6:00.
  const config = await (await pedir("/config")).json<Record<string, unknown>>();
  const r = await pedir("/config", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...config, silencio: { activo: true, inicio: "22:00", fin: "06:00" } }) });
  expect(r.status).toBe(200);
});
afterEach(() => {
  fijarAgendaSimulada("ok");
  vi.useRealTimers();
});

describe("piezas", () => {
  it("quincena, víspera y cierre de mes", () => {
    expect(avisosDeCalendario("2026-12-15")).toEqual(["Hoy toca quincena"]);
    expect(avisosDeCalendario("2026-12-14")).toEqual(["Mañana toca quincena"]);
    expect(avisosDeCalendario("2026-12-30")).toEqual(["Mañana toca quincena"]);
    expect(avisosDeCalendario("2026-12-31")).toEqual(["Hoy toca quincena", "Hoy cierra el mes"]);
    expect(avisosDeCalendario("2027-02-28")).toEqual(["Hoy toca quincena", "Hoy cierra el mes"]);
    expect(avisosDeCalendario("2026-12-09")).toEqual([]);
  });

  it("agenda: sin cancelados ni rechazados, los de todo el día primero", () => {
    const ev = eventosDe([
      { status: "confirmed", summary: "Junta", start: { dateTime: "2026-12-15T09:00:00-06:00" }, end: { dateTime: "2026-12-15T10:00:00-06:00" } },
      { status: "cancelled", summary: "Cancelado", start: { dateTime: "2026-12-15T11:00:00-06:00" } },
      { status: "confirmed", summary: "Rechazada", start: { dateTime: "2026-12-15T12:00:00-06:00" }, attendees: [{ self: true, responseStatus: "declined" }] },
      { status: "confirmed", summary: "  Pago   de la renta ", start: { date: "2026-12-15" } },
      { status: "confirmed", start: { dateTime: "2026-12-15T18:00:00-06:00" } },
    ]);
    expect(ev.map((e) => e.titulo)).toEqual(["Pago de la renta", "Junta", "(Sin título)"]);
    expect(ev[0]).toMatchObject({ todo_el_dia: true, inicio: null });
  });

  it("agenda de hoy y próximos de una sola consulta: lo que ya empezó (hoy o antes) no sale en próximos", () => {
    // Como los da Google: por hora de inicio.
    const eventos = eventosDe([
      { status: "confirmed", summary: "Convención (empezó ayer)", start: { date: "2026-12-14" }, end: { date: "2026-12-17" } },
      { status: "confirmed", summary: "Junta", start: { dateTime: "2026-12-15T09:00:00-06:00" }, end: { dateTime: "2026-12-15T10:00:00-06:00" } },
      { status: "confirmed", summary: "Viaje (empieza hoy y sigue mañana)", start: { dateTime: "2026-12-15T18:00:00-06:00" }, end: { dateTime: "2026-12-16T12:00:00-06:00" } },
      { status: "confirmed", summary: "Revisión", start: { dateTime: "2026-12-17T10:00:00-06:00" }, end: { dateTime: "2026-12-17T11:00:00-06:00" } },
      { status: "confirmed", summary: "Cierre", start: { date: "2026-12-18" }, end: { date: "2026-12-19" } },
    ]);
    const { hoy, proxima } = partirAgenda({ estado: "ok", eventos }, "2026-12-15");
    expect(hoy.estado).toBe("ok");
    expect(hoy.eventos.map((e) => e.titulo)).toEqual(["Convención (empezó ayer)", "Junta", "Viaje (empieza hoy y sigue mañana)"]);
    expect(proxima.eventos.map((e) => e.titulo)).toEqual(["Revisión", "Cierre"]);
    expect(partirAgenda({ estado: "sin_permiso", eventos: [] }, "2026-12-15")).toEqual({
      hoy: { estado: "sin_permiso", eventos: [] },
      proxima: { estado: "sin_permiso", eventos: [] },
    });
  });

  it("el aviso: primera línea de Ventas y los conteos", () => {
    const d = avisoDe({
      fecha: "2026-12-15",
      ventas: { lineas: [{ tema: "budget", texto: "Budget al 24.0%." }], fuente: "claude", reportes: [] },
      correo: [{ id: "a", cuenta: "gmail", de: "Banco", asunto: "x", razon: null, recibido: "" }],
      agenda: { estado: "ok", eventos: [] },
      urgente: [{ texto: "Hoy toca quincena", ruta: "#/inicio" }, { texto: "2 por reenviar", ruta: "#/bandeja" }],
    }, 3);
    expect(d).toEqual({
      titulo: "☀️ Tu resumen de hoy",
      cuerpo: "Budget al 24.0%.\n1 correo importante · 2 pendientes urgentes",
      url: "#/resumen",
      badge: 3,
      tag: "resumen",
    });
  });
});

describe("armarResumen", () => {
  it("urgentes y pendientes juntos: '1 urgente · 5 pendientes'", () => {
    const base = {
      fecha: "2026-12-15",
      ventas: { lineas: [], fuente: "kpi" as const, reportes: [] },
      correo: [],
      agenda: { estado: "ok" as const, eventos: [] },
    };
    const urg = (n: number) => Array.from({ length: n }, (_, i) => ({ texto: `u${i}`, ruta: "#/inicio" }));
    const pend = (n: number) => ({ abiertos: n, lineas: [] });
    expect(avisoDe({ ...base, urgente: urg(1), pendientes: pend(5) }, 0).cuerpo).toBe("1 urgente · 5 pendientes");
    expect(avisoDe({ ...base, urgente: urg(2), pendientes: pend(1) }, 0).cuerpo).toBe("2 urgentes · 1 pendiente");
    expect(avisoDe({ ...base, urgente: urg(2), pendientes: pend(0) }, 0).cuerpo).toBe("2 pendientes urgentes");
  });

  it("junta ventas (Claude), correo, agenda y urgente", async () => {
    await conectar();
    await reportesDeVentas();
    await importante("g1", "2026-12-15T03:00:00Z");
    await importante("ic-1-7", "2026-12-15T04:00:00Z");
    await importante("g-no-era", "2026-12-15T05:00:00Z", "no");
    await importante("g-viejo", "2026-12-12T05:00:00Z");
    await reporte("portal-2026-12-15", "portal", "2026-12-15T05:30:00-06:00", null, { nombre: "x.png", mime: "image/png" });
    await env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada, avisada) VALUES ('compras', '2026-12-14T23:52:00.000Z', '2026-12-15T00:30:00.000Z', NULL)").run();
    await env.DB.prepare("INSERT INTO avisos_pendientes (card_id, motivo, creado) VALUES ('chasep-interno-2026-12-14', 'nueva', '2026-12-15T03:00:00Z')").run();

    const { contenido, nocheIds } = await armarResumen(E, SEIS);
    expect(contenido.fecha).toBe("2026-12-15");
    expect(contenido.ventas.fuente).toBe("claude");
    expect(contenido.ventas.lineas).toEqual([
      { tema: "budget", texto: "CHASEP DIRECTO: $74,028 de $309,068 (24.0%) · ritmo 83%." },
      { tema: "mes", texto: "Compras mes -8.8% · año -4.2% vs 2025." },
    ]);
    expect(contenido.ventas.reportes.map((r) => r.tipo)).toEqual(["budget", "chasep_interno", "hycite"]);
    // A Claude le llegan la imagen Global y los dos PDF.
    const p = peticionesClaude().at(-1) as { messages: { content: { type: string; source?: { media_type: string } }[] }[] };
    expect(p.messages[0].content.filter((b) => b.type !== "text").map((b) => b.source?.media_type)).toEqual(["image/png", "application/pdf", "application/pdf"]);

    expect(contenido.correo.map((c) => [c.id, c.cuenta])).toEqual([["ic-1-7", "icloud"], ["g1", "gmail"]]);
    expect(contenido.agenda.estado).toBe("ok");
    expect(contenido.agenda.eventos.map((e) => e.titulo)).toEqual(["Pago de la renta", "Junta de líderes", "Zoom TMR"]);
    expect(contenido.urgente.map((u) => u.texto)).toEqual([
      "No llegó Compras CHASEP (se esperaba a las 17:52)",
      "3 por reenviar · 1 llegó de noche · 2 con más de un día",
      "Entrar al portal Hycite: sigue pendiente",
      "Hoy toca quincena",
    ]);
    expect(contenido.urgente[2].ruta).toBe("#/tarjeta/portal-2026-12-15");
    expect(nocheIds).toEqual(["chasep-interno-2026-12-14"]);
  });

  it("si Claude cita una cifra que no está en los reportes, salen los KPI", async () => {
    await reportesDeVentas();
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ lineas: [{ tema: "hycite", texto: "HyCite subió 31.4% en noviembre." }], cifras: [] })));
    const errores: string[] = [];
    const { contenido } = await armarResumen(E, SEIS, errores);
    expect(contenido.ventas.fuente).toBe("kpi");
    expect(contenido.ventas.lineas.map((l) => l.texto)).toEqual([
      "Budget: CHASEP DIRECTO: $74,028 de $309,068 (24.0%) · ritmo 83%",
      "CHASEP interno: Compras mes -8.8% · año -4.2% vs 2025",
    ]);
    expect(errores.join()).toContain("31.4");
  });

  it("agenda: sin Gmail, conexión vieja sin el permiso, o Calendar sin activar", async () => {
    expect((await armarResumen(E, SEIS)).contenido.agenda.estado).toBe("sin_conexion");
    await conectar();
    fijarAgendaSimulada("no_activada");
    expect((await armarResumen(E, SEIS)).contenido.agenda.estado).toBe("no_activada");
    fijarAgendaSimulada("sin_permiso");
    expect((await armarResumen(E, SEIS)).contenido.agenda.estado).toBe("sin_permiso");
    fijarAgendaSimulada("ok");
    await env.DB.prepare("UPDATE correo_cuenta SET permisos = NULL").run();
    expect((await armarResumen(E, SEIS)).contenido.agenda).toEqual({ estado: "sin_permiso", eventos: [] });
    const estado = (await (await pedir("/correo/estado")).json()) as { agenda: boolean };
    expect(estado.agenda).toBe(false);
  });
});

/** Un pendiente a mano (texto inventado). */
const aMano = (texto: string, fecha: string | null) =>
  env.DB.prepare("INSERT INTO pendientes (texto, fecha_limite, origen, creado) VALUES (?, ?, 'mano', ?)").bind(texto, fecha, new Date(SEIS).toISOString()).run();

/** Una fila de Importantes con `pide = 1` para un correo simulado de Gmail, recibido hace `horas` horas. */
const pideAlgo = (mensaje: string, de: string, quePide: string, horas: number) =>
  env.DB.prepare(
    `INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, pide, que_pide, aviso)
     VALUES (?1, 'h-' || ?1, ?2, 'x@ejemplo.com', 'Asunto', ?3, 0, 'Pide algo', 1, ?4, 0)`,
  ).bind(mensaje, de, new Date(SEIS - horas * 3_600_000).toISOString(), quePide).run();

describe("pendientes en el resumen", () => {
  it("sección pendientes", async () => {
    await conectar();
    await aMano("Pagar la luz", "2026-12-14");
    await aMano("Llamar al contador", "2026-12-15");
    await aMano("Comprar tóner", null);
    await pideAlgo("s04", "Distribuidor Norte", "Te pregunta si recogen el pedido el lunes", 30);

    const { contenido } = await armarResumen(E, SEIS);
    // Vencidos, de hoy, correos sin respuesta y los próximos 3 días (el evento del jueves 17 sale del calendario).
    expect(contenido.pendientes).toEqual({
      abiertos: 4,
      lineas: [
        { texto: "Venció Lun 14 · Pagar la luz", ruta: "#/pendientes" },
        { texto: "Hoy · Llamar al contador", ruta: "#/pendientes" },
        { texto: "Te pregunta si recogen el pedido el lunes · Distribuidor Norte", ruta: "#/correo/s04" },
        { texto: "Jue 17 · Revisión de inventario", ruta: "https://calendar.google.com/calendar/r/day/2026/12/17" },
      ],
    });
    expect(avisoDe(contenido, 0).cuerpo.split("\n").at(-1)?.split(" · ")).toContain("4 pendientes");
  });

  it("tope de 8", async () => {
    for (let i = 1; i <= 12; i++) await aMano(`Tarea ${i}`, "2026-12-15");
    const { contenido } = await armarResumen(E, SEIS);
    expect(contenido.pendientes?.abiertos).toBe(12);
    expect(contenido.pendientes?.lineas).toHaveLength(8);
  });

  it("pendiente con fecha en los próximos 3 días junto a los eventos, por día; después de 3 días no sale", async () => {
    await conectar();
    await aMano("Entregar papelería", "2026-12-16");
    await aMano("Junta de cierre", "2026-12-18");
    await aMano("Más adelante", "2026-12-19");
    const { contenido } = await armarResumen(E, SEIS);
    expect(contenido.pendientes?.lineas.map((l) => l.texto)).toEqual([
      "Mié 16 · Entregar papelería",
      "Jue 17 · Revisión de inventario",
      "Vie 18 · Junta de cierre",
    ]);
    expect(contenido.pendientes?.abiertos).toBe(3);
  });

  it("en el cron no llama a Gmail ni a iCloud para los correos, y la agenda es una sola llamada (plan gratis: 50 subrequests)", async () => {
    await conectar();
    for (const [i, id] of ["s01", "s02", "s04", "s06", "s07", "s09"].entries()) await pideAlgo(id, `Remitente ${i}`, `Te pide algo ${i}`, 1 + i);
    // s02 ya está contestado o archivado (lo anotó la última consulta de Pendientes): no sale.
    await env.DB.prepare("UPDATE correo_importancia SET resuelto = ? WHERE mensaje = 's02'").bind(new Date(SEIS - 3_600_000).toISOString()).run();
    let sesionesIcloud = 0;
    usarTransporte(() => {
      sesionesIcloud++;
      throw new ErrorIcloud("no debe abrir iCloud");
    });
    try {
      const gmail = llamadasGmailSimuladas();
      const agenda = llamadasAgendaSimuladas();
      const { contenido } = await armarResumen(E, SEIS);
      expect(llamadasGmailSimuladas() - gmail).toBe(0);
      expect(llamadasAgendaSimuladas() - agenda).toBe(1);
      expect(sesionesIcloud).toBe(0);
      expect(contenido.agenda.eventos.map((e) => e.titulo)).toEqual(["Pago de la renta", "Junta de líderes", "Zoom TMR"]);
      // Solo de D1 y sin los resueltos (después van los próximos 3 días).
      expect(contenido.pendientes?.lineas.map((l) => l.ruta).filter((r) => r.startsWith("#/correo/"))).toEqual(["#/correo/s01", "#/correo/s04", "#/correo/s06", "#/correo/s07", "#/correo/s09"]);
      expect(contenido.pendientes?.abiertos).toBe(5);
    } finally {
      usarTransporte(null);
    }
  });

  it("sin Gmail salen los de D1, y si los pendientes truenan el resumen sale sin la sección", async () => {
    await aMano("Llamar al contador", "2026-12-15");
    await pideAlgo("s04", "Distribuidor Norte", "Te pregunta por el pedido", 30);
    let { contenido } = await armarResumen(E, SEIS);
    expect(contenido.pendientes?.lineas.map((l) => l.texto)).toEqual(["Hoy · Llamar al contador", "Te pregunta por el pedido · Distribuidor Norte"]);

    await env.DB.prepare("ALTER TABLE pendientes RENAME TO pendientes_x").run();
    try {
      const errores: string[] = [];
      ({ contenido } = await armarResumen(E, SEIS, errores));
      expect(contenido.pendientes).toBeUndefined();
      expect(contenido.agenda.estado).toBe("sin_conexion");
      expect(errores.join()).toContain("pendientes");
    } finally {
      await env.DB.prepare("ALTER TABLE pendientes_x RENAME TO pendientes").run();
    }
  });

  it("un resumen viejo, guardado sin pendientes, arma su aviso igual", () => {
    const viejo = { fecha: "2026-12-14", ventas: { lineas: [], fuente: "kpi" as const, reportes: [] }, correo: [], agenda: { estado: "ok" as const, eventos: [] }, urgente: [] };
    expect(avisoDe(viejo, 0).cuerpo).toBe("Sin novedades");
  });
});

describe("resumenDeLas6 y GET /resumen", () => {
  it("a las 6:00 guarda el resumen, manda el aviso y vacía lo de la noche; a las 7:00 no hace nada", async () => {
    await reportesDeVentas();
    await importante("g1", "2026-12-15T03:00:00Z");
    await env.DB.prepare("INSERT INTO avisos_pendientes (card_id, motivo, creado) VALUES ('hycite-2026-12-01', 'nueva', '2026-12-15T03:00:00Z')").run();

    expect(await resumenDeLas6(E, SEIS + 3_600_000)).toBeNull();
    const enviado = await resumenDeLas6(E, SEIS);
    expect(enviado).toMatchObject({ titulo: "☀️ Tu resumen de hoy", url: "#/resumen", tag: "resumen" });
    expect(enviado?.cuerpo).toContain("$74,028");
    expect((await env.DB.prepare("SELECT count(*) AS n FROM avisos_pendientes").first<{ n: number }>())?.n).toBe(0);
    expect((await env.DB.prepare("SELECT avisado FROM correo_importancia WHERE mensaje = 'g1'").first<{ avisado: string }>())?.avisado).toBe(new Date(SEIS).toISOString());

    const r = await pedir("/resumen");
    expect(r.status).toBe(200);
    const cuerpo = (await r.json()) as { fecha: string; anterior: string | null; ventas: { fuente: string }; correo: unknown[] };
    expect(cuerpo).toMatchObject({ fecha: "2026-12-15", anterior: null, ventas: { fuente: "claude" } });
    expect(cuerpo.correo).toHaveLength(1);
  });

  it("al día siguiente, el correo cuenta desde el resumen anterior", async () => {
    await resumenDeLas6(E, SEIS);
    await importante("antes", "2026-12-15T11:00:00Z");
    await importante("despues", "2026-12-15T20:00:00Z");
    const { contenido } = await armarResumen(E, SEIS + 86_400_000);
    expect(contenido.correo.map((c) => c.id)).toEqual(["despues"]);
  });

  it("si armarlo truena, sale el resumen de conteos de antes", async () => {
    await env.DB.prepare("INSERT INTO avisos_pendientes (card_id, motivo, creado) VALUES ('nada', 'nueva', '2026-12-15T03:00:00Z')").run();
    await env.DB.prepare("ALTER TABLE resumen_diario RENAME TO resumen_x").run();
    try {
      const enviado = await resumenDeLas6(E, SEIS);
      // Sin tarjetas vigentes, el resumen de antes no manda nada; pero sí limpia lo de la noche.
      expect(enviado).toBeNull();
      expect((await env.DB.prepare("SELECT count(*) AS n FROM avisos_pendientes").first<{ n: number }>())?.n).toBe(0);
    } finally {
      await env.DB.prepare("ALTER TABLE resumen_x RENAME TO resumen_diario").run();
    }
  });

  it("GET /resumen: 404 sin resumen, 400 con fecha mala, y pide sesión", async () => {
    expect((await pedir("/resumen")).status).toBe(404);
    expect((await pedir("/resumen?fecha=ayer")).status).toBe(400);
    auth = {};
    expect((await pedir("/resumen")).status).toBe(401);
  });

  it("POST /resumen/generar solo existe en modo simulado", async () => {
    expect((await pedir("/resumen/generar", { method: "POST" })).status).toBe(200);
    const real = await app.request("https://worker.prueba/resumen/generar", { method: "POST", headers: auth }, env);
    expect(real.status).toBe(404);
  });
});
