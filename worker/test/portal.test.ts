import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkDe } from "../src/dashboards";
import { alCron } from "../src/index";
import { recordarPortal } from "../src/portal";
import type { Config, DetalleCard } from "../src/tipos";
import { ingestar, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

const ATAJO = "shortcuts://run-shortcut?name=Entrar%20al%20portal";
/** Milisegundos de una fecha y hora de CDMX (UTC−6). */
const cdmx = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm}:00-06:00`);
const LUNES = "2026-12-14";

let auth: Record<string, string>;
let avisos: number;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM llegadas"),
    env.DB.prepare("DELETE FROM faltas"),
    env.DB.prepare("DELETE FROM suscripciones"),
    env.DB.prepare("DELETE FROM avisos_pendientes"),
    env.DB.prepare("DELETE FROM cards"),
    // Sin silencio: los avisos de estas pruebas no dependen de la hora en que corren.
    env.DB.prepare("UPDATE config SET valor = '{\"activo\":false,\"inicio\":\"22:00\",\"fin\":\"07:00\"}' WHERE clave = 'silencio'"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  avisos = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    avisos++;
    return new Response(null, { status: 201 });
  });
  const r = await pedir("/subscribe", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(await suscripcionDePrueba("https://web.push.apple.com/iphone")),
  });
  expect(r.status).toBe(201);
});
afterEach(() => vi.restoreAllMocks());

const detalle = async (id: string) => (await pedir(`/cards/${id}`, { headers: auth })).json<DetalleCard>();
const portal = (id = `portal-${LUNES}`) =>
  ingestar({ id, tipo: "portal", titulo: "🔐 Entra al portal Hycite", kpi: "CHASEP interno y Compras · el portal ya está abierto en la Mac mini" });
/** Mueve la hora en que se creó la tarjeta: los recordatorios cuentan desde ahí. */
const creadaA = (id: string, ms: number) =>
  env.DB.prepare("UPDATE cards SET creado = ? WHERE id = ?").bind(new Date(ms).toISOString(), id).run();

describe("tipo portal", () => {
  it("está en la config: se marca como hecha (no es de solo lectura) y va antes de los avisos", async () => {
    const c = await (await pedir("/config", { headers: auth })).json<Config>();
    const ids = c.tipos.map((t) => t.id);
    // El portal (0008) y luego las grabaciones de Zoom (0009), las dos justo antes de los avisos.
    expect(ids.slice(ids.indexOf("portal"), ids.indexOf("avisos") + 1)).toEqual(["portal", "zoom", "bonos", "plaud", "avisos"]);
    expect(ids.at(-1)).toBe("otros");
    expect(c.tipos.find((t) => t.id === "portal")).toEqual(
      { id: "portal", nombre: "Entrar al portal", destinos: ["Portal Hycite"], pie: "", aviso: true, solo_lectura: false, grupo: "Reportes HyCite" });
    expect(c.tipos.find((t) => t.id === "zoom")).toEqual(
      { id: "zoom", nombre: "Grabaciones Zoom", destinos: [], pie: "", aviso: true, solo_lectura: false, grupo: "Grabaciones Zoom" });
  });

  it("llega sin archivos ni link: queda pendiente, avisa y trae el atajo sin línea en el pie", async () => {
    expect((await portal()).status).toBe(201);
    const d = await detalle(`portal-${LUNES}`);
    expect(d.estado).toBe("por_reenviar");
    expect(d.destinos).toEqual([{ destino: "Portal Hycite", marcado_en: null, marcado_por: null }]);
    expect(d.link).toBe(ATAJO);
    expect(d.pie).toBe("");
    expect(d.lista_archivos).toEqual([]);
    expect(avisos).toBe(1);
  });

  it("un link que no es http no va al pie", () => {
    expect(linkDe("portal", null)).toEqual({ link: ATAJO, enPie: false });
    expect(linkDe("otros", "jump://")).toEqual({ link: "jump://", enPie: false });
    expect(linkDe("compras", "shortcuts://run-shortcut?name=x")).toEqual({ link: "shortcuts://run-shortcut?name=x", enPie: false });
    expect(linkDe("otros", "https://ejemplo.test/x")).toEqual({ link: "https://ejemplo.test/x", enPie: true });
  });
});

describe("la tarjeta del portal se cierra sola", () => {
  it("al llegar el corte de CHASEP interno queda hecha; lo demás no se toca", async () => {
    await portal();
    const otra = (await (await ingestar({ tipo: "budget", titulo: "Corte budget" })).json<{ id: string }>()).id;
    await ingestar({ id: `chasep_interno-${LUNES}`, tipo: "chasep_interno", titulo: "CHASEP interno" });
    const d = await detalle(`portal-${LUNES}`);
    expect(d.estado).toBe("reenviada");
    expect(d.destinos[0].marcado_en).not.toBeNull();
    expect((await detalle(otra)).estado).toBe("por_reenviar");
    expect((await detalle(`chasep_interno-${LUNES}`)).estado).toBe("por_reenviar");
  });

  it("también con el cierre de mes del día 1 (es del mismo tipo)", async () => {
    await portal("portal-2027-01-01");
    await ingestar({ id: "chasep_interno-cierre-2026-12", tipo: "chasep_interno", titulo: "CHASEP interno · Cierre dic-2026" });
    expect((await detalle("portal-2027-01-01")).estado).toBe("reenviada");
  });

  it("Compras, el Reporte HyCite (sale del correo) o una tarjeta importada no la cierran", async () => {
    await portal();
    await ingestar({ tipo: "compras", titulo: "Compras" });
    await ingestar({ tipo: "hycite", titulo: "Reporte HyCite" });
    await ingestar({ tipo: "chasep_interno", titulo: "CHASEP interno viejo", importado: true });
    expect((await detalle(`portal-${LUNES}`)).estado).toBe("por_reenviar");
  });

  it("la de un día nuevo cierra sola la del día anterior; el corte cierra la que queda", async () => {
    const dias = ["2026-12-14", "2026-12-15", "2026-12-16"];
    for (const d of dias) await portal(`portal-${d}`);
    expect((await detalle("portal-2026-12-14")).estado).toBe("reenviada");
    const relevada = await detalle("portal-2026-12-15");
    expect(relevada.estado).toBe("reenviada");
    expect(relevada.destinos[0]).toMatchObject({ destino: "Portal Hycite", marcado_por: "portal" });
    expect(relevada.destinos[0].marcado_en).not.toBeNull();
    expect((await detalle("portal-2026-12-16")).estado).toBe("por_reenviar");
    await ingestar({ id: "chasep_interno-2026-12-16", tipo: "chasep_interno", titulo: "CHASEP interno" });
    const hecha = await detalle("portal-2026-12-16");
    expect(hecha.estado).toBe("reenviada");
    expect(hecha.destinos[0].marcado_por).toBe("corte");
    // La que ya estaba cerrada conserva quién la cerró.
    expect((await detalle("portal-2026-12-15")).destinos[0].marcado_por).toBe("portal");
  });

  it("la misma tarjeta que vuelve a llegar no cierra a la más nueva, y una importada no cierra nada", async () => {
    await portal("portal-2026-12-14");
    await portal("portal-2026-12-15");
    await portal("portal-2026-12-14"); // la tarea no la reescribe, pero si pasara no debe cerrar la del martes
    expect((await detalle("portal-2026-12-15")).estado).toBe("por_reenviar");
    await ingestar({ id: "portal-2026-12-10", tipo: "portal", titulo: "🔐 Entra al portal Hycite", importado: true });
    expect((await detalle("portal-2026-12-15")).estado).toBe("por_reenviar");
  });

  it("la relevada ya no recuerda; la nueva sí, a sus 60 min", async () => {
    await portal("portal-2026-12-14");
    await creadaA("portal-2026-12-14", cdmx("2026-12-14", "09:30"));
    await portal("portal-2026-12-15");
    await creadaA("portal-2026-12-15", cdmx("2026-12-15", "09:30"));
    await env.DB.prepare("UPDATE cards SET recordatorios = 0 WHERE tipo = 'portal'").run();
    expect(await recordarPortal(env, cdmx("2026-12-15", "10:30"))).toEqual(["portal-2026-12-15"]);
  });

  it("marcada a mano, el detalle dice que fue desde la app", async () => {
    await portal();
    const r = await pedir(`/cards/portal-${LUNES}`, {
      method: "PATCH", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ destino: { nombre: "Portal Hycite", marcado: true } }),
    });
    expect(r.status).toBe(200);
    expect((await detalle(`portal-${LUNES}`)).destinos[0].marcado_por).toBe("app");
  });

  it("una del portal que llega después del corte nace pendiente", async () => {
    await ingestar({ tipo: "chasep_interno", titulo: "CHASEP interno" });
    await portal();
    expect((await detalle(`portal-${LUNES}`)).estado).toBe("por_reenviar");
  });

  it("se puede marcar a mano, y quitar la marca", async () => {
    await portal();
    const patch = (marcado: boolean) =>
      pedir(`/cards/portal-${LUNES}`, {
        method: "PATCH",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ destino: { nombre: "Portal Hycite", marcado } }),
      });
    expect((await (await patch(true)).json<DetalleCard>()).estado).toBe("reenviada");
    expect((await (await patch(false)).json<DetalleCard>()).estado).toBe("por_reenviar");
  });
});

describe("recordatorios del portal", () => {
  const T0 = cdmx(LUNES, "09:30");
  const id = `portal-${LUNES}`;
  const min = (n: number) => T0 + n * 60_000;

  beforeEach(async () => {
    await portal();
    await creadaA(id, T0);
    avisos = 0;
  });

  it("recuerda a los 60 min y a las 3 h, una vez cada uno", async () => {
    expect(await recordarPortal(env, min(59))).toEqual([]);
    expect(await recordarPortal(env, min(60))).toEqual([id]);
    expect(avisos).toBe(1);
    expect(await recordarPortal(env, min(70))).toEqual([]);
    expect(await recordarPortal(env, min(179))).toEqual([]);
    expect(await recordarPortal(env, min(180))).toEqual([id]);
    expect(await recordarPortal(env, min(400))).toEqual([]);
    expect(avisos).toBe(2);
  });

  it("si el cron llega tarde, manda uno solo", async () => {
    expect(await recordarPortal(env, min(200))).toEqual([id]);
    expect(await recordarPortal(env, min(210))).toEqual([]);
    expect(avisos).toBe(1);
  });

  it("ya hecha, no recuerda", async () => {
    await ingestar({ tipo: "chasep_interno", titulo: "CHASEP interno" });
    avisos = 0;
    expect(await recordarPortal(env, min(60))).toEqual([]);
    expect(avisos).toBe(0);
  });

  it("en silencio no suena, y ese recordatorio no sale después", async () => {
    await env.DB.prepare("UPDATE config SET valor = '{\"activo\":true,\"inicio\":\"10:00\",\"fin\":\"11:00\"}' WHERE clave = 'silencio'").run();
    expect(await recordarPortal(env, min(60))).toEqual([]);
    expect(await recordarPortal(env, min(100))).toEqual([]);
    expect(avisos).toBe(0);
    expect(await recordarPortal(env, min(180))).toEqual([id]);
    expect(avisos).toBe(1);
  });

  it("con el aviso del tipo apagado, no recuerda", async () => {
    const c = await (await pedir("/config", { headers: auth })).json<Config>();
    const tipos = c.tipos.map((t) => (t.id === "portal" ? { ...t, aviso: false } : t));
    const r = await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ...c, tipos }) });
    expect(r.status).toBe(200);
    expect(await recordarPortal(env, min(60))).toEqual([]);
    expect(avisos).toBe(0);
  });

  it("el cron lo corre", async () => {
    // El mismo disparo revisa las faltas de otros reportes: aquí solo cuenta lo que anotó de esta tarjeta.
    await alCron(env, min(60));
    const f = await env.DB.prepare("SELECT recordatorios FROM cards WHERE id = ?").bind(id).first<{ recordatorios: number }>();
    expect(f?.recordatorios).toBe(1);
  });
});
