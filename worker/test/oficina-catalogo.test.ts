import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { altaOficina, conOficina, limpiarOficina, pedirO } from "./oficina-ayudas";

let h: Record<string, string>;
const post = (ruta: string, cuerpo: unknown) => pedirO(ruta, { method: "POST", headers: h, body: JSON.stringify(cuerpo) });
const patch = (ruta: string, cuerpo: unknown) => pedirO(ruta, { method: "PATCH", headers: h, body: JSON.stringify(cuerpo) });
const catalogo = async () => (await (await pedirO("/oficina/catalogo", { headers: h })).json()) as { personas: any[]; conceptos: any[]; distribuidores: any[] };

beforeEach(async () => {
  await limpiarOficina();
  h = conOficina((await altaOficina()).token);
});

describe("personas", () => {
  it("alta con sueldo mensual; cambio de sueldo guarda historial; baja no borra", async () => {
    const r = await post("/oficina/personas", { nombre: "Persona Uno", mensual: 1400000, alta: "2024-03-01" });
    expect(r.status).toBe(201);
    const { persona } = (await r.json()) as { persona: { id: number } };
    let c = await catalogo();
    expect(c.personas).toMatchObject([{ id: persona.id, nombre: "Persona Uno", mensual: 1400000, alta: "2024-03-01", baja: null }]);

    expect((await patch(`/oficina/personas/${persona.id}`, { mensual: 1500000, desde: "2027-01-01" })).status).toBe(200);
    const { results } = await env.DB.prepare("SELECT desde, mensual FROM oficina_sueldos WHERE persona_id = ? ORDER BY desde").bind(persona.id).all();
    expect(results).toEqual([{ desde: "2024-03-01", mensual: 1400000 }, { desde: "2027-01-01", mensual: 1500000 }]);

    expect((await patch(`/oficina/personas/${persona.id}`, { baja: "2026-12-20" })).status).toBe(200);
    c = await catalogo();
    expect(c.personas[0].baja).toBe("2026-12-20");
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_personas").first("n")).toBe(1);
  });
  it("rechaza datos malos", async () => {
    expect((await post("/oficina/personas", { nombre: "", mensual: 100, alta: "2026-01-01" })).status).toBe(400);
    expect((await post("/oficina/personas", { nombre: "x".repeat(81), mensual: 100, alta: "2026-01-01" })).status).toBe(400);
    expect((await post("/oficina/personas", { nombre: "A", mensual: -1, alta: "2026-01-01" })).status).toBe(400);
    expect((await post("/oficina/personas", { nombre: "A", mensual: 1.5, alta: "2026-01-01" })).status).toBe(400);
    expect((await post("/oficina/personas", { nombre: "A", mensual: 100, alta: "2026-02-30" })).status).toBe(400);
    expect((await patch("/oficina/personas/999", { baja: "2026-12-20" })).status).toBe(404);
  });
});

describe("conceptos", () => {
  it("fijo necesita monto y quincena; bloque debe existir", async () => {
    expect((await post("/oficina/conceptos", { nombre: "Renta", bloque: "fijo", monto_fijo: 2800000, quincena: 2 })).status).toBe(201);
    expect((await post("/oficina/conceptos", { nombre: "Luz", bloque: "variable" })).status).toBe(201);
    expect((await post("/oficina/conceptos", { nombre: "IMSS", bloque: "imss" })).status).toBe(201);
    expect((await post("/oficina/conceptos", { nombre: "Mantenimiento", bloque: "fijo" })).status).toBe(400);
    expect((await post("/oficina/conceptos", { nombre: "Otro", bloque: "dorado" })).status).toBe(400);
    const c = await catalogo();
    expect(c.conceptos.map((x) => [x.nombre, x.bloque])).toEqual([["Renta", "fijo"], ["Luz", "variable"], ["IMSS", "imss"]]);
    const renta = c.conceptos[0];
    expect((await patch(`/oficina/conceptos/${renta.id}`, { monto_fijo: 3000000 })).status).toBe(200);
    expect((await patch(`/oficina/conceptos/${renta.id}`, { baja: "2026-12-31" })).status).toBe(200);
    expect((await catalogo()).conceptos[0]).toMatchObject({ monto_fijo: 3000000, baja: "2026-12-31" });
  });
});

describe("distribuidores", () => {
  it("número único entre activos; baja libera el número", async () => {
    const r = await post("/oficina/distribuidores", { numero: "40218", nombre: "Dist. Uno", renta: 700000 });
    expect(r.status).toBe(201);
    expect((await post("/oficina/distribuidores", { numero: "40218", nombre: "Otro", renta: 1 })).status).toBe(409);
    const { distribuidor } = (await r.json()) as { distribuidor: { id: number } };
    expect((await patch(`/oficina/distribuidores/${distribuidor.id}`, { renta: 750000 })).status).toBe(200);
    expect((await patch(`/oficina/distribuidores/${distribuidor.id}`, { baja: "2026-12-31" })).status).toBe(200);
    expect((await post("/oficina/distribuidores", { numero: "40218", nombre: "Nuevo", renta: 600000 })).status).toBe(201);
    expect((await catalogo()).distribuidores.map((d) => [d.numero, d.renta, d.baja])).toEqual([["40218", 750000, "2026-12-31"], ["40218", 600000, null]]);
  });
  it("sin sesión de oficina, 401", async () => {
    expect((await pedirO("/oficina/catalogo")).status).toBe(401);
  });
});
