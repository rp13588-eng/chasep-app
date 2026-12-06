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
