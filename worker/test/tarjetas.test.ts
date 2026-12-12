import { beforeAll, describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { ingestar, pedir, sesionDePrueba, subirArchivo } from "./ayudas";
import type { ArchivoIngest, DetalleCard, ResumenCard } from "../src/tipos";

type Lista = { cards: ResumenCard[]; siguiente: string | null; por_reenviar: number };

let token: string;
beforeAll(async () => {
  token = await sesionDePrueba();
});

const get = (ruta: string) => pedir(ruta, { headers: { Authorization: `Bearer ${token}` } });
const lista = async (qs: string): Promise<Lista> => {
  const r = await get(`/cards?${qs}`);
  expect(r.status).toBe(200);
  return (await r.json()) as Lista;
};

async function archivo(nombre: string, contenido: string, mime: string): Promise<ArchivoIngest> {
  return { nombre, sha256: await subirArchivo(contenido, mime), mime, bytes: new TextEncoder().encode(contenido).byteLength };
}

/** Marca única por prueba: se busca con q para aislar las tarjetas sembradas. */
const marca = (s: string) => `zz${s}${crypto.randomUUID().slice(0, 8).replace(/-/g, "")}`;

describe("GET /cards y GET /cards/:id", () => {
  it("ordena por fecha descendente y el cursor no repite ni salta", async () => {
    const m = marca("orden");
    const esperadas: string[] = [];
    // 35 tarjetas; las últimas 6 comparten la misma fecha (empate resuelto por id).
    for (let i = 0; i < 35; i++) {
      const id = `${m}-${String(i).padStart(2, "0")}`;
      const minuto = i < 29 ? String(i).padStart(2, "0") : "40";
      const r = await ingestar({ id, titulo: `Tarjeta ${m}`, fecha: `2026-11-20T10:${minuto}:00Z`, destinos: ["Grupo Prueba"] });
      expect(r.status).toBe(201);
      esperadas.push(id);
    }
    // fecha DESC, id DESC
    const fechaDe = (id: string) => (Number(id.slice(-2)) < 29 ? Number(id.slice(-2)) : 40);
    esperadas.sort((a, b) => fechaDe(b) - fechaDe(a) || (a < b ? 1 : -1));

    const p1 = await lista(`q=${m}`);
    expect(p1.cards).toHaveLength(30);
    expect(p1.siguiente).not.toBeNull();
    const p2 = await lista(`q=${m}&cursor=${p1.siguiente}`);
    expect(p2.cards).toHaveLength(5);
    expect(p2.siguiente).toBeNull();
    expect([...p1.cards, ...p2.cards].map((c) => c.id)).toEqual(esperadas);

    // Paginar de a 4 con empates en el corte tampoco repite ni salta.
    const vistos: string[] = [];
    let cursor: string | null = null;
    do {
      const p: Lista = await lista(`q=${m}&limite=4${cursor ? `&cursor=${cursor}` : ""}`);
      vistos.push(...p.cards.map((c) => c.id));
      cursor = p.siguiente;
    } while (cursor);
    expect(vistos).toEqual(esperadas);
  });

  it("filtro por_reenviar y contador por_reenviar", async () => {
    const m = marca("filtro");
    const antes = (await lista("limite=1")).por_reenviar;
    await ingestar({ id: `${m}-a`, titulo: m, destinos: ["G1"] });
    await ingestar({ id: `${m}-b`, titulo: m, destinos: ["G1"], estado_inicial: "reenviada" });
    await ingestar({ id: `${m}-c`, titulo: m, destinos: ["G1"], en_bandeja: false });

    const todo = await lista(`q=${m}&vista=historial`);
    expect(todo.cards).toHaveLength(3);
    const por = await lista(`q=${m}&vista=historial&filtro=por_reenviar`);
    expect(por.cards.map((c) => c.id).sort()).toEqual([`${m}-a`, `${m}-c`]);
    expect(por.por_reenviar).toBe(antes + 1); // c no está en bandeja, no cuenta
    const re = await lista(`q=${m}&vista=historial&filtro=reenviadas`);
    expect(re.cards.map((c) => c.id)).toEqual([`${m}-b`]);
    // El contador no depende de los filtros.
    expect((await lista(`q=${m}&filtro=reenviadas`)).por_reenviar).toBe(antes + 1);
  });

  it("bandeja excluye en_bandeja=0; historial las incluye", async () => {
    const m = marca("bandeja");
    await ingestar({ id: `${m}-in`, titulo: m, destinos: ["G1"] });
    await ingestar({ id: `${m}-out`, titulo: m, destinos: ["G1"], en_bandeja: false });
    expect((await lista(`q=${m}&vista=bandeja`)).cards.map((c) => c.id)).toEqual([`${m}-in`]);
    const h = await lista(`q=${m}&vista=historial`);
    expect(h.cards.map((c) => c.id).sort()).toEqual([`${m}-in`, `${m}-out`]);
    expect(h.cards.find((c) => c.id === `${m}-out`)!.en_bandeja).toBe(false);
  });

  it("la búsqueda ignora acentos y mayúsculas", async () => {
    const m = marca("busca");
    await ingestar({ id: `${m}-x`, titulo: `Radiografía ${m}`, destinos: ["G1"] });
    const q = (texto: string) => lista(`q=${encodeURIComponent(texto)}`);
    expect((await q(`RADIOGRAFIA ${m}`)).cards.map((c) => c.id)).toEqual([`${m}-x`]);
    expect((await q(`radiografía ${m}`)).cards.map((c) => c.id)).toEqual([`${m}-x`]);
    // % y _ son literales, no comodines: como comodines sí coincidirían con el título.
    expect((await q(`radio%${m}`)).cards).toHaveLength(0);
    expect((await q(`radiograf_a ${m}`)).cards).toHaveLength(0);
  });

  it("desde/hasta usan días de CDMX", async () => {
    const m = marca("dias");
    const fechas: Record<string, string> = {
      antes: "2026-12-03T05:30:00Z", // 2-dic 23:30 CDMX
      inicio: "2026-12-03T06:00:00Z", // 3-dic 00:00 CDMX
      fin: "2026-12-04T05:59:00Z", // 3-dic 23:59 CDMX
      despues: "2026-12-04T06:00:00Z", // 4-dic 00:00 CDMX
    };
    for (const [k, fecha] of Object.entries(fechas)) await ingestar({ id: `${m}-${k}`, titulo: m, fecha, destinos: ["G1"] });
    const ids = async (qs: string) => (await lista(`q=${m}&${qs}`)).cards.map((c) => c.id.slice(m.length + 1)).sort();
    expect(await ids("desde=2026-12-03&hasta=2026-12-03")).toEqual(["fin", "inicio"]);
    expect(await ids("desde=2026-12-03")).toEqual(["despues", "fin", "inicio"]);
    expect(await ids("hasta=2026-12-02")).toEqual(["antes"]);
  });

  it("roja cuando lleva más de 24 h por reenviar, contadas desde generado y no desde que llegó", async () => {
    const m = marca("roja");
    const hace = (horas: number) => new Date(Date.now() - horas * 3_600_000).toISOString();
    // Como el X02 importado: se generó hace 25 h y llega al Worker ahora.
    await ingestar({ id: `${m}-vieja`, titulo: m, destinos: ["G1"], generado: hace(25) });
    await ingestar({ id: `${m}-nueva`, titulo: m, destinos: ["G1"], generado: hace(1) });
    await ingestar({ id: `${m}-vieja-ok`, titulo: m, destinos: ["G1"], generado: hace(25), estado_inicial: "reenviada" });
    // Llegó hace 25 h, pero se generó hace 1 h: todavía no.
    await ingestar({ id: `${m}-llego-antes`, titulo: m, destinos: ["G1"], generado: hace(1) });
    await env.DB.prepare("UPDATE cards SET creado = ? WHERE id = ?").bind(hace(25), `${m}-llego-antes`).run();
    const r = await lista(`q=${m}`);
    const roja = Object.fromEntries(r.cards.map((c) => [c.id, c.roja]));
    expect(roja).toEqual({
      [`${m}-vieja`]: true, [`${m}-nueva`]: false, [`${m}-vieja-ok`]: false, [`${m}-llego-antes`]: false,
    });
    expect(((await (await get(`/cards/${m}-vieja`)).json()) as DetalleCard).roja).toBe(true);
    expect(((await (await get(`/cards/${m}-llego-antes`)).json()) as DetalleCard).roja).toBe(false);
  });

  it("nuevo es true mientras visto_en es null", async () => {
    const m = marca("nuevo");
    await ingestar({ id: `${m}-a`, titulo: m, destinos: ["G1"] });
    expect((await lista(`q=${m}`)).cards[0].nuevo).toBe(true);
    await env.DB.prepare("UPDATE cards SET visto_en = ? WHERE id = ?").bind(new Date().toISOString(), `${m}-a`).run();
    expect((await lista(`q=${m}`)).cards[0].nuevo).toBe(false);
  });

  it("archivos.por_tipo cuenta por extensión", async () => {
    const m = marca("ext");
    const archivos: ArchivoIngest[] = [];
    for (let i = 0; i < 7; i++) archivos.push(await archivo(`img${i}.png`, `png ${m} ${i}`, "image/png"));
    for (let i = 0; i < 2; i++) archivos.push(await archivo(`doc${i}.pdf`, `pdf ${m} ${i}`, "application/pdf"));
    await ingestar({ id: `${m}-a`, titulo: m, destinos: ["G1"], archivos });
    const [c] = (await lista(`q=${m}`)).cards;
    expect(c.archivos).toEqual({ total: 9, por_tipo: { PNG: 7, PDF: 2 } });
    expect(c.miniatura).toBeNull();
  });

  it("detalle trae lista_archivos en orden con url absoluta /f/<token>", async () => {
    const m = marca("det");
    const miniatura = await subirArchivo(`mini ${m}`, "image/png");
    const archivos = [
      await archivo("segundo.pdf", `b ${m}`, "application/pdf"),
      await archivo("primero.png", `a ${m}`, "image/png"),
    ];
    await ingestar({
      id: `${m}-a`, titulo: m, destinos: ["Zeta", "Alfa"], archivos, miniatura: { sha256: miniatura },
      pie: "Pie ✓", texto_extra: "extra", link: "https://ejemplo.test/x", kpi: "92%", confirmacion: true,
      generado: new Date().toISOString(), // reciente: no es roja
    });
    const r = await get(`/cards/${m}-a`);
    expect(r.status).toBe(200);
    const d = (await r.json()) as DetalleCard;
    expect(d).toMatchObject({
      id: `${m}-a`, titulo: m, estado: "por_reenviar", en_bandeja: true, nuevo: true, roja: false, kpi: "92%",
      pie_editado: false, texto_extra: "extra", link: "https://ejemplo.test/x", confirmacion: true,
      visto_en: null,
      destinos: [{ destino: "Zeta", marcado_en: null }, { destino: "Alfa", marcado_en: null }],
      archivos: { total: 2, por_tipo: { PDF: 1, PNG: 1 } },
    });
    // confirmacion: true agrega, después del dashboard, el link de la página de Vanessa.
    expect(d.pie).toBe(`Pie ✓\n\n🔎 Dashboard interactivo: https://ejemplo.test/x\n\nConfírmame aquí: ${d.link_confirmacion}`);
    expect(d.link_confirmacion).toMatch(/^http:\/\/[^/]+\/q\/[A-Za-z0-9_-]{22}$/);
    expect(d.generado).toBeTruthy();
    expect(d.actualizado).toBeTruthy();
    expect(d.lista_archivos.map((a) => a.nombre)).toEqual(["segundo.pdf", "primero.png"]);
    expect(d.lista_archivos[0]).toMatchObject({ mime: "application/pdf", bytes: 2 + m.length });
    for (const a of d.lista_archivos) expect(a.url).toMatch(/^http:\/\/[^/]+\/f\/[A-Za-z0-9_-]{43}$/);
    expect(d.miniatura).toMatch(/^http:\/\/[^/]+\/f\/[A-Za-z0-9_-]{43}$/);
  });

  it("detalle de id inexistente responde 404 y sin sesión 401", async () => {
    expect((await get("/cards/no-existe")).status).toBe(404);
    expect((await pedir("/cards/no-existe")).status).toBe(401);
    expect((await pedir("/cards")).status).toBe(401);
  });

  it("parámetros inválidos responden 400 con error y campo", async () => {
    const malos: [string, string][] = [
      ["vista=otra", "vista"], ["filtro=x", "filtro"], ["limite=0", "limite"], ["limite=101", "limite"],
      ["limite=abc", "limite"], ["cursor=!!", "cursor"], ["cursor=YWJj", "cursor"], ["desde=2026-13-01", "desde"],
      ["hasta=ayer", "hasta"], ["desde=2026-12-05&hasta=2026-12-01", "desde"],
    ];
    for (const [qs, campo] of malos) {
      const r = await get(`/cards?${qs}`);
      expect(r.status, qs).toBe(400);
      expect(await r.json(), qs).toMatchObject({ campo, error: expect.any(String) });
    }
  });
});

describe("resumen de un aviso sin kpi", () => {
  const PIE = "🎙️ *Nueva nota:* Planeación brindis\n5 acciones listas para revisar\n👉 https://claude.ai/artifact/abc123";
  const RESUMEN = "🎙️ Nueva nota: Planeación brindis\n5 acciones listas para revisar";

  it("un aviso sin kpi trae en la lista y en el detalle las primeras líneas de su pie", async () => {
    const m = marca("aviso");
    const id = `avisos-${m}`;
    expect((await ingestar({ id, tipo: "avisos", titulo: `Plaud ${m}`, pie: PIE })).status).toBe(201);
    const { cards } = await lista(`q=${m}&filtro=avisos`);
    expect(cards.map((c) => [c.id, c.estado, c.kpi, c.resumen])).toEqual([[id, "aviso", null, RESUMEN]]);
    const detalle = (await (await get(`/cards/${id}`)).json()) as DetalleCard;
    expect(detalle.resumen).toBe(RESUMEN);
    expect(detalle.pie).toBe(PIE); // el pie completo sigue igual en el detalle
  });

  it("un aviso con kpi y una tarjeta que se reenvía no llevan resumen", async () => {
    const m = marca("sinresumen");
    await ingestar({ id: `avisos-${m}`, tipo: "avisos", titulo: `Aviso ${m}`, pie: PIE, kpi: "Ya resumido" });
    await ingestar({ id: `budget-${m}`, tipo: "budget", titulo: `Budget ${m}`, pie: PIE, destinos: ["Grupo Prueba"] });
    const { cards } = await lista(`q=${m}`);
    expect(cards.map((c) => [c.tipo, c.resumen]).sort()).toEqual([["avisos", null], ["budget", null]]);
  });
});

describe("grupos de la bandeja: varios tipos y GET /bandeja/resumen", () => {
  type FilaResumen = { tipo: string; n: number; nuevos: number; por_reenviar: number; ultima: { id: string; titulo: string; fecha: string } };
  const resumenTipos = async (): Promise<FilaResumen[]> => {
    const r = await get("/bandeja/resumen");
    expect(r.status).toBe(200);
    return ((await r.json()) as { tipos: FilaResumen[] }).tipos;
  };

  it("tipo acepta varios separados por coma y rechaza lo que no es un id de tipo", async () => {
    const m = marca("grupo");
    for (const tipo of ["smartick", "budget", "otros"]) {
      expect((await ingestar({ id: `${tipo}-${m}`, tipo, titulo: `${tipo} ${m}`, destinos: ["Grupo Prueba"] })).status).toBe(201);
    }
    const ids = async (qs: string) => (await lista(`q=${m}&${qs}`)).cards.map((c) => c.id).sort();
    expect(await ids("tipo=smartick,budget")).toEqual([`budget-${m}`, `smartick-${m}`]);
    expect(await ids("tipo=smartick")).toEqual([`smartick-${m}`]);
    expect(await ids("tipo=kof")).toEqual([]);
    for (const malo of ["tipo=Smartick", "tipo=a%20b", "tipo=smartick,", `tipo=${Array.from({ length: 21 }, (_, i) => `t${i}`).join(",")}`]) {
      const r = await get(`/cards?${malo}`);
      expect(r.status, malo).toBe(400);
      expect(await r.json(), malo).toMatchObject({ campo: "tipo" });
    }
  });

  it("GET /bandeja/resumen cuenta por tipo lo que está en la bandeja y trae la última tarjeta", async () => {
    expect((await pedir("/bandeja/resumen")).status).toBe(401);
    const antes = (await resumenTipos()).find((f) => f.tipo === "smartick") ?? { n: 0, nuevos: 0, por_reenviar: 0 };
    const m = marca("res");
    await ingestar({ id: `smartick-${m}-a`, tipo: "smartick", titulo: `Vieja ${m}`, fecha: "2030-01-01T10:00:00Z", destinos: ["Grupo Prueba"] });
    await ingestar({ id: `smartick-${m}-b`, tipo: "smartick", titulo: `Nueva ${m}`, fecha: "2030-01-02T10:00:00Z", destinos: ["Grupo Prueba"] });
    // Fuera de la bandeja: no cuenta.
    await ingestar({ id: `smartick-${m}-c`, tipo: "smartick", titulo: `Solo historial ${m}`, fecha: "2030-01-03T10:00:00Z", en_bandeja: false, destinos: ["Grupo Prueba"] });
    const f = (await resumenTipos()).find((x) => x.tipo === "smartick")!;
    expect(f.n - antes.n).toBe(2);
    expect(f.nuevos - antes.nuevos).toBe(2);
    expect(f.por_reenviar - antes.por_reenviar).toBe(2);
    expect(f.ultima).toEqual({ id: `smartick-${m}-b`, titulo: `Nueva ${m}`, fecha: "2030-01-02T10:00:00.000Z" });

    // Vista y reenviada: deja de contar como nueva y como por reenviar.
    const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    await pedir(`/cards/smartick-${m}-a`, { method: "PATCH", headers: auth, body: JSON.stringify({ visto: true }) });
    await pedir(`/cards/smartick-${m}-a`, { method: "PATCH", headers: auth, body: JSON.stringify({ destino: { nombre: "Grupo Prueba", marcado: true } }) });
    const g = (await resumenTipos()).find((x) => x.tipo === "smartick")!;
    expect([g.n - antes.n, g.nuevos - antes.nuevos, g.por_reenviar - antes.por_reenviar]).toEqual([2, 1, 1]);
  });
});
