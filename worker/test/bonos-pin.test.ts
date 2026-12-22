import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { LLAVE_MS, llaveVigente } from "../src/bonos-pin";
import { cuerpoAviso } from "../src/notificar";
import { ingestar, pedir, sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const json = (cuerpo: unknown, extra: Record<string, string> = {}) => ({
  method: "POST",
  headers: { ...auth, "Content-Type": "application/json", ...extra },
  body: JSON.stringify(cuerpo),
});
const crear = (pin = "4821") => pedir("/bonos/pin", json({ pin }));
async function abrir(pin = "4821"): Promise<string> {
  const r = await pedir("/bonos/abrir", json({ pin }));
  expect(r.status).toBe(200);
  return (await r.json<{ llave: string }>()).llave;
}

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM config WHERE clave = 'bonos_pin'").run();
  await env.DB.prepare("DELETE FROM cards WHERE tipo = 'bonos' OR id = 'budget-pin-1'").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("contraseña de Mis bonos", () => {
  it("pide sesión", async () => {
    expect((await pedir("/bonos/pin")).status).toBe(401);
    expect((await pedir("/bonos/abrir", { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("se crea una vez con 4 dígitos y se guarda solo como hash", async () => {
    expect(await (await pedir("/bonos/pin", { headers: auth })).json()).toEqual({ configurado: false, bloqueado_hasta: null });
    expect((await pedir("/bonos/abrir", json({ pin: "4821" }))).status).toBe(409);
    for (const pin of ["123", "12345", "12a4", 1234]) expect((await pedir("/bonos/pin", json({ pin }))).status).toBe(400);
    expect((await crear()).status).toBe(200);
    expect(await (await pedir("/bonos/pin", { headers: auth })).json()).toMatchObject({ configurado: true });
    const guardado = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'bonos_pin'").first<{ valor: string }>();
    expect(guardado!.valor).not.toContain("4821");
    // Otra vez sin la actual no se puede: sería cambiarla sin saberla.
    expect((await crear("1111")).status).toBe(400);
  });

  it("cambiarla pide la actual", async () => {
    await crear();
    expect((await pedir("/bonos/pin", json({ pin: "1111", actual: "0000" }))).status).toBe(403);
    expect((await pedir("/bonos/pin", json({ pin: "1111", actual: "4821" }))).status).toBe(200);
    expect((await pedir("/bonos/abrir", json({ pin: "4821" }))).status).toBe(403);
    await abrir("1111");
  });

  it("5 intentos fallidos bloquean, aunque luego venga la buena", async () => {
    await crear();
    for (let i = 1; i <= 4; i++) {
      const r = await pedir("/bonos/abrir", json({ pin: "0000" }));
      expect(r.status).toBe(403);
      expect((await r.json<any>()).quedan).toBe(5 - i);
    }
    expect((await pedir("/bonos/abrir", json({ pin: "0000" }))).status).toBe(429);
    const r = await pedir("/bonos/abrir", json({ pin: "4821" }));
    expect(r.status).toBe(429);
    expect((await r.json<any>()).bloqueado_hasta).toMatch(/^\d{4}-/);
    expect((await (await pedir("/bonos/pin", { headers: auth })).json<any>()).bloqueado_hasta).not.toBeNull();
  });

  it("la llave abre /bonos/ultimo, vence a los 15 min y se cierra al salir", async () => {
    await crear();
    await ingestar({ id: "bonos-2026-12-21", tipo: "bonos", titulo: "21-dic", fecha: "2026-12-21T09:00:00-06:00", kpi: "Bono: $1", pie: "texto" });
    expect((await pedir("/bonos/ultimo", { headers: auth })).status).toBe(423);
    expect((await pedir("/bonos/ultimo", { headers: { ...auth, "X-Bonos-Llave": "f".repeat(64) } })).status).toBe(423);
    const llave = await abrir();
    const r = await pedir("/bonos/ultimo", { headers: { ...auth, "X-Bonos-Llave": llave } });
    expect(r.status).toBe(200);
    expect((await r.json<any>()).ultimo.kpi).toBe("Bono: $1");
    expect(await llaveVigente(env.DB, llave, Date.now() + LLAVE_MS + 1000)).toBe(false);
    expect((await pedir("/bonos/cerrar", json({}, { "X-Bonos-Llave": llave }))).status).toBe(200);
    expect((await pedir("/bonos/ultimo", { headers: { ...auth, "X-Bonos-Llave": llave } })).status).toBe(423);
  });

  it("sin contraseña creada nada privado se abre", async () => {
    await ingestar({ id: "bonos-2026-12-21", tipo: "bonos", titulo: "21-dic", fecha: "2026-12-21T09:00:00-06:00" });
    expect((await pedir("/bonos/ultimo", { headers: auth })).status).toBe(423);
    expect(await llaveVigente(env.DB, "a".repeat(64))).toBe(false);
  });
});

describe("las tarjetas de bonos sin la llave", () => {
  beforeEach(async () => {
    await crear();
    await ingestar({ id: "bonos-2026-12-21", tipo: "bonos", titulo: "21-dic", fecha: "2026-12-21T09:00:00-06:00", kpi: "Bono: $1", pie: "texto" });
    await ingestar({ id: "budget-pin-1", tipo: "budget", titulo: "Budget", fecha: "2026-12-21T08:00:00-06:00", kpi: "92%" });
  });

  it("la lista trae el título, sin KPI; las demás tarjetas no cambian", async () => {
    const { cards } = await (await pedir("/cards?tipo=bonos,budget", { headers: auth })).json<any>();
    const bonos = cards.find((c: any) => c.id === "bonos-2026-12-21");
    expect(bonos).toMatchObject({ titulo: "21-dic", kpi: null, resumen: null, miniatura: null, cerrada: true });
    expect(cards.find((c: any) => c.id === "budget-pin-1")).toMatchObject({ kpi: "92%" });
    expect(cards.find((c: any) => c.id === "budget-pin-1").cerrada).toBeUndefined();
  });

  it("con la llave, la lista trae su KPI", async () => {
    const llave = await abrir();
    const { cards } = await (await pedir("/cards?tipo=bonos", { headers: { ...auth, "X-Bonos-Llave": llave } })).json<any>();
    expect(cards[0]).toMatchObject({ kpi: "Bono: $1" });
    expect(cards[0].cerrada).toBeUndefined();
  });

  it("el detalle y sus cambios piden la llave; los de otras tarjetas no", async () => {
    expect((await pedir("/cards/bonos-2026-12-21", { headers: auth })).status).toBe(423);
    expect((await pedir("/cards/bonos-2026-12-21", { method: "PATCH", headers: { ...auth, "Content-Type": "application/json" }, body: "{}" })).status).toBe(423);
    expect((await pedir("/cards/budget-pin-1", { headers: auth })).status).toBe(200);
    const llave = await abrir();
    const r = await pedir("/cards/bonos-2026-12-21", { headers: { ...auth, "X-Bonos-Llave": llave } });
    expect(r.status).toBe(200);
    expect((await r.json<any>()).pie).toContain("texto");
  });

  it("el push no dice cifras", () => {
    expect(cuerpoAviso({ id: "bonos-2026-12-21", tipo: "bonos", titulo: "21-dic", kpi: "Bono: $1" }, "nueva")).not.toContain("$");
  });
});
