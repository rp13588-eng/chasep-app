// Parámetros financieros: lector de xlsx, lectura de los formatos, carga, rutas y lectura desde Gmail (simulado).
// Todos los Excel se arman aquí con datos inventados.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { leerXlsx, type Celda } from "../src/xlsx";
import { leerAsunto, leerFortalecimiento, leerInforme } from "../src/financiero-lectura";
import { revisarFinanciero } from "../src/financiero";
import { agregarSimulado, reiniciarSimulado } from "../src/gmail-simulado";
import { aBase64Url } from "../src/util";
import { conToken, sesionDePrueba } from "./ayudas";

// ---------- Armar un .xlsx ----------
const enc = new TextEncoder();
async function zip(archivos: Record<string, string>, comprimir = false): Promise<Uint8Array> {
  const partes: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let off = 0;
  for (const [nombre, contenido] of Object.entries(archivos)) {
    const crudo = enc.encode(contenido);
    const datos = comprimir
      ? new Uint8Array(await new Response(new Blob([crudo]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer())
      : crudo;
    const n = enc.encode(nombre);
    const local = new Uint8Array(30 + n.length);
    const dl = new DataView(local.buffer);
    dl.setUint32(0, 0x04034b50, true); dl.setUint16(8, comprimir ? 8 : 0, true);
    dl.setUint32(18, datos.length, true); dl.setUint32(22, crudo.length, true); dl.setUint16(26, n.length, true);
    local.set(n, 30);
    const cen = new Uint8Array(46 + n.length);
    const dc = new DataView(cen.buffer);
    dc.setUint32(0, 0x02014b50, true); dc.setUint16(10, comprimir ? 8 : 0, true);
    dc.setUint32(20, datos.length, true); dc.setUint32(24, crudo.length, true); dc.setUint16(28, n.length, true); dc.setUint32(42, off, true);
    cen.set(n, 46);
    partes.push(local, datos);
    central.push(cen);
    off += local.length + datos.length;
  }
  const tam = central.reduce((a, c) => a + c.length, 0);
  const fin = new Uint8Array(22);
  const df = new DataView(fin.buffer);
  df.setUint32(0, 0x06054b50, true); df.setUint16(8, central.length, true); df.setUint16(10, central.length, true);
  df.setUint32(12, tam, true); df.setUint32(16, off, true);
  const todo = [...partes, ...central, fin];
  const r = new Uint8Array(todo.reduce((a, p) => a + p.length, 0));
  let i = 0;
  for (const p of todo) { r.set(p, i); i += p.length; }
  return r;
}
const letra = (j: number) => String.fromCharCode(65 + j);
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
/** Un libro con una hoja. `prefijo`: etiquetas <x:…> y textos en línea, como los Excel de 2025. */
async function libro(filas: Celda[][], op: { prefijo?: boolean; comprimir?: boolean } = {}): Promise<Uint8Array> {
  const x = op.prefijo ? "x:" : "";
  const compartidos: string[] = [];
  const filasXml = filas.map((f, i) => `<${x}row r="${i + 1}">${f.map((v, j) => {
    if (v === null) return "";
    const ref = op.prefijo ? "" : ` r="${letra(j)}${i + 1}"`;
    if (typeof v === "number") return `<${x}c${ref}><${x}v>${v}</${x}v></${x}c>`;
    if (op.prefijo) return `<${x}c t="inlineStr"><${x}is><${x}t>${esc(v)}</${x}t></${x}is></${x}c>`;
    compartidos.push(v);
    return `<c${ref} t="s"><v>${compartidos.length - 1}</v></c>`;
  }).join("")}</${x}row>`).join("");
  // Con prefijo no hay r="": las celdas vacías se rellenan para que cada columna quede en su lugar.
  const filasPrefijo = filas.map((f) => `<x:row>${f.map((v) => (v === null ? `<x:c/>` : typeof v === "number" ? `<x:c><x:v>${v}</x:v></x:c>` : `<x:c t="inlineStr"><x:is><x:t>${esc(v)}</x:t></x:is></x:c>`)).join("")}</x:row>`).join("");
  const hoja = op.prefijo
    ? `<?xml version="1.0"?><x:worksheet xmlns:x="m"><x:sheetData>${filasPrefijo}</x:sheetData></x:worksheet>`
    : `<?xml version="1.0"?><worksheet><sheetData>${filasXml}</sheetData></worksheet>`;
  return zip({
    "xl/workbook.xml": `<workbook><sheets><sheet name="Hoja" sheetId="1" r:id="rId9"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId9" Type="worksheet" Target="${op.prefijo ? "/xl/worksheets/hoja.xml" : "worksheets/hoja.xml"}"/></Relationships>`,
    ...(compartidos.length ? { "xl/sharedStrings.xml": `<sst>${compartidos.map((t) => `<si><t>${esc(t)}</t></si>`).join("")}</sst>` } : {}),
    "xl/worksheets/hoja.xml": hoja,
  }, op.comprimir);
}

// ---------- Datos inventados ----------
const KPI_C: Celda[][] = [
  [null, null, "Financiamiento", null, "Reserva", null, "Morosidad 0-30", null, "Morosidad 31+", null, "Cesiones", null, "Mark Up"],
  [null, null, 0.4, null, 0.25, null, 0.1, null, 0.05, null, 0.02, null, 3.1],
  [null, null, ">=80%", null, ">=20%", null, "<=10%", null, "<=7%", null, "<=1.20%", null, ">=3.2"],
];
const CAB_C = ["Cliente", "Periodo", "Premier", "Dist#", "Cuentas por cobrar (MXN)", "Ordenes Cash", "Total Cash (USD)", "Ordenes Financiadas",
  "Total Financiado (USD)", "Total Ordenes", "Financiamiento", "Reserva (Nivel 1-9)", "Morosidad 0-30", "Morosidad 31+", "Cesiones", "Mark Up"];
const FORMATO_C: Celda[][] = [
  ...KPI_C,
  CAB_C,
  ["MX", 202609, 13588, 11111, 1000, 3, 10, 1, 5, 4, 0.25, 0.2, 0.1, 0.05, 0.01, 3.5],
  ["MX", 202610, 13588, 22222, 3000, 1, 10, 3, 5, 4, 0.75, 0.3, 0, 0.1, 0, 3],
  ["MX", 202609, 99999, 33333, 9000, 1, 1, 1, 1, 2, 0.5, 0.5, 0.5, 0.5, 0.5, 5],
  ["Total", null, null, null, 4000, 4, 20, 4, 10, 8, null, null, null, null, null, null],
];
const CAB_A = ["Order Client", "Premier Nr", "Premier Name", "Distr. Nr", "Distr. Name", "Cash Orders", "Financed Orders", "Total Cash Amounts (USD)", "Total Amount Financed (USD)", "Amount Financed %"];
const FORMATO_A: Celda[][] = [CAB_A, ["MX", "13588", "T", "11111", "UNO", 3, 1, 10, 5, 0.3], ["MX", "13588", "T", "22222", "DOS", 1, 3, 1, 9, 0.9]];
const FORT = (conRiesgo: boolean): Celda[][] => [
  ["PNL", "Sponsor", "Distribuidor", "Rank", ...(conRiesgo ? ["At Risk Status"] : []), "Total Receivables LOC", "Reserve Balance LOC", "Actual Reserves %", "Avg 6 Mo Chargeback %"],
  ["13588", "1", "11111 - UNO", "DJ", ...(conRiesgo ? ["At Risk"] : []), 1000, 120, 0.12, 0.02],
  ["13588", "1", "22222 - DOS", "Blue", ...(conRiesgo ? [null] : []), 2000, 300, 0.15, 0],
];

describe("leerXlsx", () => {
  it("lee textos compartidos, números, huecos y entidades", async () => {
    const f = await leerXlsx(await libro([["A & B", null, 3.5], [null, "x"]]));
    expect(f).toEqual([["A & B", null, 3.5], [null, "x"]]);
  });
  it("comprimido y con prefijos <x:…>, textos en línea y sin referencias", async () => {
    const f = await leerXlsx(await libro([["Uno", null, 2], ["Dos"]], { prefijo: true, comprimir: true }));
    expect(f).toEqual([["Uno", null, 2], ["Dos"]]);
  });
  it("un archivo que no es xlsx da error", async () => {
    await expect(leerXlsx(enc.encode("hola"))).rejects.toThrow(/xlsx/);
  });
});

describe("leerAsunto", () => {
  it("reconoce informe mensual, anual, reenvío de MEJAB y fortalecimiento", () => {
    expect(leerAsunto("Informe de Financiamiento Septiembre 2026 - 13588-CHASEP ENTERPRISE")).toEqual({ tipo: "informe", red: "chasep", periodo: "2026-09", anual: false });
    expect(leerAsunto("Fwd: Informe de Financiamiento Junio 2026 - 29365-MEJAB ENTERPRISES")).toMatchObject({ red: "mejab", periodo: "2026-06" });
    expect(leerAsunto("Fwd: Informe de Financiamiento 2025 - Territorio 13588 CHASEP")).toMatchObject({ anual: true, periodo: null });
    expect(leerAsunto("Información para el fortalecimiento de su red | MX PNL 13588 CHASEP")).toEqual({ tipo: "fortalecimiento", red: "chasep" });
    expect(leerAsunto("Re: Porcentajes Financiamiento")).toBeNull();
    expect(leerAsunto("Informe de Financiamiento Otoño 2026 - 13588")).toBeNull();
  });
});

describe("leerInforme", () => {
  it("formato C: KPI del bloque, solo filas del territorio y periodo del asunto (o el menor de la tabla)", () => {
    const r = leerInforme(FORMATO_C, "chasep", "2026-09")!;
    expect(r.formato).toBe("C");
    expect(r.territorio).toMatchObject({ periodo: "2026-09", financiamiento: 40, reserva: 25, mor030: 10, mor31: 5, cesiones: 2, markup: 3.1, cxc: 4000, ord_fin: 4, ord_tot: 8, fuente: "excel" });
    expect(r.dists.map((d) => d.dist)).toEqual(["11111", "22222"]);
    expect(r.dists[0]).toMatchObject({ periodo: "2026-09", financiamiento: 25, reserva: 20, mor030: 10, mor31: 5, cesiones: 1, markup: 3.5 });
    expect(leerInforme(FORMATO_C, "chasep", null)!.territorio!.periodo).toBe("2026-09");
  });
  it("formatos A y B: financiamiento por órdenes", () => {
    const a = leerInforme(FORMATO_A, "chasep", "2025-07")!;
    expect(a.formato).toBe("A");
    expect(a.territorio).toMatchObject({ financiamiento: 50, ord_fin: 4, ord_tot: 8, reserva: null, fuente: "calculado" });
    expect(a.dists.map((d) => d.financiamiento)).toEqual([25, 75]);
    const b = leerInforme([[...CAB_A.slice(0, 7), "Total Orders"], ["MX", "13588", "T", "11111", "UNO", 1, 1, 10]], "chasep", "2025-11")!;
    expect(b.formato).toBe("B");
    expect(b.dists[0]).toMatchObject({ ord_tot: 10, financiamiento: 10 });
  });
  it("pivote: una tasa por distribuidor y mes, sin la columna Total", () => {
    const r = leerInforme([["Year", 2024, null, 2025], ["Month", "Dec", "Total", "Jan"], ["Distributor Number & Name", "Financing Rate", "Financing Rate", "Financing Rate"], ["11111-UNO", 0.5, 0.6, 0.25]], "chasep", null)!;
    expect(r.formato).toBe("pivote");
    expect(r.dists.map((d) => [d.periodo, d.financiamiento])).toEqual([["2024-12", 50], ["2025-01", 25]]);
  });
  it("anual no guarda nada; un Excel desconocido da null", () => {
    expect(leerInforme(FORMATO_C, "chasep", null, true)).toEqual({ formato: "anual", territorio: null, dists: [] });
    expect(leerInforme([["Hola"]], "chasep", "2026-01")).toBeNull();
  });
});

describe("leerFortalecimiento", () => {
  it("\"Not At Risk\" no cuenta como en riesgo", () => {
    const f = FORT(true);
    f[2][4] = "Not At Risk";
    expect(leerFortalecimiento(f, "2026-10-06").map((x) => x.en_riesgo)).toEqual([true, false]);
  });
  it("con la columna At Risk Status la usa tal cual", () => {
    const r = leerFortalecimiento(FORT(true), "2026-10-06");
    expect(r.map((x) => [x.dist, x.en_riesgo, x.calculado, x.reserva_pct])).toEqual([["11111", true, false, 12], ["22222", false, false, 15]]);
  });
  it("sin la columna: en riesgo si la reserva real es menor a 15 % (redondeada) o viene en NaN (sin cartera)", () => {
    const f = [...FORT(false), ["13588", "1", "33333 - TRES", "DJ", 0, 0, "NaN", 0], ["13588", "1", "44444 - CUATRO", "DJ", 500, 75, 0.14999999999605979, 0]];
    const r = leerFortalecimiento(f, "2026-05-07");
    expect(r.map((x) => [x.dist, x.en_riesgo, x.calculado, x.reserva_pct])).toEqual([["11111", true, true, 12], ["22222", false, true, 15], ["33333", true, true, null], ["44444", false, true, 15]]);
  });
});

// ---------- Rutas ----------
let auth: Record<string, string>;
const E = { ...env, CORREO_SIMULADO: "1" } as Cloudflare.Env;
const pedir = (ruta: string, init: RequestInit = {}, e: Cloudflare.Env = env) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init, e));
const cargar = (cuerpo: unknown) => pedir("/ingest/financiero/cargar", { method: "POST", headers: conToken({ "Content-Type": "application/json" }), body: JSON.stringify(cuerpo) });
const datos = async () => (await (await pedir("/financiero", { headers: auth })).json()) as any;

beforeEach(async () => {
  await env.DB.batch(["fin_territorio", "fin_dist", "fin_riesgo", "fin_correos", "hist_dist", "hist_compania", "hist_sub", "correo_cuenta"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  reiniciarSimulado();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("GET /financiero y carga", () => {
  it("pide sesión y token", async () => {
    expect((await pedir("/financiero")).status).toBe(401);
    expect((await pedir("/ingest/financiero/cargar", { method: "POST", body: "{}" })).status).toBe(401);
  });

  it("carga informes, riesgo y lo leído de una imagen; la app recibe todo con la estructura", async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('SUB A', 'CHASEP')"),
      env.DB.prepare("INSERT INTO hist_compania (id, nombre, sub) VALUES ('11111', 'Compañía Uno', 'SUB A')"),
      env.DB.prepare("INSERT INTO hist_dist (dist, nombre, sub, compania) VALUES ('11111', 'Dist Uno', 'SUB A', '11111'), ('22222', 'Dist Dos', 'SUB A', '11111')"),
    ]);
    const r = await cargar({
      informes: [{ informe: leerInforme(FORMATO_C, "chasep", "2026-09"), llego: "2026-10-14" }],
      riesgo: leerFortalecimiento(FORT(true), "2026-10-06"),
      territorio: [{ red: "chasep", periodo: "2023-01", financiamiento: 50, fuente: "grafica" }, { red: "mejab", periodo: "2026-03", financiamiento: 45, aprobacion: 88, fuente: "imagen", llego: "2026-04-09" }],
    });
    expect(r.status).toBe(200);
    const d = await datos();
    expect(d.territorio.map((t: any) => [t.red, t.periodo, t.fuente, t.financiamiento, t.llego])).toEqual([["chasep", "2023-01", "grafica", 50, null], ["chasep", "2026-09", "excel", 40, "2026-10-14"], ["mejab", "2026-03", "imagen", 45, "2026-04-09"]]);
    expect(d.territorio[2].aprobacion).toBe(88);
    expect(d.distribuidores.campos).toEqual(["red", "periodo", "dist", "cxc", "ord_fin", "ord_tot", "financiamiento", "reserva", "mor030", "mor31", "cesiones", "markup"]);
    expect(d.distribuidores.filas[0]).toEqual(["chasep", "2026-09", "11111", 1000, 1, 4, 25, 20, 10, 5, 1, 3.5]);
    expect(d.riesgo.filas[0]).toEqual(["2026-10-06", "11111", true, false, 1000, 12, 2]);
    expect(d.estructura["11111"]).toEqual({ nombre: "Dist Uno", sub: "SUB A", compania: "11111", compania_nombre: "Compañía Uno", red: "CHASEP" });
    expect(d.territorio[1].dist_dudoso).toBe(false);
  });

  it("lo leído de una imagen no lo pisa el Excel; un mes dudoso no guarda detalle; el pivote no pisa un mes ya leído", async () => {
    await cargar({ territorio: [{ red: "chasep", periodo: "2026-09", financiamiento: 33.3, reserva: 21, fuente: "imagen", dist_dudoso: true }] });
    await cargar({ informes: [{ informe: leerInforme(FORMATO_C, "chasep", "2026-09") }] });
    let d = await datos();
    expect(d.territorio[0]).toMatchObject({ fuente: "imagen", financiamiento: 33.3, reserva: 21, dist_dudoso: true, mor030: null });
    expect(d.distribuidores.filas).toHaveLength(0);
    // Las cifras de la imagen otra vez, sin la marca: el mes sigue dudoso.
    await cargar({ territorio: [{ red: "chasep", periodo: "2026-09", financiamiento: 33.3, fuente: "imagen" }] });
    expect((await datos()).territorio[0].dist_dudoso).toBe(true);
    await env.DB.prepare("DELETE FROM fin_territorio").run();
    await cargar({ informes: [{ informe: leerInforme(FORMATO_C, "chasep", "2026-09") }] });
    d = await datos();
    expect(d.distribuidores.filas).toHaveLength(2);
    const piv = leerInforme([["Year", 2026], ["Month", "Sep"], ["Distributor Number & Name", "Financing Rate"], ["11111-UNO", 0.99]], "chasep", null)!;
    await cargar({ informes: [{ informe: piv }] });
    expect((await datos()).distribuidores.filas[0][6]).toBe(25);
  });

  it("la gráfica sobre un mes leído del Excel solo cambia el financiamiento; sola, deja una fila de gráfica", async () => {
    await cargar({ informes: [{ informe: leerInforme(FORMATO_A, "chasep", "2025-07"), llego: "2025-08-06" }] });
    await cargar({ territorio: [{ red: "chasep", periodo: "2025-07", financiamiento: 44, fuente: "grafica" }, { red: "chasep", periodo: "2025-12", financiamiento: 45, fuente: "grafica" }] });
    const d = await datos();
    expect(d.territorio.map((t: any) => [t.periodo, t.fuente, t.financiamiento, t.ord_tot, t.llego])).toEqual([["2025-07", "calculado", 44, 8, "2025-08-06"], ["2025-12", "grafica", 45, null, null]]);
  });

  it("marca dudoso el mes cuyo Excel trae distribuidores que no están en la hoja", async () => {
    await env.DB.prepare("INSERT INTO hist_dist (dist, nombre) VALUES ('11111', 'Uno')").run();
    const filas = [...KPI_C, CAB_C, ...["11111", "50001", "50002", "50003", "50004"].map((d) => ["MX", 202606, 13588, Number(d), 10, 1, 1, 1, 1, 2, 0.5, 0.2, 0, 0, 0, 3] as Celda[])];
    await cargar({ informes: [{ informe: leerInforme(filas, "chasep", "2026-06") }] });
    const d = await datos();
    expect(d.territorio[0].dist_dudoso).toBe(true);
    expect(d.distribuidores.filas).toEqual([]);
  });

  it("rechaza filas inválidas", async () => {
    expect((await cargar({ territorio: [{ red: "otra", periodo: "2026-01", fuente: "imagen" }] })).status).toBe(400);
    expect((await cargar({ territorio: [{ red: "chasep", periodo: "2026-13", fuente: "imagen" }] })).status).toBe(400);
    expect((await cargar({ territorio: [{ red: "chasep", periodo: "2026-01", fuente: "excel" }] })).status).toBe(400);
    expect((await cargar({ territorio: [{ red: "chasep", periodo: "2026-01", fuente: "imagen", llego: "ayer" }] })).status).toBe(400);
    expect((await cargar({ riesgo: [{ fecha: "2026-01-01", dist: "x", en_riesgo: true, calculado: false }] })).status).toBe(400);
    expect((await cargar({ informes: [{ informe: { formato: "C", territorio: null, dists: [{ red: "chasep", periodo: "2026-01", dist: "11111", financiamiento: "mucho" }] } }] })).status).toBe(400);
  });
});

describe("lectura desde Gmail (simulado)", () => {
  async function conectarGmail() {
    const r = await pedir("/correo/conectar", { method: "POST", headers: auth }, E);
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
    expect((await pedir(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`, { headers: auth }, E)).status).toBe(200);
  }
  const correo = (id: string, asunto: string, horas: number, adjunto?: { nombre: string; datos: string }) =>
    agregarSimulado({ id, de: "servicios@hycite.ejemplo", asunto, extracto: "Adjunto el informe.", horas, cat: "principal", no_leido: false, estrella: false, adjunto });
  const procesar = (cuerpo: unknown) => pedir("/ingest/financiero/procesar", { method: "POST", headers: conToken({ "Content-Type": "application/json" }), body: JSON.stringify(cuerpo) }, E);

  it("lee informe, fortalecimiento y uno sin Excel; no repite; el cron lee uno al minuto 30", async () => {
    await conectarGmail();
    correo("f1", "Informe de Financiamiento Septiembre 2026 - 13588-CHASEP ENTERPRISE", 48, { nombre: "13588.xlsx", datos: aBase64Url(await libro(FORMATO_C, { comprimir: true })) });
    correo("f2", "Información para el fortalecimiento de su red | MX PNL 13588", 24, { nombre: "13588_MX.xlsx", datos: aBase64Url(await libro(FORT(true))) });
    correo("f3", "Fwd: Informe de Financiamiento Marzo 2026 - 29365-MEJAB", 12, { nombre: "imagen.png", datos: "AAAA" });
    const r1 = (await (await procesar({ max: 5 })).json()) as any;
    expect(r1.faltan).toBe(1); // tope de 2 por llamada
    const r = { leidos: [...r1.leidos, ...((await (await procesar({ max: 2 })).json()) as any).leidos] };
    expect(r.leidos.map((l: any) => [l.id, l.estado, l.periodo])).toEqual([["f1", "ok", "2026-09"], ["f2", "ok", expect.any(String)], ["f3", "sin_excel", "2026-03"]]);
    const d = await datos();
    expect(d.territorio[0]).toMatchObject({ red: "chasep", periodo: "2026-09", financiamiento: 40 });
    expect(d.riesgo.filas).toHaveLength(2);
    expect(d.correos.map((x: any) => x.estado)).toEqual(["ok", "ok", "sin_excel"]);
    expect(((await (await procesar({ max: 5 })).json()) as any).leidos).toEqual([]);

    correo("f4", "Informe de Financiamiento Octubre 2026 - 13588-CHASEP ENTERPRISE", 2, { nombre: "13588.xlsx", datos: aBase64Url(await libro(FORMATO_C)) });
    await revisarFinanciero(E, Date.UTC(2026, 11, 14, 15, 20));
    expect(await env.DB.prepare("SELECT count(*) AS n FROM fin_correos").first("n")).toBe(3);
    await revisarFinanciero(E, Date.UTC(2026, 11, 14, 15, 30));
    expect(await env.DB.prepare("SELECT estado FROM fin_correos WHERE id = 'f4'").first("estado")).toBe("ok");
  });

  it("sin correos en los 45 días (Gmail responde vacío): procesar no truena y el cron tampoco", async () => {
    await conectarGmail();
    correo("v1", "Informe de Financiamiento Septiembre 2026 - 13588-CHASEP ENTERPRISE", 24 * 60, { nombre: "13588.xlsx", datos: "x" });
    const r = await procesar({ max: 1 });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ leidos: [], faltan: 0 });
    await revisarFinanciero(E, Date.UTC(2026, 11, 14, 15, 30));
    expect(await env.DB.prepare("SELECT count(*) AS n FROM fin_correos").first("n")).toBe(0);
  });

  it("sin Gmail conectado: procesar responde 409 y el cron no hace nada", async () => {
    expect((await procesar({})).status).toBe(409);
    await revisarFinanciero(E, Date.UTC(2026, 11, 14, 15, 30));
    expect(await env.DB.prepare("SELECT count(*) AS n FROM fin_correos").first("n")).toBe(0);
  });

  it("el informe anual no se baja ni se lee; un Excel que no se entiende queda como error", async () => {
    await conectarGmail();
    correo("a1", "Fwd: Informe de Financiamiento 2025 - Territorio 13588 CHASEP", 5, { nombre: "anual.xlsx", datos: "no-es-xlsx" });
    correo("a2", "Informe de Financiamiento Agosto 2026 - 13588-CHASEP ENTERPRISE", 4, { nombre: "13588.xlsx", datos: aBase64Url(await libro([["Hola"]])) });
    const r = (await (await procesar({ max: 2 })).json()) as any;
    expect(r.leidos.map((l: any) => [l.id, l.estado, l.detalle])).toEqual([["a1", "anual", null], ["a2", "error", "formato de Excel desconocido"]]);
  });
});
