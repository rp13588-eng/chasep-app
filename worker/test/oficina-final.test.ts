// Hallazgos de la revisión final de la rama (14-dic-2026). Datos inventados.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revisarOficina } from "../src/oficina/avisos";
import { fechasDeId } from "../src/oficina/calculo";
import { conToken, sesionDePrueba } from "./ayudas";
import { altaOficina, catalogoMaqueta, conOficina, espiarPush, limpiarOficina, pedirO, silencioAlex } from "./oficina-ayudas";

const cdmx = (dia: string, hora: number, min = 0) => Date.parse(`${dia}T00:00:00Z`) + (hora + 6) * 3_600_000 + min * 60_000;
const ajustar = (sql: string) => env.DB.prepare(`UPDATE oficina_ajustes SET ${sql} WHERE id = 1`).run();
const n = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
const distribuidor = () => env.DB.prepare("INSERT INTO oficina_distribuidores (numero, nombre, renta, alta) VALUES ('90001', 'Dist Prueba', 300000, '2024-01-01')").run();

let alex: Record<string, string>;
beforeEach(async () => {
  await limpiarOficina();
  await silencioAlex(false);
  alex = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("rentas y fin del ensayo", () => {
  it("apagar el ensayo el 1-ene no cobra recargo por diciembre aunque alguien abra diciembre después", async () => {
    await espiarPush();
    await ajustar("ensayo = 1");
    await distribuidor();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(cdmx("2026-12-20", 12));
    let h = conOficina((await altaOficina()).token);
    await pedirO("/oficina/distribuidores/mes/2026-12", { headers: h }); // rentas de ensayo
    vi.setSystemTime(cdmx("2027-01-01", 7));
    alex = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
    expect((await pedirO("/oficina/admin/ajustes", { method: "PUT", headers: alex, body: JSON.stringify({ ensayo: false }) })).status).toBe(200);
    h = conOficina((await altaOficina("135792")).token);
    await pedirO("/oficina/distribuidores/mes/2026-12", { headers: h }); // ella (o la vista de Alejandro) mira diciembre
    await revisarOficina(env, cdmx("2027-01-01", 9, 10));
    expect(await n("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'recargo'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_cargos WHERE mes = '2026-12'")).toBe(0);
  });

  it("el cron crea la renta del mes aunque nadie la abra, y el día 1 pone su recargo", async () => {
    await espiarPush();
    await ajustar("ensayo = 0");
    await distribuidor();
    await revisarOficina(env, cdmx("2026-11-15", 10));
    expect(await n("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'renta' AND mes = '2026-11'")).toBe(1);
    await revisarOficina(env, cdmx("2026-12-01", 9, 10));
    expect(await n("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'recargo' AND mes_origen = '2026-11'")).toBe(1);
  });
});

describe("quincena enviada o aprobada queda como se mandó", () => {
  it("una baja con fecha pasada o un sueldo nuevo no cambian lo que Alejandro revisa ni lo aprobado", async () => {
    await espiarPush();
    await ajustar("ensayo = 0");
    const h = conOficina((await altaOficina()).token);
    const ids = await catalogoMaqueta();
    const Q = "2026-12-1";
    const ver = async () => (await (await pedirO(`/oficina/admin/quincenas/${Q}`, { headers: alex })).json()) as any;
    expect((await pedirO(`/oficina/quincenas/${Q}/enviar`, { method: "POST", headers: h })).status).toBe(200);
    const antes = await ver();
    const total = antes.quincena?.totales?.total ?? antes.totales?.total;
    await env.DB.prepare("INSERT INTO oficina_sueldos (persona_id, desde, mensual) VALUES (?, '2026-12-01', 9900000)").bind(ids.Oscar).run();
    const enviada = await ver();
    expect(enviada.quincena?.totales?.total ?? enviada.totales?.total).toBe(total);
    await pedirO(`/oficina/admin/quincenas/${Q}/aprobar`, { method: "POST", headers: alex, body: "{}" });
    await env.DB.prepare("UPDATE oficina_personas SET baja = '2026-11-30' WHERE id = ?").bind(ids.Laura).run();
    const aprobada = await ver();
    const q = aprobada.quincena ?? aprobada;
    expect(q.estado).toBe("aprobada");
    expect(q.totales.total).toBe(total);
    expect(q.nomina.some((p: { nombre: string }) => p.nombre === "Laura")).toBe(true);
  });
});

describe("carga del histórico", () => {
  it("una quincena vacía, creada solo por abrir la app, no bloquea la carga", async () => {
    await ajustar("ensayo = 0");
    const h = conOficina((await altaOficina()).token);
    expect((await pedirO("/oficina/inicio", { headers: h })).status).toBe(200);
    const r = await pedirO("/ingest/oficina/cargar", {
      method: "POST",
      headers: conToken({ "Content-Type": "application/json" }),
      body: JSON.stringify({ personas: [], conceptos: [], quincenas: [{ id: "2026-11-2", totales: { sueldos: 100, fijos: 0, variables: 0, caja: 0, imss: 0, impuestos: 0, honorarios: 0 }, gastos: [] }] }),
    });
    expect(r.status).toBe(200);
  });
});

describe("push que falla", () => {
  it("si el push del aviso de 5 días no llega, el siguiente disparo lo intenta otra vez", async () => {
    const push = await espiarPush();
    await ajustar("ensayo = 0, correo_activo = 0");
    const f = fechasDeId("2026-12-2", 3, 5);
    vi.mocked(globalThis.fetch).mockImplementationOnce(async () => new Response(null, { status: 500 }));
    await revisarOficina(env, cdmx(f.aviso, 9, 10));
    await revisarOficina(env, cdmx(f.aviso, 9, 20));
    expect(push.llamadas.filter((l) => l.a === "ella")).toHaveLength(1);
  });
});
