import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { ponerRecargos } from "../src/oficina/distribuidores";
import { sesionDePrueba } from "./ayudas";
import { altaOficina, conOficina, limpiarOficina, pedirO } from "./oficina-ayudas";

let h: Record<string, string>;
let alex: Record<string, string>;
let d: Record<string, number>;
const post = (ruta: string, cuerpo: unknown, hh = h) => pedirO(ruta, { method: "POST", headers: hh, body: JSON.stringify(cuerpo) });
const mes = async (m: string) => (await (await pedirO(`/oficina/distribuidores/mes/${m}`, { headers: h })).json()) as any;

beforeEach(async () => {
  await limpiarOficina();
  h = conOficina((await altaOficina()).token);
  alex = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
  d = {};
  for (const [numero, renta, alta] of [["40218", 700000, "2026-01-01"], ["51190", 700000, "2026-01-01"], ["38804", 600000, "2026-01-01"], ["99999", 500000, "2027-02-01"]] as const) {
    const r = (await (await post("/oficina/distribuidores", { numero, nombre: `Dist ${numero}`, renta, alta })).json()) as any;
    d[numero] = r.distribuidor.id;
  }
});

describe("rentas del mes", () => {
  it("se generan una vez por distribuidor activo", async () => {
    await mes("2026-12");
    const m = await mes("2026-12");
    expect(m.distribuidores).toHaveLength(3);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'renta'").first("n")).toBe(3);
    expect(m.vence).toBe("2026-12-31");
    expect(m.por_cobrar).toBe(2000000);
    expect(m.distribuidores.every((x: any) => x.estado === "pendiente")).toBe(true);
  });
  it("pago completo, parcial y sobrante", async () => {
    await mes("2026-12");
    expect((await post("/oficina/pagos", { distribuidor_id: d["40218"], monto: 700000, fecha: "2026-12-05", forma: "transferencia" })).status).toBe(201);
    await post("/oficina/pagos", { distribuidor_id: d["51190"], monto: 400000, fecha: "2026-12-06", forma: "efectivo" });
    await post("/oficina/pagos", { distribuidor_id: d["38804"], monto: 800000, fecha: "2026-12-07", forma: "deposito", referencia: "ABC" });
    const m = await mes("2026-12");
    const por = Object.fromEntries(m.distribuidores.map((x: any) => [x.numero, x]));
    expect(por["40218"]).toMatchObject({ estado: "pagado", saldo: 0 });
    expect(por["51190"]).toMatchObject({ estado: "parcial", saldo: 300000 });
    expect(por["38804"]).toMatchObject({ estado: "pagado", saldo: 0, a_favor: 200000 });
    expect(m.cobrado).toBe(1900000);
    expect(m.por_cobrar).toBe(300000);
    // El sobrante paga la renta del mes siguiente.
    const ene = await mes("2027-01");
    expect(Object.fromEntries(ene.distribuidores.map((x: any) => [x.numero, x.saldo]))["38804"]).toBe(400000);
  });
  it("valida pagos y multas", async () => {
    expect((await post("/oficina/pagos", { distribuidor_id: d["40218"], monto: 0, forma: "efectivo" })).status).toBe(400);
    expect((await post("/oficina/pagos", { distribuidor_id: d["40218"], monto: 100, forma: "cheque" })).status).toBe(400);
    expect((await post("/oficina/pagos", { distribuidor_id: 9999, monto: 100, forma: "efectivo" })).status).toBe(400);
    expect((await post("/oficina/multas", { distribuidor_id: d["40218"], monto: 50000, motivo: "" })).status).toBe(400);
    expect((await post("/oficina/multas", { distribuidor_id: d["40218"], monto: 50000, motivo: "Llaves del salón", mes: "2026-12" })).status).toBe(201);
    expect((await post("/oficina/multas", { distribuidor_id: d["40218"], monto: 50000, motivo: "Otra", mes: "2026-12" })).status).toBe(201);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'multa'").first("n")).toBe(2);
  });
});

describe("recargos", () => {
  it("uno de $2,500 por renta atrasada, aunque se corra dos veces", async () => {
    await mes("2026-11");
    await post("/oficina/pagos", { distribuidor_id: d["40218"], monto: 700000, fecha: "2026-11-20", forma: "efectivo" });
    const nuevos = await ponerRecargos(env.DB, "2026-12");
    expect(nuevos.map((r) => [r.numero, r.monto, r.mes_origen])).toEqual([["51190", 250000, "2026-11"], ["38804", 250000, "2026-11"]]);
    expect(await ponerRecargos(env.DB, "2026-12")).toEqual([]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'recargo'").first("n")).toBe(2);
    const m = await mes("2026-12");
    expect(Object.fromEntries(m.distribuidores.map((x: any) => [x.numero, x.estado]))["51190"]).toBe("vencido");
  });
  it("quitar un recargo espera a Alejandro; rechazado vuelve a contar", async () => {
    await mes("2026-11");
    await ponerRecargos(env.DB, "2026-12");
    const rec = await env.DB.prepare("SELECT id FROM oficina_cargos WHERE tipo = 'recargo' AND distribuidor_id = ?").bind(d["51190"]).first<{ id: number }>();
    const renta = await env.DB.prepare("SELECT id FROM oficina_cargos WHERE tipo = 'renta' LIMIT 1").first<{ id: number }>();
    expect((await post(`/oficina/cargos/${renta!.id}/quitar`, { motivo: "x" })).status).toBe(400);
    expect((await post(`/oficina/cargos/${rec!.id}/quitar`, { motivo: "Pagó el 30, se registró tarde" })).status).toBe(200);
    let m = await mes("2026-12");
    expect(m.por_cobrar).toBe(2000000 + 2000000 + 750000);
    const pend = (await (await pedirO("/oficina/admin/quitar-pendientes", { headers: alex })).json()) as any;
    expect(pend.cargos).toHaveLength(1);
    expect(pend.cargos[0]).toMatchObject({ id: rec!.id, numero: "51190", motivo_quitar: "Pagó el 30, se registró tarde" });
    expect((await post(`/oficina/admin/cargos/${rec!.id}/quitar`, { aprobar: false }, alex)).status).toBe(200);
    expect(await env.DB.prepare("SELECT estado FROM oficina_cargos WHERE id = ?").bind(rec!.id).first("estado")).toBe("activo");
    await post(`/oficina/cargos/${rec!.id}/quitar`, { motivo: "otra vez" });
    expect((await post(`/oficina/admin/cargos/${rec!.id}/quitar`, { aprobar: true }, alex)).status).toBe(200);
    m = await mes("2026-12");
    expect(m.por_cobrar).toBe(2000000 + 2000000 + 500000);
    expect((await pedirO("/oficina/admin/quitar-pendientes", { headers: h })).status).toBe(401);
  });
});
