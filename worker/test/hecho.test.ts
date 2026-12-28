import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { ingestar, pedir, sesionDePrueba, subirArchivo } from "./ayudas";
import type { DetalleCard } from "../src/tipos";

let token: string;
beforeAll(async () => {
  token = await sesionDePrueba();
});

const marca = (s: string) => `zz${s}${crypto.randomUUID().slice(0, 8).replace(/-/g, "")}`;
const patch = (id: string, cuerpo: unknown) =>
  pedir(`/cards/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(cuerpo),
  });
const fila = (id: string) =>
  env.DB.prepare("SELECT estado, en_bandeja, hecho_en, visto_en FROM cards WHERE id = ?").bind(id)
    .first<{ estado: string; en_bandeja: number; hecho_en: string | null; visto_en: string | null }>();

describe("Marcar como hecho (28-dic-2026)", () => {
  it("un aviso hecho sale de la bandeja y Deshacer lo regresa", async () => {
    const m = marca("av");
    await ingestar({ id: m, tipo: "plaud", titulo: m });
    const r = await patch(m, { hecho: true });
    expect(r.status).toBe(200);
    const d = (await r.json()) as DetalleCard;
    expect(d.hecho_en).not.toBeNull();
    expect(await fila(m)).toMatchObject({ estado: "aviso", en_bandeja: 0 });
    expect((await fila(m))!.visto_en).not.toBeNull();
    const bandeja = await (await pedir("/cards?vista=bandeja&filtro=avisos&limite=100", { headers: { Authorization: `Bearer ${token}` } }))
      .json<{ cards: { id: string }[] }>();
    expect(bandeja.cards.some((c) => c.id === m)).toBe(false);
    await patch(m, { hecho: false });
    expect(await fila(m)).toMatchObject({ en_bandeja: 1, hecho_en: null });
  });

  it("solo los avisos: una tarjeta con destinos da 400", async () => {
    const m = marca("rep");
    await ingestar({ id: m, titulo: m, destinos: ["G1"] });
    expect((await patch(m, { hecho: true })).status).toBe(400);
    expect((await patch(m, { hecho: "si" })).status).toBe(400);
  });

  it("un aviso hecho que recibe archivos nuevos vuelve a la bandeja; el mismo contenido no", async () => {
    const m = marca("vuelve");
    const arch = async (c: string) => ({ nombre: "minuta.pdf", sha256: await subirArchivo(c, "application/pdf"), mime: "application/pdf", bytes: c.length });
    const uno = await arch(`uno ${m}`);
    await ingestar({ id: m, tipo: "plaud", titulo: m, archivos: [uno] });
    await patch(m, { hecho: true });
    await ingestar({ id: m, tipo: "plaud", titulo: m, archivos: [uno] });
    expect(await fila(m)).toMatchObject({ en_bandeja: 0 });
    await ingestar({ id: m, tipo: "plaud", titulo: m, archivos: [await arch(`dos ${m}`)] });
    expect(await fila(m)).toMatchObject({ en_bandeja: 1, hecho_en: null });
  });

  it("todos: marca a mano todos los destinos pendientes y deja reenviada", async () => {
    const m = marca("todos");
    await ingestar({ id: m, tipo: "bootcamp_corte", titulo: m });
    const d0 = (await (await pedir(`/cards/${m}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as DetalleCard;
    await patch(m, { destino: { nombre: d0.destinos[0].destino, marcado: true } });
    const d = (await (await patch(m, { todos: true })).json()) as DetalleCard;
    expect(d.estado).toBe("reenviada");
    const por = await env.DB.prepare("SELECT marcado_por AS p FROM card_destinos WHERE card_id = ? ORDER BY orden").bind(m).all();
    expect(por.results.map((x) => x.p)).toEqual(["app", "mano", "mano"]);
    const sin = marca("sin");
    await ingestar({ id: sin, tipo: "plaud", titulo: sin });
    expect((await patch(sin, { todos: true })).status).toBe(400);
  });

  it("accion: palomea y despalomea una acción Plaud por su texto; una que no tiene da 400", async () => {
    const m = marca("acc");
    const a = { texto: "Pedirle a Vane el reporte de asistencia", estado: "falta", falta: "Mandar mensaje" };
    const b = { texto: "Temas del kickoff", estado: "listo" };
    await ingestar({ id: m, tipo: "plaud", titulo: m, acciones: [a, b] as never });
    let d = (await (await patch(m, { accion: { texto: a.texto, hecho: true } })).json()) as DetalleCard;
    expect(d.acciones!.map((x) => x.hecho)).toEqual([true, false]);
    d = (await (await patch(m, { accion: { texto: b.texto, hecho: true } })).json()) as DetalleCard;
    expect(d.acciones!.map((x) => x.hecho)).toEqual([true, true]);
    d = (await (await patch(m, { accion: { texto: a.texto, hecho: false } })).json()) as DetalleCard;
    expect(d.acciones!.map((x) => x.hecho)).toEqual([false, true]);
    expect((await patch(m, { accion: { texto: "otra", hecho: true } })).status).toBe(400);
    expect((await patch(m, { accion: { texto: a.texto } })).status).toBe(400);
  });
});
