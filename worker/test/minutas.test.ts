import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { cuentaAcciones, sinRepetidas, MAX_MINUTAS } from "../src/minutas";
import type { ArchivoIngest } from "../src/tipos";
import { ingestar, pedir, sesionDePrueba, subirArchivo } from "./ayudas";

let auth: Record<string, string>;
async function archivo(nombre: string, contenido: string, mime = "application/pdf"): Promise<ArchivoIngest> {
  const sha256 = await subirArchivo(contenido, mime);
  return { nombre, sha256, mime, bytes: new TextEncoder().encode(contenido).byteLength };
}
const fecha = (d: number, h = 9) => `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00-06:00`;

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM cards WHERE tipo IN ('plaud', 'bonos') OR id LIKE 'avisos-plaud-minuta-%'").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("ayudas", () => {
  it("una minuta corregida (-v2) tapa a la de antes", () => {
    expect(sinRepetidas([{ id: "a-v2" }, { id: "b" }, { id: "a" }]).map((f) => f.id)).toEqual(["a-v2", "b"]);
    expect(sinRepetidas([{ id: "a" }, { id: "a-v3" }, { id: "a-v2" }]).map((f) => f.id)).toEqual(["a-v3"]);
    const viejaYNueva = [{ id: "avisos-plaud-minuta-2026-12-14-1621" }, { id: "plaud-2026-12-14-1621" }, { id: "avisos-plaud-minuta-2026-12-10-1404" }];
    expect(sinRepetidas(viejaYNueva).map((f) => f.id)).toEqual(["plaud-2026-12-14-1621", "avisos-plaud-minuta-2026-12-10-1404"]);
  });
  it("cuenta las acciones", () => {
    expect(cuentaAcciones(JSON.stringify([{ estado: "listo", origen: "prevista" }, { estado: "falta" }]))).toEqual({ total: 2, listas: 1, faltan: 1, previstas: 1 });
    expect(cuentaAcciones("no json")).toBeNull();
    expect(cuentaAcciones(null)).toBeNull();
  });
});

describe("GET /plaud/minutas", () => {
  it("pide sesión", async () => {
    expect((await pedir("/plaud/minutas")).status).toBe(401);
  });

  it("junta las minutas viejas (avisos) y las de Plaud, sin repetidas, de la más reciente a la más vieja", async () => {
    const pdf = await archivo("Minuta.pdf", "minuta");
    await ingestar({ id: "avisos-plaud-minuta-2026-12-08-0902", tipo: "avisos", titulo: "vieja", fecha: fecha(8), archivos: [pdf] });
    await ingestar({ id: "avisos-plaud-minuta-2026-12-08-0902-v2", tipo: "avisos", titulo: "corregida", fecha: fecha(8, 10), archivos: [pdf] });
    await ingestar({ id: "avisos-otro-2026-12-09", tipo: "avisos", titulo: "no es minuta", fecha: fecha(9) });
    await ingestar({ id: "plaud-2026-12-15-1000", tipo: "plaud", titulo: "nueva", fecha: fecha(15), archivos: [pdf], acciones: [{ texto: "Hacer algo", estado: "listo" }] as never });
    const r = await (await pedir("/plaud/minutas", { headers: auth })).json<{ minutas: any[] }>();
    expect(r.minutas.map((m) => m.titulo)).toEqual(["nueva", "corregida"]);
    expect(r.minutas[0]).toMatchObject({ vieja: false, acciones: { total: 1, listas: 1 }, minuta: { nombre: "Minuta.pdf" } });
    expect(r.minutas[0].minuta.url).toMatch(/\/f\//);
    expect(r.minutas[1]).toMatchObject({ vieja: true, acciones: null });
  });

  it("trae a lo más 10", async () => {
    for (let d = 1; d <= MAX_MINUTAS + 2; d++) await ingestar({ id: `plaud-2026-12-${d}`, tipo: "plaud", fecha: fecha(d), acciones: [] as never });
    const r = await (await pedir("/plaud/minutas", { headers: auth })).json<{ minutas: any[] }>();
    expect(r.minutas).toHaveLength(MAX_MINUTAS);
    expect(r.minutas[0].id).toBe(`plaud-2026-12-${MAX_MINUTAS + 2}`);
  });
});

describe("GET /bonos/ultimo", () => {
  // Con la contraseña de Mis bonos (bonos-pin.test.ts): cada prueba la crea y abre.
  let conLlave: Record<string, string>;
  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM config WHERE clave = 'bonos_pin'").run();
    const post = (ruta: string) => pedir(ruta, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ pin: "4821" }) });
    await post("/bonos/pin");
    conLlave = { ...auth, "X-Bonos-Llave": (await (await post("/bonos/abrir")).json<{ llave: string }>()).llave };
  });

  it("pide sesión", async () => {
    expect((await pedir("/bonos/ultimo")).status).toBe(401);
  });

  it("sin tarjetas: null", async () => {
    expect(await (await pedir("/bonos/ultimo", { headers: conLlave })).json()).toEqual({ ultimo: null, anteriores: [] });
  });

  it("la más reciente con su HTML y su PDF, y las anteriores", async () => {
    const pdf = await archivo("Mis_Bonos_NL_2026-12-21.pdf", "pdf");
    const html = await archivo("Mis_Bonos_NL_2026-12-21.html", "<p>hola</p>", "text/html");
    await ingestar({ id: "bonos-2026-12-14", tipo: "bonos", titulo: "14-dic", fecha: fecha(14) });
    await ingestar({ id: "bonos-2026-12-21", tipo: "bonos", titulo: "21-dic", fecha: fecha(21), archivos: [pdf, html], kpi: "Bono: $1", pie: "texto" });
    const r = await (await pedir("/bonos/ultimo", { headers: conLlave })).json<any>();
    expect(r.ultimo).toMatchObject({ id: "bonos-2026-12-21", kpi: "Bono: $1", pie: "texto", html: { nombre: "Mis_Bonos_NL_2026-12-21.html" }, pdf: { nombre: "Mis_Bonos_NL_2026-12-21.pdf" } });
    expect(r.anteriores.map((a: any) => a.id)).toEqual(["bonos-2026-12-14"]);
  });
});
