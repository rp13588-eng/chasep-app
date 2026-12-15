// CHASEP Oficina con sucursales y padrón de distribuidores (15-dic-2026). Datos inventados.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { revisarOficina } from "../src/oficina/avisos";
import { fechasDeId } from "../src/oficina/calculo";
import { actualizarPadron, filasDeHoja, idDeArchivo } from "../src/oficina/padron";
import { conToken, sesionDePrueba, suscripcionDePrueba } from "./ayudas";
import { altaOficina, conOficina, espiarPush, limpiarOficina, nuevaSucursal, pedirO, silencioAlex } from "./oficina-ayudas";

const cdmx = (dia: string, hora: number, min = 0) => Date.parse(`${dia}T00:00:00Z`) + (hora + 6) * 3_600_000 + min * 60_000;
const n = async (sql: string, ...v: unknown[]) => (await env.DB.prepare(sql).bind(...v).first<{ n: number }>())!.n;
const json = async <T = Record<string, unknown>>(r: Promise<Response>) => (await r).json() as Promise<T>;
const post = (ruta: string, h: Record<string, string>, b: unknown) => pedirO(ruta, { method: "POST", headers: h, body: JSON.stringify(b) });

let alex: Record<string, string>;
let s2: number;
beforeEach(async () => {
  await limpiarOficina();
  await silencioAlex(false);
  s2 = await nuevaSucursal();
  alex = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("acceso por sucursal", () => {
  it("un equipo de Boulevares no entra a Zentrika; el código de Zentrika da un equipo de Zentrika", async () => {
    const b = await altaOficina();
    expect((await pedirO("/oficina/catalogo", { headers: conOficina(b.token, s2) })).status).toBe(403);
    expect((await pedirO("/oficina/catalogo", { headers: conOficina(b.token) })).status).toBe(200);
    const z = await altaOficina("246810", s2);
    const lista = await json<{ sucursales: { id: number; nombre: string }[]; actual: number }>(pedirO("/oficina/sucursales", { headers: conOficina(z.token) }));
    expect(lista).toEqual({ sucursales: [{ id: s2, nombre: "Zentrika" }], actual: s2 });
    expect((await pedirO("/oficina/catalogo", { headers: conOficina(z.token, 1) })).status).toBe(403);
  });

  it("el mismo equipo agrega otra sucursal con su equipo y secreto: mismo PIN, las dos en su lista", async () => {
    const b = await altaOficina("482913");
    const r = await pedirO("/oficina/admin/codigo?s=" + s2, { method: "POST", headers: alex });
    const { codigo } = await r.json<{ codigo: string }>();
    const alta = await post("/oficina/alta", { "Content-Type": "application/json" }, { codigo, equipo: b.equipo, secreto: b.secreto });
    expect(alta.status).toBe(201);
    expect(await alta.json()).toEqual({ equipo: b.equipo, sucursal: s2 });
    const entrar = await json<{ token: string }>(post("/oficina/entrar", { "Content-Type": "application/json" }, { equipo: b.equipo, secreto: b.secreto, pin: "482913" }));
    const lista = await json<{ sucursales: { id: number }[] }>(pedirO("/oficina/sucursales", { headers: conOficina(entrar.token) }));
    expect(lista.sucursales.map((x) => x.id)).toEqual([1, s2]);
    expect((await pedirO("/oficina/catalogo", { headers: conOficina(entrar.token, s2) })).status).toBe(200);
  });

  it("agregar sucursal con un secreto equivocado no gasta el código", async () => {
    const b = await altaOficina();
    const { codigo } = await json<{ codigo: string }>(pedirO("/oficina/admin/codigo?s=" + s2, { method: "POST", headers: alex }));
    expect((await post("/oficina/alta", { "Content-Type": "application/json" }, { codigo, equipo: b.equipo, secreto: "otro" })).status).toBe(401);
    expect((await post("/oficina/alta", { "Content-Type": "application/json" }, { codigo, equipo: b.equipo, secreto: b.secreto })).status).toBe(201);
  });

  it("código de una sucursal que no existe: 404", async () => {
    expect((await pedirO("/oficina/admin/codigo?s=99", { method: "POST", headers: alex })).status).toBe(404);
  });
});

describe("cada sucursal con lo suyo", () => {
  it("catálogo, quincena y revisión separados aunque la quincena tenga el mismo id", async () => {
    const b = conOficina((await altaOficina()).token);
    const z = conOficina((await altaOficina("246810", s2)).token);
    await post("/oficina/conceptos", z, { nombre: "Renta Zentrika", bloque: "fijo", monto_fijo: 3000000, quincena: 2 });
    await post("/oficina/personas", z, { nombre: "Lucía", mensual: 1200000, alta: "2026-01-01" });
    const catB = await json<{ conceptos: unknown[]; personas: unknown[] }>(pedirO("/oficina/catalogo", { headers: b }));
    expect(catB.conceptos).toHaveLength(0);
    expect(catB.personas).toHaveLength(0);
    await post("/oficina/quincenas/2026-12-2/caja", z, { tipo: "deposito", concepto: "Fondo", monto: 200000, fecha: "2026-12-20" });
    const qZ = await json<{ totales: { fijos: number; caja: number; sueldos: number } }>(pedirO("/oficina/quincenas/2026-12-2", { headers: z }));
    const qB = await json<{ totales: { fijos: number; caja: number; sueldos: number } }>(pedirO("/oficina/quincenas/2026-12-2", { headers: b }));
    expect(qZ.totales).toMatchObject({ fijos: 3000000, caja: 200000, sueldos: 600000 });
    expect(qB.totales).toMatchObject({ fijos: 0, caja: 0, sueldos: 0 });
    expect((await post("/oficina/quincenas/2026-12-2/enviar", z, {})).status).toBe(200);
    // Aprobar en la 1 no toca la de Zentrika; con ?s= sí.
    expect((await post("/oficina/admin/quincenas/2026-12-2/aprobar", alex, {})).status).toBe(409);
    expect((await post(`/oficina/admin/quincenas/2026-12-2/aprobar?s=${s2}`, alex, {})).status).toBe(200);
    const lista = await json<{ sucursales: { id: number; nombre: string; quincena: { id: string; estado: string } | null }[] }>(pedirO("/oficina/admin/sucursales", { headers: alex }));
    expect(lista.sucursales.map((x) => [x.id, x.nombre, x.quincena?.estado])).toEqual([
      [1, "Boulevares", "borrador"],
      [s2, "Zentrika", "aprobada"],
    ]);
  });

  it("un id de otra sucursal no se puede borrar ni usar", async () => {
    const b = conOficina((await altaOficina()).token);
    const z = conOficina((await altaOficina("246810", s2)).token);
    const { id } = await json<{ id: number }>(post("/oficina/quincenas/2026-12-2/caja", z, { tipo: "deposito", concepto: "Fondo", monto: 100000, fecha: "2026-12-20" }));
    expect((await pedirO(`/oficina/caja/${id}`, { method: "DELETE", headers: b })).status).toBe(404);
    const k = await json<{ concepto: { id: number } }>(post("/oficina/conceptos", z, { nombre: "Luz", bloque: "variable" }));
    expect((await pedirO(`/oficina/quincenas/2026-12-2/gastos/${k.concepto.id}`, { method: "PUT", headers: b, body: JSON.stringify({ monto: 5000 }) })).status).toBe(400);
  });

  it("Alejandro agrega una sucursal: nace en ensayo", async () => {
    const r = await post("/oficina/admin/sucursales", alex, { nombre: "Santa Fe" });
    expect(r.status).toBe(201);
    const { id } = await r.json<{ id: number }>();
    expect(await json(pedirO(`/oficina/admin/ajustes?s=${id}`, { headers: alex }))).toMatchObject({ id, nombre: "Santa Fe", ensayo: true, renta_dj: 900000, renta_autorizado: 1000000 });
  });

  it("apagar el ensayo de Zentrika borra solo lo de ensayo de Zentrika", async () => {
    await env.DB.prepare("UPDATE oficina_ajustes SET ensayo = 1").run();
    const b = conOficina((await altaOficina()).token);
    const z = conOficina((await altaOficina("246810", s2)).token);
    await post("/oficina/quincenas/2026-12-2/caja", b, { tipo: "deposito", concepto: "Fondo", monto: 100000, fecha: "2026-12-20" });
    await post("/oficina/quincenas/2026-12-2/caja", z, { tipo: "deposito", concepto: "Fondo", monto: 100000, fecha: "2026-12-20" });
    expect((await pedirO(`/oficina/admin/ajustes?s=${s2}`, { method: "PUT", headers: alex, body: JSON.stringify({ ensayo: false }) })).status).toBe(200);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_caja WHERE sucursal = ?", s2)).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_caja WHERE sucursal = 1")).toBe(1);
    expect(await n("SELECT ensayo AS n FROM oficina_ajustes WHERE id = 1")).toBe(1);
  });

  it("el aviso de 5 días sale una vez por sucursal, a los equipos de cada una", async () => {
    const { llamadas } = await espiarPush();
    const e = await suscripcionDePrueba("https://web.push.apple.com/ella-zentrika");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO oficina_suscripciones (endpoint, p256dh, auth, equipo_id) VALUES (?, ?, ?, 'eq2')").bind(e.endpoint, e.keys.p256dh, e.keys.auth),
      env.DB.prepare("INSERT INTO oficina_equipo_sucursales (equipo_id, sucursal) VALUES ('eq2', ?)").bind(s2),
    ]);
    await env.DB.prepare("UPDATE oficina_ajustes SET correo_activo = 0").run();
    const F = fechasDeId("2026-12-2", 3, 5);
    await revisarOficina(env, cdmx(F.aviso, 9, 10));
    await revisarOficina(env, cdmx(F.aviso, 9, 20));
    expect(llamadas.filter((l) => l.a === "ella")).toHaveLength(1);
    expect(llamadas.filter((l) => l.url.endsWith("/ella-zentrika"))).toHaveLength(1);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_hechos WHERE clave IN ('aviso5:2026-12-2', ?)", `s${s2}:aviso5:2026-12-2`)).toBe(2);
  });
});

describe("padrón de distribuidores", () => {
  const filas = [
    { numero: "70001", nombre: "Autorizado Uno", nivel: "BLUE", sucursal: "BOULEVARES", red: "CHASEP" },
    { numero: "70002", nombre: "Dj Dos", nivel: "DJ", sucursal: "BOULEVARES", red: "CHASEP" },
    { numero: "70003", nombre: "Dj Bosques", nivel: "dj", sucursal: "Bosques", red: "CHASEP" },
  ];
  const cargar = () => post("/ingest/oficina/padron", conToken(), { filas });

  it("el ID llena nombre, nivel y renta: DJ $9,000, autorizado $10,000; avisa si es de otra sucursal", async () => {
    expect(await json(cargar())).toEqual({ guardados: 3 });
    const b = conOficina((await altaOficina()).token);
    expect(await json(pedirO("/oficina/padron/70002", { headers: b }))).toMatchObject({ nombre: "Dj Dos", nivel: "DJ", renta: 900000, otra_sucursal: false });
    expect(await json(pedirO("/oficina/padron/70001", { headers: b }))).toMatchObject({ renta: 1000000, otra_sucursal: false });
    expect(await json(pedirO("/oficina/padron/70003", { headers: b }))).toMatchObject({ renta: 900000, otra_sucursal: true });
    expect((await pedirO("/oficina/padron/79999", { headers: b })).status).toBe(404);
    const alta = await json<{ distribuidor: { nombre: string; nivel: string; renta: number } }>(post("/oficina/distribuidores", b, { numero: "70001" }));
    expect(alta.distribuidor).toMatchObject({ nombre: "Autorizado Uno", nivel: "BLUE", renta: 1000000 });
    // Sin padrón para ese número y sin nombre: no se puede.
    expect((await post("/oficina/distribuidores", b, { numero: "79999" })).status).toBe(400);
  });

  it("faltan (en el archivo, no dados de alta) y revisar (dados de alta que el archivo ya no trae o pone en otra sucursal)", async () => {
    await cargar();
    const b = conOficina((await altaOficina()).token);
    await post("/oficina/distribuidores", b, { numero: "70001" });
    await post("/oficina/distribuidores", b, { numero: "70003" });
    await post("/oficina/distribuidores", b, { numero: "71111", nombre: "Fuera del archivo", renta: 500000 });
    const p = await json<{ faltan: { numero: string; renta: number }[]; revisar: { numero: string; motivo: string }[] }>(pedirO("/oficina/padron", { headers: b }));
    expect(p.faltan).toEqual([expect.objectContaining({ numero: "70002", renta: 900000 })]);
    expect(p.revisar.map((x) => [x.numero, x.motivo])).toEqual([
      ["70003", "En el archivo está en BOSQUES"],
      ["71111", "Ya no está en el archivo"],
    ]);
    const z = conOficina((await altaOficina("246810", s2)).token);
    const pz = await json<{ faltan: { numero: string }[] }>(pedirO("/oficina/padron", { headers: z }));
    expect(pz.faltan.map((x) => x.numero)).toEqual(["70003"]);
  });

  it("lee las pestañas por encabezado; sin permiso o con error deja el padrón como estaba", async () => {
    expect(filasDeHoja([["ID_Distribuidor", "Nombre ", "COMPAÑÍA", "Subterritorio", "PREMIER", "NIVEL", "SPONSOR", "SUCURSAL"], ["123", " Ana  Pérez ", "", "", "", "N3", "", "Boulevares"], ["", "sin id"]], "CHASEP")).toEqual([
      { numero: "123", nombre: "Ana Pérez", nivel: "N3", sucursal: "BOULEVARES", red: "CHASEP" },
    ]);
    expect(idDeArchivo("https://docs.google.com/spreadsheets/d/AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit#gid=0")).toBe("AbCdEfGhIjKlMnOpQrStUvWxYz012345");
    await env.DB.prepare("INSERT INTO oficina_config (clave, valor) VALUES ('padron_archivo', 'AbCdEfGhIjKlMnOpQrStUvWxYz012345')").run();
    const respuesta = { valueRanges: [{ values: [["ID_Distribuidor", "Nombre", "NIVEL", "SUCURSAL"], ["501", "Uno", "DJ", "BOULEVARES"]] }, { values: [["ID_Distribuidor", "Nombre", "NIVEL", "SUCURSAL"], ["502", "Dos", "PNL", "COACALCO"]] }] };
    let url = "";
    const ok = await actualizarPadron(env, async (_e, u) => {
      url = u;
      return Response.json(respuesta);
    });
    expect(ok).toMatchObject({ n: 2, error: null });
    expect(url).toContain("/AbCdEfGhIjKlMnOpQrStUvWxYz012345/values:batchGet?");
    expect(await n("SELECT COUNT(*) AS n FROM oficina_padron")).toBe(2);
    expect(await actualizarPadron(env, async () => new Response("{}", { status: 403 }))).toMatchObject({ n: 2, error: "sin_permiso" });
    expect(await n("SELECT COUNT(*) AS n FROM oficina_padron")).toBe(2);
    expect(await actualizarPadron(env, async () => Response.json({ valueRanges: [{ values: [] }] }))).toMatchObject({ error: "sin_filas" });
    expect(await n("SELECT COUNT(*) AS n FROM oficina_padron")).toBe(2);
  });

  it("Alejandro pone el archivo con su link; un link raro no", async () => {
    expect((await pedirO("/oficina/admin/padron", { method: "PUT", headers: alex, body: JSON.stringify({ archivo: "hola" }) })).status).toBe(400);
    expect((await pedirO("/oficina/admin/padron", { method: "PUT", headers: alex, body: JSON.stringify({ archivo: "https://docs.google.com/spreadsheets/d/AbCdEfGhIjKlMnOpQrStUvWxYz012345/edit" }) })).status).toBe(200);
    expect(await json(pedirO("/oficina/admin/padron", { headers: alex }))).toMatchObject({ archivo: true, permiso: false, n: 0 });
  });
});

describe("ingreso adicional y carga por sucursal", () => {
  it("el adicional es un cargo aparte que suma al saldo y se puede pedir quitar", async () => {
    const z = conOficina((await altaOficina("246810", s2)).token);
    const d = await json<{ distribuidor: { id: number } }>(post("/oficina/distribuidores", z, { numero: "80001", nombre: "Dist Z", renta: 1000000, alta: "2026-01-01" }));
    const a = await post("/oficina/multas", z, { distribuidor_id: d.distribuidor.id, tipo: "adicional", monto: 200000, motivo: "Renta adicional", mes: "2026-12" });
    expect(a.status).toBe(201);
    const mes = await json<{ distribuidores: { saldo: number; cargos: { tipo: string }[] }[] }>(pedirO("/oficina/distribuidores/mes/2026-12", { headers: z }));
    expect(mes.distribuidores[0].saldo).toBe(1200000);
    expect(mes.distribuidores[0].cargos.map((c) => c.tipo).sort()).toEqual(["adicional", "renta"]);
    expect((await post(`/oficina/cargos/${(await a.json<{ id: number }>()).id}/quitar`, z, { motivo: "Se cobró de más" })).status).toBe(200);
    expect((await post("/oficina/multas", z, { distribuidor_id: d.distribuidor.id, tipo: "renta", monto: 1, motivo: "x" })).status).toBe(400);
    // Un distribuidor de Zentrika no recibe pagos desde Boulevares.
    const b = conOficina((await altaOficina()).token);
    expect((await post("/oficina/pagos", b, { distribuidor_id: d.distribuidor.id, monto: 1000, forma: "efectivo" })).status).toBe(400);
  });

  it("el histórico se carga a la sucursal que se dice", async () => {
    const h = {
      sucursal: s2,
      personas: [{ nombre: "Lucía", alta: "2026-01-01", sueldos: [{ desde: "2026-01-01", mensual: 1200000 }] }],
      conceptos: [{ nombre: "Renta", bloque: "fijo", monto_fijo: 3000000, quincena: 2, alta: "2026-01-01" }],
      quincenas: [{ id: "2026-01-2", totales: { sueldos: 600000, fijos: 3000000 }, gastos: [{ concepto: "Renta", monto: 3000000, nota: "Cubre febrero" }] }],
    };
    const r = await post("/ingest/oficina/cargar", conToken(), h);
    expect(r.status).toBe(200);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_quincenas WHERE sucursal = ? AND cargada = 1", s2)).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_quincenas WHERE sucursal = 1")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM oficina_personas WHERE sucursal = ?", s2)).toBe(1);
    expect((await post("/ingest/oficina/cargar", conToken(), { ...h, sucursal: 99 })).status).toBe(404);
  });
});

describe("revisión final (15-dic-2026)", () => {
  it("un distribuidor activo en otra sucursal no se da de alta otra vez (no paga renta doble)", async () => {
    const b = conOficina((await altaOficina("111111")).token);
    const z = conOficina((await altaOficina("222222", s2)).token, s2);
    expect((await post("/oficina/distribuidores", b, { numero: "80001", nombre: "Uno", renta: 1000000 })).status).toBe(201);
    const r = await post("/oficina/distribuidores", z, { numero: "80001", nombre: "Uno", renta: 1000000 });
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "en otra sucursal", sucursal: "Boulevares" });
  });

  it("la renta de DJ o de autorizado no puede quedar en cero", async () => {
    const a = await json(pedirO("/oficina/admin/ajustes", { headers: alex }));
    for (const malo of [{ renta_dj: 0 }, { renta_autorizado: 0 }]) {
      const r = await pedirO("/oficina/admin/ajustes", { method: "PUT", headers: alex, body: JSON.stringify({ ...a, ...malo }) });
      expect(r.status, JSON.stringify(malo)).toBe(400);
    }
  });
});

describe("quincenas del histórico (15-dic-2026)", () => {
  it("se ven como se pagaron: totales cargados y sus gastos, aunque el fijo sea de la otra quincena; sin nómina inventada", async () => {
    const h = {
      sucursal: s2,
      personas: [{ nombre: "Lucía", alta: "2026-01-01", sueldos: [{ desde: "2026-01-01", mensual: 1200000 }] }],
      conceptos: [
        { nombre: "Renta", bloque: "fijo", monto_fijo: 3000000, quincena: 2, alta: "2026-01-01" },
        { nombre: "Luz", bloque: "variable", alta: "2026-01-01" },
      ],
      quincenas: [{ id: "2026-01-1", totales: { sueldos: 650000, fijos: 2800000, variables: 120000, caja: 50000 }, gastos: [{ concepto: "Renta", monto: 2800000, nota: null }, { concepto: "Luz", monto: 120000, nota: null }] }],
    };
    expect((await post("/ingest/oficina/cargar", conToken(), h)).status).toBe(200);
    const { quincena: v } = await json<{ quincena: { historico: boolean; nomina: unknown[]; gastos: { nombre: string; monto: number }[]; totales: Record<string, number>; faltan: string[] } }>(
      pedirO(`/oficina/admin/quincenas/2026-01-1?s=${s2}`, { headers: alex }),
    );
    expect(v.historico).toBe(true);
    expect(v.nomina).toEqual([]);
    expect(v.faltan).toEqual([]);
    expect(v.gastos.map((g) => [g.nombre, g.monto])).toEqual([["Renta", 2800000], ["Luz", 120000]]);
    expect(v.totales).toMatchObject({ sueldos: 650000, fijos: 2800000, variables: 120000, caja: 50000, imss: 0, total: 3620000 });
  });
});
