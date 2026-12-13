import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { forzarRespuestaClaude, mensajeClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { cifrasRespaldadas, elegirArchivo, numeros, revisarExplicaciones, type Archivo } from "../src/explicacion";
import { app } from "../src/index";
import { ingestar, sesionDePrueba, subirArchivo } from "./ayudas";

const E = { ...env, CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
const AHORA = Date.parse("2026-12-10T12:00:00Z");

let auth: Record<string, string>;
const pedir = (ruta: string, init: RequestInit = {}) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, E));

async function reporte(id: string, tipo: string, fecha: string, kpi: string | null, archivos: { nombre: string; mime: string; datos: string }[]) {
  const lista = [];
  for (const a of archivos) lista.push({ nombre: a.nombre, mime: a.mime, bytes: a.datos.length, sha256: await subirArchivo(a.datos, a.mime) });
  const r = await ingestar({ id, tipo, fecha, generado: fecha, kpi, archivos: lista });
  expect(r.status).toBeLessThan(300);
}

const filas = async () =>
  (await env.DB.prepare("SELECT card_id, version, lineas, explicable, archivo, anterior, intentos, error FROM card_explicacion ORDER BY card_id").all<{
    card_id: string; version: number; lineas: string | null; explicable: number | null; archivo: string | null; anterior: string | null; intentos: number; error: string | null;
  }>()).results;

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM card_explicacion"), env.DB.prepare("DELETE FROM cards")]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarClaudeSimulado();
});

describe("piezas", () => {
  const a = (nombre: string, mime: string, bytes = 1000): Archivo => ({ nombre, mime, bytes, r2_key: nombre });

  it("elige la imagen del resumen, luego cualquier imagen, luego el PDF", () => {
    expect(elegirArchivo([a("02 FORZA.png", "image/png"), a("01 Global por subterritorio.png", "image/png"), a("c.pdf", "application/pdf")])?.nombre)
      .toBe("01 Global por subterritorio.png");
    expect(elegirArchivo([a("corte_1.png", "image/png"), a("c.pdf", "application/pdf")])?.nombre).toBe("corte_1.png");
    expect(elegirArchivo([a("d.html", "text/html"), a("c.pdf", "application/pdf")])?.nombre).toBe("c.pdf");
    expect(elegirArchivo([a("enorme.pdf", "application/pdf", 17_000_000)])).toBeNull();
  });

  it("solo acepta cifras que están en el reporte", () => {
    expect(numeros("subieron $26,922 y el ritmo pasó de 72.7% a 82.5%")).toEqual(["26922", "72.7", "82.5"]);
    const cifras = ["$26,922", "72.7%", "82.5%"];
    expect(cifrasRespaldadas(["Subieron $26,922; ritmo de 72.7% a 82.5% en 3 subterritorios."], cifras)).toBe(true);
    expect(cifrasRespaldadas(["Forza bajó 12% por menos órdenes."], cifras)).toBe(false);
    expect(cifrasRespaldadas(["Subieron $26,922 frente al mismo periodo de 2025."], cifras)).toBe(true);
  });
});

describe("cron", () => {
  it("explica el reporte nuevo con el corte anterior y lo muestra en el detalle", async () => {
    await reporte("budget-D-2026-12-06", "budget", "2026-12-06T17:00:00-06:00", "CHASEP DIRECTO: $43,972 (14.1%)", [{ nombre: "01 Global D06.png", mime: "image/png", datos: "png-d06" }]);
    await reporte("budget-X-2026-12-09", "budget", "2026-12-09T17:00:00-06:00", "CHASEP DIRECTO: $74,028 (24.0%)", [
      { nombre: "01 Global X09.png", mime: "image/png", datos: "png-x09" },
      { nombre: "Corte X09.pdf", mime: "application/pdf", datos: "pdf-x09" },
    ]);

    // El D06 tiene más de 3 días: no se explica, pero sí sirve de corte anterior.
    const hechas = await revisarExplicaciones(E, AHORA);
    expect(hechas).toEqual(["budget-X-2026-12-09"]);
    const x = (await filas()).find((f) => f.card_id === "budget-X-2026-12-09")!;
    expect(x).toMatchObject({ version: 1, explicable: 1, archivo: "01 Global X09.png", anterior: "budget-D-2026-12-06", intentos: 1, error: null });
    expect(JSON.parse(x.lineas!)).toEqual(["El reporte dice: CHASEP DIRECTO: $74,028 (24.0%).", "En el corte anterior: CHASEP DIRECTO: $43,972 (14.1%)."]);

    // A Claude le llegan las dos imágenes, con el modelo y la salida estructurada.
    const p = peticionesClaude().at(-1) as { model: string; messages: { content: { type: string; source?: { media_type: string } }[] }[] };
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.messages[0].content.filter((b) => b.type === "image")).toHaveLength(2);

    const d = (await (await pedir("/cards/budget-X-2026-12-09")).json()) as { explicacion: { lineas: string[]; opinion: string | null } };
    expect(d.explicacion.lineas).toHaveLength(2);
    expect(d.explicacion.opinion).toBeNull();

    // La primera línea viaja en la lista (el inicio la muestra bajo el KPI).
    const lista = (await (await pedir("/cards?vista=historial&tipo=budget")).json()) as { cards: { id: string; explicacion_breve: string | null }[] };
    expect(lista.cards.find((c) => c.id === "budget-X-2026-12-09")?.explicacion_breve).toBe("El reporte dice: CHASEP DIRECTO: $74,028 (24.0%).");
    expect(lista.cards.find((c) => c.id === "budget-D-2026-12-06")?.explicacion_breve).toBeNull();

    // Una segunda vuelta no repite.
    expect(await revisarExplicaciones(E, AHORA)).toEqual([]);
  });

  it("no toca otros tipos, lo importado ni lo viejo", async () => {
    await reporte("tmr-1", "tmr_flyer", "2026-12-09T10:00:00-06:00", "algo 50", [{ nombre: "a.png", mime: "image/png", datos: "x" }]);
    await reporte("compras-viejo", "compras", "2026-11-20T10:00:00-06:00", "Compras $1,000", [{ nombre: "c.pdf", mime: "application/pdf", datos: "y" }]);
    await ingestar({ id: "compras-imp", tipo: "compras", fecha: "2026-12-09T10:00:00-06:00", generado: "2026-12-09T10:00:00-06:00", kpi: "x 20", importado: true });
    expect(await revisarExplicaciones(E, AHORA)).toEqual([]);
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("sin archivo legible no llama a Claude ni reintenta", async () => {
    await reporte("hycite-1", "hycite", "2026-12-09T10:00:00-06:00", null, [{ nombre: "r.html", mime: "text/html", datos: "<p>1</p>" }]);
    await revisarExplicaciones(E, AHORA);
    expect(await filas()).toMatchObject([{ card_id: "hycite-1", explicable: 0, error: "sin archivo legible" }]);
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("una cifra que no está en el reporte no se guarda y se reintenta hasta 3 veces", async () => {
    await reporte("compras-1", "compras", "2026-12-09T10:00:00-06:00", "Compras $3,647,519 · -4.2%", [{ nombre: "c.pdf", mime: "application/pdf", datos: "pdf" }]);
    for (let i = 0; i < 4; i++) {
      forzarRespuestaClaude(mensajeClaude(JSON.stringify({ explicable: true, lineas: ["Forza bajó 12% por menos órdenes en Bosques."], cifras: ["-4.2%"] })));
      await revisarExplicaciones(E, AHORA);
    }
    expect(await filas()).toMatchObject([{ card_id: "compras-1", lineas: null, explicable: null, intentos: 3 }]);
    expect((await filas())[0].error).toContain("cifra sin respaldo: 12 ·");
    expect(peticionesClaude()).toHaveLength(3);
  });

  it("archivos nuevos: se vuelve a explicar y se borra la opinión", async () => {
    await reporte("ice-1", "icebreakers", "2026-12-08T10:00:00-06:00", "CHASEP 12 · año 962", [{ nombre: "i.pdf", mime: "application/pdf", datos: "v1" }]);
    await revisarExplicaciones(E, AHORA);
    expect((await pedir("/cards/ice-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) })).status).toBe(200);
    await reporte("ice-1", "icebreakers", "2026-12-08T10:00:00-06:00", "CHASEP 15 · año 965", [{ nombre: "i.pdf", mime: "application/pdf", datos: "v2" }]);
    const antes = (await (await pedir("/cards/ice-1")).json()) as { explicacion: unknown };
    expect(antes.explicacion).toBeNull(); // la de la versión 1 ya no se muestra
    await revisarExplicaciones(E, AHORA);
    const d = (await (await pedir("/cards/ice-1")).json()) as { explicacion: { lineas: string[]; opinion: string | null } };
    expect(d.explicacion.lineas[0]).toContain("CHASEP 15");
    expect(d.explicacion.opinion).toBeNull();
  });

  it("las marcadas como incorrectas viajan como ejemplos", async () => {
    await reporte("ice-1", "icebreakers", "2026-12-08T09:00:00-06:00", "CHASEP 12", [{ nombre: "i.pdf", mime: "application/pdf", datos: "a" }]);
    await revisarExplicaciones(E, AHORA);
    await pedir("/cards/ice-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) });
    await reporte("ice-2", "icebreakers", "2026-12-09T10:00:00-06:00", "CHASEP 20", [{ nombre: "j.pdf", mime: "application/pdf", datos: "b" }]);
    await revisarExplicaciones(E, AHORA);
    const p = peticionesClaude().at(-1) as { messages: { content: { type: string; text?: string }[] }[] };
    const texto = p.messages[0].content.map((b) => b.text ?? "").join("\n");
    expect(texto).toContain("marcó como incorrectas");
    expect(texto).toContain("El reporte dice: CHASEP 12.");
  });
});

describe("PATCH /cards/:id/explicacion", () => {
  it("marca y deshace; sin explicación da 404 y sin sesión 401", async () => {
    await reporte("q-1", "quincena", "2026-12-09T10:00:00-06:00", "x 50", []);
    expect((await pedir("/cards/q-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) })).status).toBe(404);
    await reporte("bc-1", "bootcamp_corte", "2026-12-09T10:00:00-06:00", "Registrados 28", [{ nombre: "b.png", mime: "image/png", datos: "p" }]);
    await revisarExplicaciones(E, AHORA);
    const si = await pedir("/cards/bc-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) });
    const marcada = (await si.json()) as { explicacion: { opinion: string }; explicacion_breve: string | null };
    expect(marcada.explicacion.opinion).toBe("no");
    expect(marcada.explicacion_breve).toBeNull(); // la marcada no sale en el inicio
    const no = await pedir("/cards/bc-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: null }) });
    expect(((await no.json()) as { explicacion: { opinion: string | null } }).explicacion.opinion).toBeNull();
    expect((await pedir("/cards/bc-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: "si" }) })).status).toBe(400);
    auth = {};
    expect((await pedir("/cards/bc-1/explicacion", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) })).status).toBe(401);
  });
});
