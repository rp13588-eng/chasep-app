import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { ingestar, pedir, sesionDePrueba } from "./ayudas";
import type { DetalleCard } from "../src/tipos";

let token: string;
beforeAll(async () => {
  token = await sesionDePrueba();
});

const marca = (s: string) => `zz${s}${crypto.randomUUID().slice(0, 8).replace(/-/g, "")}`;
const patch = (id: string, cuerpo: unknown, sesion: string | null = token) =>
  pedir(`/cards/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(sesion ? { Authorization: `Bearer ${sesion}` } : {}) },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });
const detalle = async (id: string) =>
  (await (await pedir(`/cards/${id}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as DetalleCard;

describe("PATCH /cards/:id", () => {
  it("PATCH pie marca pie_editado y un ingest posterior no lo pisa", async () => {
    const m = marca("pie");
    await ingestar({ id: m, titulo: m, destinos: ["G1"], pie: "Original" });
    const r = await patch(m, { pie: `Pie nuevo ${m}` });
    expect(r.status).toBe(200);
    const d = (await r.json()) as DetalleCard;
    expect(d).toMatchObject({ pie: `Pie nuevo ${m}`, pie_editado: true });
    // La búsqueda se recalcula con el pie nuevo.
    const fila = await env.DB.prepare("SELECT busqueda FROM cards WHERE id = ?").bind(m).first<{ busqueda: string }>();
    expect(fila!.busqueda).toContain(`pie nuevo ${m}`);
    expect(fila!.busqueda).not.toContain("original");
    // Un ingest posterior con otro pie no lo pisa.
    expect((await ingestar({ id: m, titulo: m, destinos: ["G1"], pie: "Otro desde el watcher" })).status).toBe(200);
    expect(await detalle(m)).toMatchObject({ pie: `Pie nuevo ${m}`, pie_editado: true });
  });

  it("marcar los 3 destinos de bootcamp_corte deja reenviada; desmarcar uno vuelve a por_reenviar", async () => {
    const m = marca("boot");
    await ingestar({ id: m, tipo: "bootcamp_corte", titulo: m });
    const d0 = await detalle(m);
    expect(d0.destinos).toHaveLength(3);
    expect(d0.estado).toBe("por_reenviar");
    let d = d0;
    for (const x of d0.destinos) {
      d = (await (await patch(m, { destino: { nombre: x.destino, marcado: true } })).json()) as DetalleCard;
    }
    expect(d.estado).toBe("reenviada");
    expect(d.destinos.every((x) => x.marcado_en !== null)).toBe(true);
    const por = await env.DB.prepare("SELECT DISTINCT marcado_por AS p FROM card_destinos WHERE card_id = ?").bind(m).all();
    expect(por.results).toEqual([{ p: "app" }]);

    d = (await (await patch(m, { destino: { nombre: d0.destinos[1].destino, marcado: false } })).json()) as DetalleCard;
    expect(d.estado).toBe("por_reenviar");
    expect(d.destinos[1].marcado_en).toBeNull();
    expect(d.destinos[0].marcado_en).not.toBeNull();
  });

  it("PATCH visto pone visto_en y nuevo pasa a false", async () => {
    const m = marca("visto");
    await ingestar({ id: m, titulo: m, destinos: ["G1"] });
    expect(await detalle(m)).toMatchObject({ nuevo: true, visto_en: null });
    const d = (await (await patch(m, { visto: true })).json()) as DetalleCard;
    expect(d.nuevo).toBe(false);
    expect(d.visto_en).toMatch(/Z$/);
    // Un segundo PATCH no cambia la fecha de visto.
    const otra = (await (await patch(m, { visto: true })).json()) as DetalleCard;
    expect(otra.visto_en).toBe(d.visto_en);
  });

  it("PATCH con destino desconocido responde 400; sin sesión 401", async () => {
    const m = marca("malo");
    await ingestar({ id: m, titulo: m, destinos: ["G1"] });
    const r = await patch(m, { destino: { nombre: "No existe", marcado: true } });
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ campo: "destino.nombre", error: expect.any(String) });
    expect((await patch(m, { visto: true }, null)).status).toBe(401);
  });

  it("404 si la tarjeta no existe", async () => {
    expect((await patch("no-existe", { visto: true })).status).toBe(404);
  });

  it("cuerpo vacío, JSON roto o valores inválidos responden 400 con campo", async () => {
    const m = marca("val");
    await ingestar({ id: m, titulo: m, destinos: ["G1"] });
    const casos: [unknown, string][] = [
      [{}, "cuerpo"],
      ["no es json", "cuerpo"],
      [[1], "cuerpo"],
      [{ pie: 5 }, "pie"],
      [{ pie: "x".repeat(4001) }, "pie"],
      [{ visto: false }, "visto"],
      [{ visto: "si" }, "visto"],
      [{ destino: "G1" }, "destino"],
      [{ destino: { nombre: "G1" } }, "destino.marcado"],
      [{ destino: { nombre: 3, marcado: true } }, "destino.nombre"],
    ];
    for (const [cuerpo, campo] of casos) {
      const r = await patch(m, cuerpo);
      expect(r.status, JSON.stringify(cuerpo)).toBe(400);
      expect(await r.json(), JSON.stringify(cuerpo)).toMatchObject({ campo, error: expect.any(String) });
    }
    // Un pie de exactamente 4000 caracteres sí se acepta.
    expect((await patch(m, { pie: "x".repeat(4000) })).status).toBe(200);
  });
});
