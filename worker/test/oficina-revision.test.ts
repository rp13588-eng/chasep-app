import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sesionDePrueba } from "./ayudas";
import { altaOficina, catalogoMaqueta, conOficina, espiarPush, limpiarOficina, pedirO } from "./oficina-ayudas";

let h: Record<string, string>;
let alex: Record<string, string>;
let ids: Record<string, number>;
const Q = "2026-12-2";
const QA = "2026-12-1";
const post = (ruta: string, cuerpo: unknown, hh = alex) => pedirO(ruta, { method: "POST", headers: hh, body: JSON.stringify(cuerpo) });
const put = (ruta: string, cuerpo: unknown, hh = alex) => pedirO(ruta, { method: "PUT", headers: hh, body: JSON.stringify(cuerpo) });
const json = async (r: Response | Promise<Response>) => (await (await r).json()) as any;

async function llenarYEnviar(id: string, luz: number) {
  for (const k of ["Luz", "IMSS", "Impuestos", "Honorarios"]) await put(`/oficina/quincenas/${id}/gastos/${ids[k]}`, { monto: k === "Luz" ? luz : 100000, nota: k === "Luz" ? "subió por el clima" : null }, h);
  const r = await post(`/oficina/quincenas/${id}/enviar`, {}, h);
  if (r.status !== 200) throw new Error(`enviar ${id}: ${r.status} ${JSON.stringify(await r.json())}`);
}

beforeEach(async () => {
  await limpiarOficina();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-27T18:00:00Z"));
  h = conOficina((await altaOficina()).token);
  alex = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
  ids = await catalogoMaqueta();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("resumen y comparación", () => {
  it("da la quincena enviada con totales, cambios contra la anterior y cobros", async () => {
    await llenarYEnviar(QA, 200000);
    await post(`/oficina/admin/quincenas/${QA}/aprobar`, {});
    await llenarYEnviar(Q, 400000);
    const r = await json(pedirO("/oficina/admin/resumen", { headers: alex }));
    expect(r.quincena.id).toBe(Q);
    expect(r.quincena.estado).toBe("enviada");
    expect(r.quincena.totales.total).toBeGreaterThan(0);
    const fijos = r.cambios.totales.find((t: any) => t.clave === "fijos");
    expect(fijos).toMatchObject({ actual: 3150000, anterior: 0, dif: 3150000 });
    expect(r.cambios.altas.map((p: any) => p.nombre)).toEqual(["Pablo"]);
    expect(r.cambios.bajas).toEqual([]);
    expect(r.cambios.variaciones.map((v: any) => v.nombre)).toEqual([]);
    expect(r.cobros).toMatchObject({ mes: "2026-12", cobrado: 0, por_cobrar: 0 });
    expect((await pedirO("/oficina/admin/resumen", { headers: h })).status).toBe(401);
  });
  it("sin quincenas responde quincena null", async () => {
    expect((await json(pedirO("/oficina/admin/resumen", { headers: alex }))).quincena).toBeNull();
  });
});

describe("aprobar y pedir ajuste", () => {
  it("aprobar pone aprobada y su hora; una aprobada ya no se edita", async () => {
    await llenarYEnviar(Q, 300000);
    expect((await post(`/oficina/admin/quincenas/${Q}/aprobar`, {})).status).toBe(200);
    const f = await env.DB.prepare("SELECT estado, aprobada_en FROM oficina_quincenas WHERE id = ?").bind(Q).first<any>();
    expect(f.estado).toBe("aprobada");
    expect(f.aprobada_en).toBeTruthy();
    expect((await post(`/oficina/admin/quincenas/${Q}/aprobar`, {})).status).toBe(409);
    expect((await put(`/oficina/quincenas/${Q}/gastos/${ids.Luz}`, { monto: 1 }, h)).status).toBe(409);
  });
  it("ajuste pide nota, pasa a ajustes, guarda el pedido y avisa a ella", async () => {
    await llenarYEnviar(Q, 300000);
    const push = await espiarPush();
    expect((await post(`/oficina/admin/quincenas/${Q}/ajuste`, { linea: "Luz", nota: " " })).status).toBe(400);
    expect((await post(`/oficina/admin/quincenas/${Q}/ajuste`, { linea: "Luz", nota: "¿Por qué subió tanto?" })).status).toBe(200);
    expect(await env.DB.prepare("SELECT estado FROM oficina_quincenas WHERE id = ?").bind(Q).first("estado")).toBe("ajustes");
    expect(push.llamadas.filter((l) => l.a === "ella")).toHaveLength(1);
    const inicio = await json(pedirO("/oficina/inicio", { headers: h }));
    expect(inicio.pedidos).toMatchObject([{ linea: "Luz", nota: "¿Por qué subió tanto?" }]);
    // Al volver a enviarla, el pedido queda resuelto.
    await post(`/oficina/quincenas/${Q}/enviar`, {}, h);
    expect((await json(pedirO("/oficina/inicio", { headers: h }))).pedidos).toEqual([]);
    expect((await post(`/oficina/admin/quincenas/2026-12-1/ajuste`, { nota: "x" })).status).toBe(409);
  });
});

describe("ajustes", () => {
  it("lee y guarda; valida correo, días y nombre", async () => {
    const a = await json(pedirO("/oficina/admin/ajustes", { headers: alex }));
    expect(a).toMatchObject({ nombre: "Boulevares", dias_limite: 3, dias_aviso: 5, ensayo: false, correo_activo: true });
    for (const malo of [{ admin_correo: "a@b.test, c@d.test" }, { admin_correo: "sin-arroba" }, { dias_limite: 0 }, { dias_limite: 5 }, { dias_aviso: 3 }, { nombre: "" }, { nombre: "x".repeat(41) }, { correo_activo: "si" }]) {
      expect((await put("/oficina/admin/ajustes", malo)).status, JSON.stringify(malo)).toBe(400);
    }
    expect((await put("/oficina/admin/ajustes", { nombre: "Boulevares Norte", admin_correo: "", dias_limite: 2, correo_activo: false })).status).toBe(200);
    expect(await json(pedirO("/oficina/admin/ajustes", { headers: alex }))).toMatchObject({ nombre: "Boulevares Norte", admin_correo: "", dias_limite: 2, correo_activo: false });
    expect((await put("/oficina/admin/ajustes", { nombre: "x" }, h)).status).toBe(401);
  });
  it("apagar el ensayo borra las quincenas, cargos y pagos de ensayo, y nada más", async () => {
    await put("/oficina/admin/ajustes", { ensayo: true });
    await post(`/oficina/quincenas/${Q}/nomina`, { persona_id: ids.Laura, tipo: "bono", monto: 50000 }, h);
    await post(`/oficina/quincenas/${Q}/caja`, { tipo: "deposito", concepto: "Reposición", monto: 300000 }, h);
    const d = (await json(post("/oficina/distribuidores", { numero: "40218", nombre: "Dist", renta: 700000, alta: "2026-01-01" }, h))).distribuidor.id;
    await pedirO("/oficina/distribuidores/mes/2026-12", { headers: h });
    await post("/oficina/pagos", { distribuidor_id: d, monto: 700000, forma: "efectivo" }, h);
    expect((await put("/oficina/admin/ajustes", { ensayo: false })).status).toBe(200);
    for (const t of ["oficina_quincenas", "oficina_nomina", "oficina_caja", "oficina_cargos", "oficina_pagos"]) {
      expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first("n"), t).toBe(0);
    }
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_personas").first("n")).toBe(7);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_distribuidores").first("n")).toBe(1);
  });
});

describe("equipos", () => {
  it("código para equipo nuevo y lista sin hashes", async () => {
    const c = await json(post("/oficina/admin/codigo", {}));
    expect(c.codigo).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    const e = await json(pedirO("/oficina/admin/equipos", { headers: alex }));
    expect(e.equipos).toHaveLength(1);
    expect(JSON.stringify(e)).not.toMatch(/hash|pin_sal|secreto/);
  });
});
