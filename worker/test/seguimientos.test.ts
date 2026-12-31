import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";

const DIA = 86_400_000;
let auth: Record<string, string>;
const pedir = (ruta: string, init: RequestInit & { cuerpo?: unknown } = {}, E: Cloudflare.Env = env) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, {
    ...init,
    headers: { ...auth, ...(init.cuerpo !== undefined ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
    ...(init.cuerpo !== undefined ? { body: JSON.stringify(init.cuerpo) } : {}),
  }, E));

type Seg = { id: number; texto: string; creado: string; activo: number; vence: string; termino: string | null; motivo_fin: string | null; estado: string; historial: { mensaje: string; titulo: string; final: number }[] };
const lista = async (E: Cloudflare.Env = env) => ((await (await pedir("/seguimientos", {}, E)).json()) as { seguimientos: Seg[] }).seguimientos;
const crear = async (texto: string) => pedir("/seguimientos", { method: "POST", cuerpo: { texto } });

export async function limpiarSeguimientos() {
  await env.DB.batch(["seguimientos", "seguimiento_correos"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

beforeEach(async () => {
  await limpiarSeguimientos();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("rutas", () => {
  it("sin sesión, 401", async () => {
    const r = await app.request("https://worker.prueba/seguimientos", {}, env);
    expect(r.status).toBe(401);
  });

  it("texto de 2 o de 201 caracteres, 400", async () => {
    expect((await crear("ab")).status).toBe(400);
    expect((await crear("x".repeat(201))).status).toBe(400);
  });

  it("crea uno: siguiendo y vence a los 30 días", async () => {
    const r = await crear("  Pedido de la tienda: envío y entrega  ");
    expect(r.status).toBe(201);
    const { id } = (await r.json()) as { id: number };
    const [s] = await lista();
    expect(s).toMatchObject({ id, texto: "Pedido de la tienda: envío y entrega", activo: 1, estado: "siguiendo", historial: [] });
    expect(Date.parse(s.vence) - Date.parse(s.creado)).toBe(30 * DIA);
  });

  it("el 21.º activo da 409 limite; uno apagado no cuenta", async () => {
    for (let i = 0; i < 20; i++) expect((await crear(`Seguimiento ${i}`)).status).toBe(201);
    expect((await crear("Uno más")).status).toBe(409);
    const id = (await lista())[0].id;
    expect((await pedir(`/seguimientos/${id}`, { method: "PATCH", cuerpo: { activo: false } })).status).toBe(200);
    expect((await crear("Ahora sí")).status).toBe(201);
  });

  it("apagar y volver a seguir", async () => {
    const { id } = (await (await crear("Pedido de la tienda")).json()) as { id: number };
    await pedir(`/seguimientos/${id}`, { method: "PATCH", cuerpo: { activo: false } });
    expect((await lista())[0].estado).toBe("apagado");
    await env.DB.prepare("UPDATE seguimientos SET vence = ?, termino = ?, motivo_fin = 'Venció' WHERE id = ?").bind(new Date(Date.now() - DIA).toISOString(), new Date().toISOString(), id).run();
    expect((await pedir(`/seguimientos/${id}`, { method: "PATCH", cuerpo: { activo: true } })).status).toBe(200);
    const [s] = await lista();
    expect(s).toMatchObject({ estado: "siguiendo", termino: null, motivo_fin: null });
    expect(Date.parse(s.vence)).toBeGreaterThan(Date.now() + 29 * DIA);
  });

  it("PATCH con datos malos 400 y a uno que no existe 404", async () => {
    const { id } = (await (await crear("Pedido de la tienda")).json()) as { id: number };
    expect((await pedir(`/seguimientos/${id}`, { method: "PATCH", cuerpo: { activo: "no" } })).status).toBe(400);
    expect((await pedir("/seguimientos/9999", { method: "PATCH", cuerpo: { activo: false } })).status).toBe(404);
  });

  it("DELETE quita el seguimiento y su historial", async () => {
    const { id } = (await (await crear("Pedido de la tienda")).json()) as { id: number };
    await env.DB.prepare("INSERT INTO seguimiento_correos (mensaje, cuenta, recibido, revisado, intentos, seguimiento_id, titulo, que_paso) VALUES ('m1', 'gmail', ?, ?, 1, ?, 'Va en camino', 'Salió hoy')")
      .bind(new Date().toISOString(), new Date().toISOString(), id).run();
    expect((await lista())[0].historial).toMatchObject([{ mensaje: "m1", titulo: "Va en camino" }]);
    expect((await pedir(`/seguimientos/${id}`, { method: "DELETE" })).status).toBe(200);
    expect(await lista()).toEqual([]);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM seguimiento_correos WHERE seguimiento_id = ?").bind(id).first("n")).toBe(0);
    expect((await pedir("/seguimientos/9999", { method: "DELETE" })).status).toBe(404);
  });

  it("uno con vence pasado sale vencio; activos primero", async () => {
    const a = ((await (await crear("Primero")).json()) as { id: number }).id;
    const b = ((await (await crear("Segundo")).json()) as { id: number }).id;
    await env.DB.prepare("UPDATE seguimientos SET vence = ? WHERE id = ?").bind(new Date(Date.now() - DIA).toISOString(), a).run();
    await pedir(`/seguimientos/${b}`, { method: "PATCH", cuerpo: { activo: false } });
    const c = ((await (await crear("Tercero")).json()) as { id: number }).id;
    const l = await lista();
    expect(l.map((s) => s.id)).toEqual([c, a, b]);
    expect(l.map((s) => s.estado)).toEqual(["siguiendo", "vencio", "apagado"]);
  });
});
