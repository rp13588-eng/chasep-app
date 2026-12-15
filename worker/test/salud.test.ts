import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { app } from "../src/index";

describe("Worker base", () => {
  it("GET /salud responde ok", async () => {
    const r = await app.request("/salud", {}, env);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });

  it("CORS permite el origen de la app", async () => {
    const r = await app.request(
      "/cards",
      {
        method: "OPTIONS",
        headers: {
          Origin: "https://chasep-app.pages.dev",
          "Access-Control-Request-Method": "GET",
        },
      },
      env,
    );
    expect(r.headers.get("Access-Control-Allow-Origin")).toBe("https://chasep-app.pages.dev");
  });

  it("CORS ya no responde al origen viejo de GitHub Pages", async () => {
    const r = await app.request(
      "/cards",
      {
        method: "OPTIONS",
        headers: {
          Origin: "https://rp13588-eng.github.io",
          "Access-Control-Request-Method": "GET",
        },
      },
      env,
    );
    expect(r.headers.get("Access-Control-Allow-Origin")).not.toBe("https://rp13588-eng.github.io");
  });

  it("la config sembrada trae 18 tipos y budget va primero", async () => {
    const fila = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'tipos'").first<{ valor: string }>();
    const tipos = JSON.parse(fila!.valor) as { id: string; solo_lectura: unknown }[];
    expect(tipos).toHaveLength(22);
    expect(tipos[0].id).toBe("budget");
    expect(tipos.every((t) => typeof t.solo_lectura === "boolean")).toBe(true);
    expect(tipos.filter((t) => t.solo_lectura === true).map((t) => t.id)).toEqual(["bonos", "plaud", "avisos"]);
  });
});
