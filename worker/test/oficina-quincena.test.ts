import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { altaOficina, catalogoMaqueta, conOficina, espiarPush, limpiarOficina, pedirO, silencioAlex } from "./oficina-ayudas";

let h: Record<string, string>;
let ids: Record<string, number>;
const Q = "2026-12-2";
const ver = async (id = Q) => (await (await pedirO(`/oficina/quincenas/${id}`, { headers: h })).json()) as any;
const gasto = (concepto: number, monto: number, nota?: string, id = Q) => pedirO(`/oficina/quincenas/${id}/gastos/${concepto}`, { method: "PUT", headers: h, body: JSON.stringify({ monto, nota }) });
const nomina = (cuerpo: unknown) => pedirO(`/oficina/quincenas/${Q}/nomina`, { method: "POST", headers: h, body: JSON.stringify(cuerpo) });
const enviar = () => pedirO(`/oficina/quincenas/${Q}/enviar`, { method: "POST", headers: h });
const historial = async (concepto: number, filas: [string, number][]) => {
  for (const [q, m] of filas) await env.DB.prepare("INSERT INTO oficina_gastos (quincena_id, concepto_id, monto) VALUES (?, ?, ?)").bind(q, concepto, m).run();
};

beforeEach(async () => {
  await limpiarOficina();
  h = conOficina((await altaOficina()).token);
  ids = await catalogoMaqueta();
  await silencioAlex(false);
});
afterEach(() => vi.restoreAllMocks());

/** Llena la 2ª de diciembre como en la maqueta. */
async function llenarMaqueta() {
  await historial(ids.Luz, [["2026-09-2", 180000], ["2026-10-2", 190000], ["2026-11-2", 185000]]);
  await historial(ids.IMSS, [["2026-12-1", 1842000]]);
  await historial(ids.Impuestos, [["2026-12-1", 1256300]]);
  await historial(ids.Honorarios, [["2026-12-1", 800000]]);
  expect((await nomina({ persona_id: ids.Oscar, tipo: "bono", monto: 100000 })).status).toBe(201);
  expect((await nomina({ persona_id: ids.Diana, tipo: "falta", dias: 1 })).status).toBe(201);
  expect((await gasto(ids.Luz, 340000, "Recibo bimestral")).status).toBe(200);
  await gasto(ids.Internet, 89900);
  await gasto(ids.DHL, 64000);
  await gasto(ids.Agua, 42000);
  await gasto(ids.IMSS, 1842000);
  await gasto(ids.Impuestos, 1256300);
  await gasto(ids.Honorarios, 800000);
  expect((await pedirO(`/oficina/quincenas/${Q}/caja`, { method: "POST", headers: h, body: JSON.stringify({ tipo: "deposito", concepto: "Reponer caja", monto: 386000 }) })).status).toBe(201);
}

describe("armar la quincena", () => {
  it("sale con la nómina llena (mitad y prorrateo) y los fijos puestos", async () => {
    const v = await ver();
    expect(v.fechas).toMatchObject({ pago: "2026-12-31", limite: "2026-12-28" });
    expect(v.estado).toBe("borrador");
    const por = Object.fromEntries(v.nomina.map((n: any) => [n.nombre, n]));
    expect(por.Laura.total).toBe(700000);
    expect(por.Pablo).toMatchObject({ base: 312500, dias: 10 });
    const fijos = v.gastos.filter((g: any) => g.bloque === "fijo");
    expect(fijos.map((g: any) => [g.nombre, g.monto, g.auto])).toEqual([["Renta", 2800000, true], ["Mantenimiento", 350000, true]]);
    expect(v.totales.fijos).toBe(3150000);
  });
  it("la falta calcula su monto; un monto explícito manda", async () => {
    await nomina({ persona_id: ids.Diana, tipo: "falta", dias: 1 });
    await nomina({ persona_id: ids.Laura, tipo: "falta", dias: 1, monto: -10000 });
    await nomina({ persona_id: ids.Oscar, tipo: "descuento", monto: 5000 });
    const por = Object.fromEntries((await ver()).nomina.map((n: any) => [n.nombre, n]));
    expect(por.Diana.total).toBe(513333);
    expect(por.Laura.total).toBe(690000);
    expect(por.Oscar.total).toBe(595000);
    expect((await nomina({ persona_id: ids.Oscar, tipo: "regalo", monto: 1 })).status).toBe(400);
    expect((await nomina({ persona_id: 9999, tipo: "bono", monto: 1 })).status).toBe(400);
  });
  it("lo raro pide nota; lo que falta y lo prellenado bloquean el envío", async () => {
    await historial(ids.Luz, [["2026-09-2", 180000], ["2026-10-2", 190000], ["2026-11-2", 185000]]);
    await historial(ids.Agua, [["2026-11-2", 42000]]);
    await historial(ids.IMSS, [["2026-12-1", 1842000]]);
    await gasto(ids.Luz, 340000);
    let v = await ver();
    const luz = v.gastos.find((g: any) => g.nombre === "Luz");
    expect(luz.variacion.pideNota).toBe(true);
    const imss = v.gastos.find((g: any) => g.nombre === "IMSS");
    expect(imss).toMatchObject({ monto: 1842000, previo: true });
    expect(v.faltan).toEqual(expect.arrayContaining(["nota:Luz", "Agua", "confirmar:IMSS"]));
    expect(v.faltan).not.toContain("Internet");
    const r = await enviar();
    expect(r.status).toBe(409);
    expect(((await r.json()) as any).faltan).toContain("nota:Luz");
    await gasto(ids.Luz, 340000, "Recibo bimestral");
    v = await ver();
    expect(v.faltan).not.toContain("nota:Luz");
  });
});

describe("enviar", () => {
  it("los totales de la maqueta; enviar avisa una vez a Alejandro y guarda la foto", async () => {
    const { llamadas } = await espiarPush();
    await llenarMaqueta();
    const v = await ver();
    expect(v.faltan).toEqual([]);
    expect(v.totales).toEqual({ sueldos: 3875833, fijos: 3150000, variables: 535900, caja: 386000, imss: 1842000, impuestos: 1256300, honorarios: 800000, total: 11846033 });
    expect((await enviar()).status).toBe(200);
    expect((await enviar()).status).toBe(200);
    expect(llamadas.filter((l) => l.a === "alex")).toHaveLength(1);
    const fila = await env.DB.prepare("SELECT estado, totales_json, enviada_en FROM oficina_quincenas WHERE id = ?").bind(Q).first<any>();
    expect(fila.estado).toBe("enviada");
    expect(JSON.parse(fila.totales_json).total).toBe(11846033);
  });
  it("editar una enviada la regresa a borrador; una aprobada no se toca", async () => {
    await llenarMaqueta();
    await enviar();
    await gasto(ids.Internet, 90000);
    expect((await ver()).estado).toBe("borrador");
    await env.DB.prepare("UPDATE oficina_quincenas SET estado = 'aprobada' WHERE id = ?").bind(Q).run();
    expect((await gasto(ids.Internet, 1)).status).toBe(409);
    expect((await nomina({ persona_id: ids.Laura, tipo: "bono", monto: 1 })).status).toBe(409);
    expect((await enviar()).status).toBe(409);
  });
  it("en ensayo no avisa a nadie", async () => {
    await env.DB.prepare("UPDATE oficina_ajustes SET ensayo = 1").run();
    const { llamadas } = await espiarPush();
    await llenarMaqueta();
    expect((await enviar()).status).toBe(200);
    expect(llamadas).toHaveLength(0);
    expect(await env.DB.prepare("SELECT ensayo FROM oficina_quincenas WHERE id = ?").bind(Q).first("ensayo")).toBe(1);
  });
  it("en el silencio de Alejandro el aviso espera en la cola", async () => {
    await silencioAlex(true);
    const { llamadas } = await espiarPush();
    await llenarMaqueta();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T05:00:00Z")); // 23:00 CDMX
    h = conOficina((await altaOficina()).token); // la sesión de antes ya venció a esa hora
    expect((await enviar()).status).toBe(200);
    vi.useRealTimers();
    expect(llamadas.filter((l) => l.a === "alex")).toHaveLength(0);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_avisos_cola").first("n")).toBe(1);
  });
});

describe("inicio de ella", () => {
  it("trae el nombre de la oficina y la quincena de hoy", async () => {
    const r = (await (await pedirO("/oficina/inicio", { headers: h })).json()) as any;
    expect(r.nombre).toBe("Boulevares");
    expect(r.quincena.id).toMatch(/^\d{4}-\d{2}-[12]$/);
    expect(r.pedidos).toEqual([]);
  });
  it("quincena inválida, 400", async () => {
    expect((await pedirO("/oficina/quincenas/2026-13-1", { headers: h })).status).toBe(400);
  });
});

describe("aislamiento de las pruebas", () => {
  it("limpiarOficina quita las suscripciones de push de Alejandro: ninguna prueba llama de verdad a Apple", async () => {
    await espiarPush();
    vi.restoreAllMocks();
    await limpiarOficina();
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM suscripciones").first("n")).toBe(0);
  });
});
