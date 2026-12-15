import { beforeAll, describe, expect, it } from "vitest";
import { ingestar, pedir, sesionDePrueba } from "./ayudas";
import type { Config, DetalleCard } from "../src/tipos";

let token: string;
beforeAll(async () => {
  token = await sesionDePrueba();
});

const auth = { Authorization: "Bearer " };
const leer = async (): Promise<Config> => {
  const r = await pedir("/config", { headers: { Authorization: auth.Authorization + token } });
  expect(r.status).toBe(200);
  return (await r.json()) as Config;
};
const poner = (cuerpo: unknown, sesion: string | null = token) =>
  pedir("/config", {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...(sesion ? { Authorization: `Bearer ${sesion}` } : {}) },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });
const copia = (c: Config) => structuredClone(c);
const marca = (s: string) => `zz${s}${crypto.randomUUID().slice(0, 8).replace(/-/g, "")}`;

describe("GET y PUT /config", () => {
  it("GET /config trae los 18 tipos con budget primero y silencio 22:00–07:00", async () => {
    const c = await leer();
    expect(c.tipos).toHaveLength(22);
    expect(c.tipos[0].id).toBe("budget");
    expect(c.silencio).toEqual({ activo: true, inicio: "22:00", fin: "07:00" });
    expect(c.actualizado).toMatch(/Z$/);
    expect((await pedir("/config")).status).toBe(401);
    expect((await poner(c, null)).status).toBe(401);
  });

  it("PUT /config cambia destinos y la siguiente tarjeta nueva los usa", async () => {
    const c = copia(await leer());
    const t = c.tipos.find((x) => x.id === "radiografia")!;
    t.destinos = ["Grupo Uno", "Grupo Dos"];
    t.pie = "Pie nuevo <fecha>";
    c.silencio = { activo: false, inicio: "21:30", fin: "06:15" };
    const r = await poner(c);
    expect(r.status).toBe(200);
    const g = (await r.json()) as Config;
    expect(g.tipos.map((x) => x.id)).toEqual(c.tipos.map((x) => x.id));
    expect(g.tipos.find((x) => x.id === "radiografia")).toMatchObject({ destinos: ["Grupo Uno", "Grupo Dos"], pie: "Pie nuevo <fecha>" });
    expect(g.silencio).toEqual({ activo: false, inicio: "21:30", fin: "06:15" });
    expect(await leer()).toEqual(g);

    const m = marca("cfg");
    expect((await ingestar({ id: m, tipo: "radiografia", titulo: m })).status).toBe(201);
    const d = (await (await pedir(`/cards/${m}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as DetalleCard;
    expect(d.destinos.map((x) => x.destino)).toEqual(["Grupo Uno", "Grupo Dos"]);
  });

  it("PUT /config rechaza ids distintos a los guardados", async () => {
    const base = await leer();
    const sinOtros = copia(base);
    sinOtros.tipos = sinOtros.tipos.filter((x) => x.id !== "otros");
    const extra = copia(base);
    extra.tipos.push({ id: "nuevo", nombre: "Nuevo", destinos: [], pie: "", aviso: false, solo_lectura: false });
    const duplicado = copia(base);
    duplicado.tipos[1] = copia(base).tipos[0];
    for (const c of [sinOtros, extra, duplicado]) {
      const r = await poner(c);
      expect(r.status).toBe(400);
      expect(await r.json()).toMatchObject({ campo: "tipos", error: expect.any(String) });
    }
    expect(await leer()).toEqual(base);
  });

  it("PUT /config rechaza silencio con hora 25:00", async () => {
    for (const [campo, valor] of [["inicio", "25:00"], ["fin", "07:60"], ["inicio", "7:00"], ["fin", 7]] as const) {
      const c = copia(await leer());
      (c.silencio as Record<string, unknown>)[campo] = valor;
      const r = await poner(c);
      expect(r.status, `${campo}=${valor}`).toBe(400);
      expect(await r.json()).toMatchObject({ campo: `silencio.${campo}` });
    }
    const c = copia(await leer());
    (c.silencio as Record<string, unknown>).activo = "si";
    expect(await (await poner(c)).json()).toMatchObject({ campo: "silencio.activo" });
  });

  it("PUT /config rechaza cambiar solo_lectura", async () => {
    const c = copia(await leer());
    const t = c.tipos.find((x) => x.id === "avisos")!;
    expect(t.solo_lectura).toBe(true);
    t.solo_lectura = false;
    const r = await poner(c);
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ campo: "tipos.avisos.solo_lectura" });
  });

  it("PUT /config valida nombre, destinos, pie y booleanos con el campo anidado", async () => {
    const casos: [(t: Record<string, unknown>) => void, string][] = [
      [(t) => (t.nombre = ""), "tipos.budget.nombre"],
      [(t) => (t.nombre = "n".repeat(61)), "tipos.budget.nombre"],
      [(t) => (t.destinos = Array.from({ length: 11 }, (_, i) => `G${i}`)), "tipos.budget.destinos"],
      [(t) => (t.destinos = [""]), "tipos.budget.destinos"],
      [(t) => (t.destinos = ["d".repeat(81)]), "tipos.budget.destinos"],
      [(t) => (t.destinos = "G1"), "tipos.budget.destinos"],
      [(t) => (t.pie = "p".repeat(2001)), "tipos.budget.pie"],
      [(t) => (t.aviso = 1), "tipos.budget.aviso"],
      [(t) => (t.solo_lectura = "no"), "tipos.budget.solo_lectura"],
    ];
    for (const [cambiar, campo] of casos) {
      const c = copia(await leer());
      cambiar(c.tipos[0] as unknown as Record<string, unknown>);
      const r = await poner(c);
      expect(r.status, campo).toBe(400);
      expect(await r.json(), campo).toMatchObject({ campo });
    }
    // Límites exactos válidos: 0 y 10 destinos, nombre de 60, pie de 2000.
    const c = copia(await leer());
    c.tipos[0].nombre = "n".repeat(60);
    c.tipos[0].pie = "p".repeat(2000);
    c.tipos[0].destinos = Array.from({ length: 10 }, (_, i) => "d".repeat(80 - 2) + String(i).padStart(2, "0"));
    c.tipos[1].destinos = [];
    expect((await poner(c)).status).toBe(200);
    for (const cuerpo of ["no json", [], { tipos: "x", silencio: {} }, { tipos: [], silencio: null }]) {
      expect((await poner(cuerpo)).status).toBe(400);
    }
  });

  it("cada tipo trae su grupo de la bandeja y PUT /config lo conserva (no se edita)", async () => {
    const c = await leer();
    const grupo = (id: string) => c.tipos.find((x) => x.id === id)?.grupo;
    expect(grupo("smartick")).toBe("Smartick");
    expect(grupo("budget")).toBe("Reportes CHASEP");
    expect(grupo("quincena")).toBe("Reportes CHASEP");
    expect(grupo("hycite")).toBe("Reportes HyCite");
    expect(grupo("tmr_ponentes")).toBe("TMR");
    expect(grupo("bootcamp_registrados")).toBe("Bootcamp");
    expect(grupo("zoom")).toBe("Grabaciones Zoom");
    expect(grupo("avisos")).toBe("Avisos para mí");
    expect(grupo("kof")).toBe("Otros");
    expect(c.tipos.every((t) => typeof t.grupo === "string" && t.grupo.length > 0)).toBe(true);

    // Ajustes manda los tipos sin el campo (o con otro valor): se guarda el de antes.
    const sin = copia(c);
    for (const t of sin.tipos) delete (t as { grupo?: string }).grupo;
    sin.tipos[0].pie = "Pie con grupo intacto";
    const r = await poner(sin);
    expect(r.status).toBe(200);
    expect(((await r.json()) as Config).tipos.map((t) => t.grupo)).toEqual(c.tipos.map((t) => t.grupo));
    const otro = copia(await leer());
    otro.tipos[0].grupo = "Inventado";
    expect((await poner(otro)).status).toBe(200);
    expect((await leer()).tipos[0].grupo).toBe(c.tipos[0].grupo);
  });
});
