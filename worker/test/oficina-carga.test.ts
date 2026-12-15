import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { conToken } from "./ayudas";
import { limpiarOficina, pedirO } from "./oficina-ayudas";

// Datos inventados: el histórico real vive fuera del repo (~/chasep-app/estado/oficina-historico.json).
const HISTORICO = {
  personas: [
    { nombre: "Ana Prueba", alta: "2024-03-01", sueldos: [{ desde: "2024-03-01", mensual: 1000000 }, { desde: "2026-07-01", mensual: 1100000 }] },
    { nombre: "Beto Prueba", alta: "2025-01-15", baja: "2026-09-30", sueldos: [{ desde: "2025-01-15", mensual: 900000 }] },
  ],
  conceptos: [
    { nombre: "Renta de la oficina", bloque: "fijo", monto_fijo: 2800000, quincena: 2, alta: "2024-01-01" },
    { nombre: "Luz", bloque: "variable", alta: "2024-01-01" },
    { nombre: "IMSS", bloque: "imss", alta: "2024-01-01" },
  ],
  quincenas: [
    {
      id: "2026-11-1",
      totales: { sueldos: 1000000, fijos: 0, variables: 185000, caja: 0, imss: 1800000, impuestos: 0, honorarios: 0 },
      gastos: [{ concepto: "Luz", monto: 185000 }, { concepto: "IMSS", monto: 1800000 }],
    },
    {
      id: "2026-11-2",
      totales: { sueldos: 1000000, fijos: 2800000, variables: 0, caja: 300000, imss: 0, impuestos: 1250000, honorarios: 800000 },
      gastos: [{ concepto: "Renta de la oficina", monto: 2800000, nota: "Noviembre" }],
    },
  ],
};

const cargar = (cuerpo: unknown) =>
  pedirO("/ingest/oficina/cargar", { method: "POST", headers: conToken({ "Content-Type": "application/json" }), body: JSON.stringify(cuerpo) });

const contar = async (tabla: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).first<{ n: number }>())!.n;

describe("POST /ingest/oficina/cargar", () => {
  beforeEach(limpiarOficina);

  it("crea personas, sueldos, conceptos y quincenas aprobadas con su totales_json", async () => {
    const r = await cargar(HISTORICO);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ personas: 2, sueldos: 3, conceptos: 3, quincenas: 2, gastos: 3 });
    const beto = await env.DB.prepare("SELECT alta, baja FROM oficina_personas WHERE nombre = 'Beto Prueba'").first();
    expect(beto).toEqual({ alta: "2025-01-15", baja: "2026-09-30" });
    const q = await env.DB.prepare("SELECT estado, cargada, ensayo, pago, aprobada_en, totales_json FROM oficina_quincenas WHERE id = '2026-11-2'").first<Record<string, unknown>>();
    expect(q).toMatchObject({ estado: "aprobada", cargada: 1, ensayo: 0, pago: "2026-11-30" });
    expect(JSON.parse(q!.totales_json as string)).toEqual({ sueldos: 1000000, fijos: 2800000, variables: 0, caja: 300000, imss: 0, impuestos: 1250000, honorarios: 800000, total: 6150000 });
    const g = await env.DB.prepare("SELECT g.monto, g.nota FROM oficina_gastos g JOIN oficina_conceptos c ON c.id = g.concepto_id WHERE g.quincena_id = '2026-11-2' AND c.nombre = 'Renta de la oficina'").first();
    expect(g).toEqual({ monto: 2800000, nota: "Noviembre" });
  });

  it("una segunda carga igual no duplica nada", async () => {
    await cargar(HISTORICO);
    const r = await cargar(HISTORICO);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ personas: 0, sueldos: 0, conceptos: 0, quincenas: 2, gastos: 3 });
    expect([await contar("oficina_personas"), await contar("oficina_sueldos"), await contar("oficina_conceptos"), await contar("oficina_quincenas"), await contar("oficina_gastos")]).toEqual([2, 3, 3, 2, 3]);
  });

  it("con una quincena real ya capturada (no ensayo, no cargada) responde 409 y no carga", async () => {
    await env.DB.prepare("INSERT INTO oficina_quincenas (id, inicio, fin, pago, limite, aviso, estado, ensayo, cargada) VALUES ('2027-01-1', '2027-01-01', '2027-01-15', '2027-01-15', '2027-01-12', '2027-01-10', 'borrador', 0, 0)").run();
    await env.DB.prepare("INSERT INTO oficina_caja (quincena_id, tipo, concepto, monto, fecha) VALUES ('2027-01-1', 'gasto', 'Papel', 5000, '2027-01-03')").run();
    const r = await cargar(HISTORICO);
    expect(r.status).toBe(409);
    expect(await contar("oficina_personas")).toBe(0);
  });

  it("si choca con una quincena de ensayo, responde 409 con su id", async () => {
    await env.DB.prepare("INSERT INTO oficina_quincenas (id, inicio, fin, pago, limite, aviso, estado, ensayo, cargada) VALUES ('2026-11-2', '2026-11-16', '2026-11-30', '2026-11-30', '2026-11-27', '2026-11-25', 'borrador', 1, 0)").run();
    const r = await cargar(HISTORICO);
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ choca: ["2026-11-2"] });
  });

  it("rechaza datos mal formados y sin token", async () => {
    expect((await cargar({ ...HISTORICO, quincenas: [{ id: "2026-13-1", totales: HISTORICO.quincenas[0].totales }] })).status).toBe(400);
    expect((await cargar({ ...HISTORICO, conceptos: [{ nombre: "Agua", bloque: "otro", alta: "2024-01-01" }] })).status).toBe(400);
    expect((await cargar({ ...HISTORICO, quincenas: [{ ...HISTORICO.quincenas[0], gastos: [{ concepto: "No existe", monto: 1 }] }] })).status).toBe(400);
    expect((await cargar({ ...HISTORICO, personas: [{ nombre: "X", alta: "2026-02-29", sueldos: [] }] })).status).toBe(400);
    const sin = await pedirO("/ingest/oficina/cargar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(HISTORICO) });
    expect(sin.status).toBe(401);
    expect(await contar("oficina_personas")).toBe(0);
  });
});
