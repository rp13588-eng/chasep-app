import { beforeAll, describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { ingestar, pedir, sesionDePrueba, subirArchivo } from "./ayudas";
import type { ArchivoIngest, DetalleCard, EntradaIngest, ResumenCard } from "../src/tipos";

type Lista = {
  cards: ResumenCard[];
  siguiente: string | null;
  por_reenviar: number;
  cambiadas: { id: string; titulo: string; cambio_tras_reenvio: string }[];
};

let token: string;
beforeAll(async () => {
  token = await sesionDePrueba();
});

const get = (ruta: string) => pedir(ruta, { headers: { Authorization: `Bearer ${token}` } });
const lista = async (qs: string): Promise<Lista> => (await (await get(`/cards?${qs}`)).json()) as Lista;
const detalle = async (id: string) => (await (await get(`/cards/${id}`)).json()) as DetalleCard;
const patch = (id: string, cuerpo: unknown) =>
  pedir(`/cards/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(cuerpo),
  });
const marca = (s: string) => `zz${s}${crypto.randomUUID().slice(0, 8).replace(/-/g, "")}`;

async function archivo(nombre: string, contenido: string): Promise<ArchivoIngest> {
  return { nombre, sha256: await subirArchivo(contenido, "application/pdf"), mime: "application/pdf", bytes: contenido.length };
}
const fila = (id: string) =>
  env.DB
    .prepare("SELECT estado, version_archivos AS v, cambio_tras_reenvio AS c, visto_en, pie FROM cards WHERE id = ?")
    .bind(id)
    .first<{ estado: string; v: number; c: string | null; visto_en: string | null; pie: string }>();
const marcas = async (id: string) =>
  (await env.DB.prepare("SELECT destino, marcado_en, marcado_por FROM card_destinos WHERE card_id = ? ORDER BY orden").bind(id).all())
    .results as { destino: string; marcado_en: string | null; marcado_por: string | null }[];
const marcarTodos = async (id: string, destinos: string[]) => {
  for (const d of destinos) expect((await patch(id, { destino: { nombre: d, marcado: true } })).status).toBe(200);
};
const base = (id: string, a: ArchivoIngest[], extra: Partial<EntradaIngest> = {}) =>
  ingestar({ id, titulo: id, tipo: "hycite", archivos: a, ...extra });

describe("archivos nuevos después de reenviar (ingest)", () => {
  it("todos los destinos con ✓ y un archivo nuevo: por_reenviar, sin marcas, con cambio y versión 2", async () => {
    const m = marca("todos");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1", "G2"] });
    await marcarTodos(m, ["G1", "G2"]);
    expect((await fila(m))!.estado).toBe("reenviada");
    await patch(m, { visto: true });
    expect((await fila(m))!.visto_en).not.toBeNull();

    expect((await base(m, [a, b], { destinos: ["G1", "G2"] })).status).toBe(200);
    const f = (await fila(m))!;
    expect(f).toMatchObject({ estado: "por_reenviar", v: 2, visto_en: null });
    expect(f.c).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    expect(await marcas(m)).toEqual([
      { destino: "G1", marcado_en: null, marcado_por: null },
      { destino: "G2", marcado_en: null, marcado_por: null },
    ]);
  });

  it("con 1 de 2 destinos con ✓ se quitan las dos marcas y lleva cambio", async () => {
    const m = marca("uno");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1", "G2"] });
    await patch(m, { destino: { nombre: "G1", marcado: true } });
    await base(m, [a, b], { destinos: ["G1", "G2"] });
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", v: 2, c: expect.any(String) });
    expect((await marcas(m)).every((x) => x.marcado_en === null && x.marcado_por === null)).toBe(true);
  });

  it("sin ninguna ✓ solo sube la versión", async () => {
    const m = marca("ninguna");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1"] });
    await base(m, [a, b], { destinos: ["G1"] });
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", v: 2, c: null });
  });

  it("el mismo conjunto o solo quitar un archivo no agrega: versión y marcas intactas", async () => {
    const m = marca("igual");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a, b], { destinos: ["G1"] });
    await marcarTodos(m, ["G1"]);
    await base(m, [b, a], { destinos: ["G1"] }); // mismo conjunto, otro orden
    expect(await fila(m)).toMatchObject({ estado: "reenviada", v: 1, c: null });
    await base(m, [a], { destinos: ["G1"] }); // solo quita b
    expect(await fila(m)).toMatchObject({ estado: "reenviada", v: 1, c: null });
    expect((await marcas(m))[0].marcado_en).not.toBeNull();
  });

  it("mismo nombre con otro SHA cuenta como nuevo", async () => {
    const m = marca("regen");
    const a = await archivo("a.pdf", `a ${m}`);
    const a2 = await archivo("a.pdf", `a regenerado ${m}`);
    await base(m, [a], { destinos: ["G1"] });
    await marcarTodos(m, ["G1"]);
    await base(m, [a2], { destinos: ["G1"] });
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", v: 2, c: expect.any(String) });
  });

  it("un renombre o una copia con otro nombre y el mismo SHA no agrega: nada cambia", async () => {
    const m = marca("renombre");
    const a = await archivo("a.pdf", `a ${m}`);
    await base(m, [a], { destinos: ["G1"] });
    await marcarTodos(m, ["G1"]);
    await base(m, [{ ...a, nombre: "otro.pdf" }], { destinos: ["G1"] }); // renombre puro
    await base(m, [a, { ...a, nombre: "copia.pdf" }], { destinos: ["G1"] }); // copia con otro nombre
    expect(await fila(m)).toMatchObject({ estado: "reenviada", v: 1, c: null });
    expect((await marcas(m))[0].marcado_en).not.toBeNull();
  });

  it("al cambiar, una tarjeta fuera de la bandeja vuelve a ella; sin ✓ no cambia en_bandeja", async () => {
    const m = marca("bandeja");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    const c = await archivo("c.pdf", `c ${m}`);
    await base(m, [a], { destinos: ["G1"], estado_inicial: "reenviada", en_bandeja: false, importado: true });
    expect(((await detalle(m)) as DetalleCard).en_bandeja).toBe(false);
    await base(m, [a, b], { destinos: ["G1"] });
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", v: 2, c: expect.any(String) });
    expect((await detalle(m)).en_bandeja).toBe(true);
    const r = await lista(`q=${m}&vista=bandeja&filtro=por_reenviar`);
    expect(r.cards.map((x) => x.id)).toEqual([m]);
    const antes = (await lista("")).por_reenviar;
    await env.DB.prepare("UPDATE cards SET en_bandeja = 0 WHERE id = ?").bind(m).run();
    expect((await lista("")).por_reenviar).toBe(antes - 1);

    const n = marca("bandeja-sin-marca");
    await base(n, [a], { destinos: ["G1"], en_bandeja: false });
    await base(n, [a, c], { destinos: ["G1"] });
    expect(await fila(n)).toMatchObject({ v: 2, c: null });
    expect((await detalle(n)).en_bandeja).toBe(false);
  });

  it("una tarjeta de solo lectura (aviso) solo sube la versión", async () => {
    const m = marca("aviso");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await ingestar({ id: m, titulo: m, tipo: "avisos", archivos: [a] });
    await ingestar({ id: m, titulo: m, tipo: "avisos", archivos: [a, b] });
    expect(await fila(m)).toMatchObject({ estado: "aviso", v: 2, c: null });
  });

  it("la importación reenviada nace en versión 1, sin cambio y con ✓ de importación", async () => {
    const m = marca("import");
    const a = await archivo("a.pdf", `a ${m}`);
    await base(m, [a], { destinos: ["G1"], estado_inicial: "reenviada", importado: true });
    expect(await fila(m)).toMatchObject({ estado: "reenviada", v: 1, c: null });
    expect((await marcas(m))[0]).toMatchObject({ marcado_por: "importacion" });
  });

  it("volver a marcar todos los destinos tras el cambio deja reenviada y borra el cambio", async () => {
    const m = marca("remarcar");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1", "G2"] });
    await marcarTodos(m, ["G1", "G2"]);
    await base(m, [a, b], { destinos: ["G1", "G2"] });
    expect((await fila(m))!.c).not.toBeNull();
    await patch(m, { destino: { nombre: "G1", marcado: true } });
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", c: expect.any(String) });
    await patch(m, { destino: { nombre: "G2", marcado: true } });
    expect(await fila(m)).toMatchObject({ estado: "reenviada", v: 2, c: null });
  });
});

describe("lectura: versión, roja y cambiadas", () => {
  it("resumen y detalle traen version_archivos y cambio_tras_reenvio", async () => {
    const m = marca("lectura");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1"] });
    expect(await detalle(m)).toMatchObject({ version_archivos: 1, cambio_tras_reenvio: null });
    await marcarTodos(m, ["G1"]);
    await base(m, [a, b], { destinos: ["G1"] });
    const d = await detalle(m);
    expect(d).toMatchObject({ version_archivos: 2, cambio_tras_reenvio: expect.any(String) });
    const r = (await lista(`q=${m}`)).cards[0];
    expect(r).toMatchObject({ version_archivos: 2, cambio_tras_reenvio: d.cambio_tras_reenvio });
  });

  it("roja cuenta desde cambio_tras_reenvio si existe; con cambio viejo sí es roja", async () => {
    const m = marca("roja");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    const viejo = new Date(Date.now() - 48 * 3_600_000).toISOString();
    await base(m, [a], { destinos: ["G1"], generado: viejo });
    await marcarTodos(m, ["G1"]);
    await base(m, [a, b], { destinos: ["G1"], generado: viejo });
    expect((await detalle(m)).roja).toBe(false); // generado viejo, cambio recién
    expect((await lista(`q=${m}`)).cards[0].roja).toBe(false);
    await env.DB.prepare("UPDATE cards SET cambio_tras_reenvio = ? WHERE id = ?").bind(viejo, m).run();
    expect((await detalle(m)).roja).toBe(true);
  });

  it("cambiadas: trae las de fecha vieja fuera de la página, solo por_reenviar, y viene vacía con cursor", async () => {
    const m = marca("camb");
    const mk = async (sufijo: string, fecha: string, reenviar: boolean) => {
      const id = `${m}-${sufijo}`;
      const a = await archivo("a.pdf", `a ${id}`);
      const b = await archivo("b.pdf", `b ${id}`);
      await base(id, [a], { destinos: ["G1"], fecha });
      await marcarTodos(id, ["G1"]);
      await base(id, [a, b], { destinos: ["G1"], fecha });
      if (reenviar) await patch(id, { destino: { nombre: "G1", marcado: true } });
      return id;
    };
    const vieja = await mk("vieja", "2020-01-01T10:00:00Z", false);
    const atendida = await mk("atendida", "2020-01-02T10:00:00Z", true);
    // Relleno con fechas posteriores: la vieja queda fuera de la primera página.
    for (let i = 0; i < 4; i++) await base(`${m}-r${i}`, [], { destinos: ["G1"], fecha: `2026-11-0${i + 1}T10:00:00Z` });

    const p1 = await lista("limite=2&vista=historial");
    expect(p1.cards.map((c) => c.id)).not.toContain(vieja);
    const ids = p1.cambiadas.map((x) => x.id);
    expect(ids).toContain(vieja);
    expect(ids).not.toContain(atendida);
    const e = p1.cambiadas.find((x) => x.id === vieja)!;
    expect(e).toEqual({ id: vieja, titulo: vieja, cambio_tras_reenvio: expect.any(String) });
    expect(p1.siguiente).not.toBeNull();
    const p2 = await lista(`limite=2&vista=historial&cursor=${p1.siguiente}`);
    expect(p2.cambiadas).toEqual([]);
  });

  it("cambiadas: la más reciente primero y hasta 10", async () => {
    const m = marca("diez");
    for (let i = 0; i < 12; i++) {
      const id = `${m}-${i}`;
      await base(id, [await archivo("a.pdf", `a ${id}`)], { destinos: ["G1"] });
      await env.DB.prepare("UPDATE cards SET cambio_tras_reenvio = ? WHERE id = ?")
        .bind(`2030-01-01T00:00:${String(i).padStart(2, "0")}.000Z`, id)
        .run();
    }
    const c = (await lista("")).cambiadas;
    expect(c).toHaveLength(10);
    expect(c.map((x) => x.id)).toEqual(Array.from({ length: 10 }, (_, k) => `${m}-${11 - k}`));
  });
});

describe("PATCH con version_archivos", () => {
  it("la versión actual da 200 y escribe; una vieja da 409 y no escribe nada", async () => {
    const m = marca("ver");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1"], pie: "Original" });
    expect((await patch(m, { version_archivos: 1, destino: { nombre: "G1", marcado: true }, pie: "Editado", visto: true })).status).toBe(200);
    expect(await fila(m)).toMatchObject({ estado: "reenviada", pie: "Editado" });

    await base(m, [a, b], { destinos: ["G1"] }); // sube a 2 y quita la marca
    const antes = await fila(m);
    const r = await patch(m, { version_archivos: 1, destino: { nombre: "G1", marcado: true }, pie: "Pie tardío", visto: true });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({
      error: "la tarjeta cambió después de compartir",
      campo: "version_archivos",
      version_archivos: 2,
    });
    expect(await fila(m)).toEqual(antes); // ni marca, ni pie, ni visto
    expect((await marcas(m))[0].marcado_en).toBeNull();

    expect((await patch(m, { version_archivos: 2, destino: { nombre: "G1", marcado: true } })).status).toBe(200);
    expect((await fila(m))!.estado).toBe("reenviada");
  });

  it("sin versión funciona como siempre; una tarjeta inexistente da 404 aunque lleve versión", async () => {
    const m = marca("sinver");
    await base(m, [], { destinos: ["G1"] });
    expect((await patch(m, { destino: { nombre: "G1", marcado: true } })).status).toBe(200);
    expect((await patch("no-existe-zz", { version_archivos: 1, destino: { nombre: "G1", marcado: true } })).status).toBe(404);
  });

  it("version_archivos sin destino, con marcado false o con un valor inválido da 400", async () => {
    const m = marca("val");
    await base(m, [], { destinos: ["G1"] });
    const malo = async (cuerpo: unknown) => {
      const r = await patch(m, cuerpo);
      expect(r.status).toBe(400);
      expect(((await r.json()) as { campo: string }).campo).toBe("version_archivos");
    };
    await malo({ version_archivos: 1 });
    await malo({ version_archivos: 1, pie: "x" });
    await malo({ version_archivos: 1, destino: { nombre: "G1", marcado: false } });
    for (const v of [0, -1, 1.5, "1", null, true]) await malo({ version_archivos: v, destino: { nombre: "G1", marcado: true } });
    expect((await fila(m))!.estado).toBe("por_reenviar");
  });
});

describe("carreras entre la lectura y el lote", () => {
  it("un PATCH con ✓ que entra entre la lectura del ingest y su lote: el ingest que agrega lo quita", async () => {
    const m = marca("carrera-ingest");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1"] });
    const real = env.DB.batch.bind(env.DB);
    const espia = vi.spyOn(env.DB, "batch").mockImplementationOnce(async (sentencias: D1PreparedStatement[]) => {
      await real([env.DB.prepare("UPDATE card_destinos SET marcado_en = '2026-12-03T15:00:00.000Z', marcado_por = 'app' WHERE card_id = ?").bind(m)]);
      return real(sentencias);
    });
    try {
      expect((await base(m, [a, b], { destinos: ["G1"] })).status).toBe(200);
    } finally {
      espia.mockRestore();
    }
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", v: 2, c: expect.any(String) });
    expect((await marcas(m))[0].marcado_en).toBeNull();
  });

  it("un ingest que sube la versión entre la lectura y el lote del PATCH: 409 y no queda ninguna marca", async () => {
    const m = marca("carrera-patch");
    const a = await archivo("a.pdf", `a ${m}`);
    const b = await archivo("b.pdf", `b ${m}`);
    await base(m, [a], { destinos: ["G1"], pie: "Original" });
    const real = env.DB.batch.bind(env.DB);
    let llamada = 0;
    // El PATCH hace dos batch (lecturas y escrituras): el ingest entra justo antes del segundo.
    const espia = vi.spyOn(env.DB, "batch").mockImplementation(async (sentencias: D1PreparedStatement[]) => {
      if (++llamada === 2) {
        espia.mockImplementation(real);
        await base(m, [a, b], { destinos: ["G1"] });
      }
      return real(sentencias);
    });
    let r: Response;
    try {
      r = await patch(m, { version_archivos: 1, destino: { nombre: "G1", marcado: true }, pie: "Pie tardío" });
    } finally {
      espia.mockRestore();
    }
    expect(r.status).toBe(409);
    expect(((await r.json()) as { version_archivos: number }).version_archivos).toBe(2);
    expect(await fila(m)).toMatchObject({ estado: "por_reenviar", v: 2, pie: "Original" });
    expect((await marcas(m))[0].marcado_en).toBeNull();
  });
});
