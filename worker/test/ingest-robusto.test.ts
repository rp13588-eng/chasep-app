import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ingestar, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

afterEach(() => vi.restoreAllMocks());

describe("una falla después de guardar la tarjeta", () => {
  it("no se come el aviso de tarjeta nueva (la página de Vanessa falla, el aviso sale)", async () => {
    const token = await sesionDePrueba();
    await pedir("/subscribe", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(await suscripcionDePrueba()),
    });
    // Sin silencio: la prueba usa el reloj de verdad y de noche (22:00–7:00) el aviso quedaría pendiente.
    const auth = { Authorization: `Bearer ${token}` };
    const config = await (await pedir("/config", { headers: auth })).json<Record<string, unknown>>();
    const sinSilencio = { ...config, silencio: { activo: false, inicio: "22:00", fin: "07:00" } };
    expect((await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(sinSilencio) })).status).toBe(200);
    const llamadas: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (e) => {
      llamadas.push(new Request(e as RequestInfo).url);
      return new Response(null, { status: 201 });
    });
    // Sin la tabla, asegurarToken truena (solo en este archivo: cada archivo tiene su propia D1).
    await env.DB.prepare("DROP TABLE confirmaciones").run();
    const r = await ingestar({ tipo: "quincena", titulo: "Quincena", confirmacion: true });
    expect(r.status).toBe(201);
    expect(llamadas).toHaveLength(1);
  });
});
