// Ajustes 13-dic-2026: GET /cards trae `dashboard` para el botón de arriba de cada reporte.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { ingestar, sesionDePrueba } from "./ayudas";

let auth: Record<string, string>;
const pedir = (ruta: string) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, { headers: auth }, env));

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM cards").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("GET /cards: dashboard", () => {
  it("el de su tipo si no trae link; el suyo si trae; ninguno si es otra cosa", async () => {
    const f = "2026-12-12T09:00:00-06:00";
    for (const m of [
      { id: "ice-1", tipo: "icebreakers" },
      { id: "cmp-1", tipo: "compras", link: "https://ejemplo.test/compras/" },
      { id: "zoom-1", tipo: "zoom", link: "https://zoom.test/rec/1", link_boton: "Ver grabación", destinos: [] },
      { id: "q-1", tipo: "quincena" },
    ]) expect((await ingestar({ fecha: f, generado: f, archivos: [], ...m })).status).toBeLessThan(300);
    const { cards } = (await (await pedir("/cards?vista=bandeja&limite=30")).json()) as { cards: { id: string; dashboard: string | null }[] };
    const de = (id: string) => cards.find((c) => c.id === id)?.dashboard;
    expect(de("ice-1")).toBe("https://rp13588-eng.github.io/reportes-chasep/p/icebreakers/");
    expect(de("cmp-1")).toBe("https://ejemplo.test/compras/");
    expect(de("zoom-1")).toBeNull();
    expect(de("q-1")).toBeNull();
  });
});
