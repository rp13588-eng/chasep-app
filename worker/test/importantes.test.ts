import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { forzarRespuestaClaude, mensajeClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { textoDeHtml } from "../src/gmail";
import { ajustarSimulado, reiniciarSimulado } from "../src/gmail-simulado";
import { CONSULTA, MODELO, esDeTrabajo, revisarImportantes } from "../src/importantes";
import { app } from "../src/index";
import { resumenDeLas7 } from "../src/notificar";
import { sesionDePrueba } from "./ayudas";

const E = { ...env, CORREO_SIMULADO: "1", CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
// Hora de CDMX (UTC−6): mediodía, 23:00 (silencio) y 6:00 (primera hora tras el silencio 22:00–6:00).
const MEDIODIA = Date.parse("2026-12-14T18:00:00Z");
const NOCHE = Date.parse("2026-12-15T05:00:00Z");
const SEIS = Date.parse("2026-12-15T12:00:00Z");
// En los inventados de las últimas 24 h, sin publicidad: s01 (estado de cuenta), s02 (depósitos) y s06 (cargo) son
// importantes para el Claude simulado; s07 (paquete) y s09 (notificaciones) no.
const IMPORTANTES = ["s01", "s02", "s06"];

let auth: Record<string, string>;
const pedir = (ruta: string, init: RequestInit = {}) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, E));

async function conectar() {
  const r = await pedir("/correo/conectar", { method: "POST" });
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  expect((await pedir(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`)).status).toBe(200);
}

/** Una fila vieja: así la vuelta ya no es la primera y sí avisa. */
async function yaHabiaCorrido() {
  await env.DB.prepare(
    "INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, clasificado, intentos, avisado) VALUES ('viejo', 'h-viejo', 'Alguien', 'a@ejemplo.com', 'Hola', '2026-12-01T00:00:00Z', 0, 'Saludo', '2026-12-01T00:00:00Z', 1, 'inicial')",
  ).run();
}

const filas = async () =>
  (await env.DB.prepare("SELECT mensaje, importante, razon, intentos, error, avisado, opinion FROM correo_importancia WHERE mensaje <> 'viejo' ORDER BY mensaje").all<{
    mensaje: string; importante: number | null; razon: string | null; intentos: number; error: string | null; avisado: string | null; opinion: string | null;
  }>()).results;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM correo_cuenta"),
    env.DB.prepare("DELETE FROM correo_oauth"),
    env.DB.prepare("DELETE FROM correo_importancia"),
    env.DB.prepare("DELETE FROM avisos_pendientes"),
    env.DB.prepare("DELETE FROM faltas"),
    env.DB.prepare("DELETE FROM config WHERE clave = 'correo_filtro'"),
    env.DB.prepare("UPDATE config SET valor = '{\"dominios\":[\"hycite.com\"],\"remitentes\":[]}' WHERE clave = 'correo_trabajo'"),
    env.DB.prepare("UPDATE config SET valor = '{\"activo\":true,\"inicio\":\"22:00\",\"fin\":\"06:00\"}' WHERE clave = 'silencio'"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarSimulado();
  reiniciarClaudeSimulado();
});

describe("piezas", () => {
  it("HTML a texto y lista de Trabajo", () => {
    expect(textoDeHtml("<style>p{x:1}</style><p>Hola&nbsp;<b>Ale</b></p><script>alert(1)</script>Paga &amp; confirma").replace(/\s+/g, " ").trim())
      .toBe("Hola Ale Paga & confirma");
    const lista = { dominios: ["hycite.com"], remitentes: [{ nombre: "Ofi", correo: "oficina@ejemplo.com" }] };
    expect(esDeTrabajo("avisos@hycite.com", lista)).toBe(true);
    expect(esDeTrabajo("x@mail.hycite.com", lista)).toBe(true);
    expect(esDeTrabajo("Oficina@Ejemplo.com", lista)).toBe(true);
    expect(esDeTrabajo("x@nohycite.com", lista)).toBe(false);
    expect(CONSULTA).toContain("-category:promotions");
  });
});

describe("revisarImportantes", () => {
  it("sin llave de Claude o sin Gmail no hace nada", async () => {
    expect(await revisarImportantes({ ...E, CLAUDE_SIMULADO: undefined, ANTHROPIC_API_KEY: undefined }, MEDIODIA)).toEqual([]);
    expect(await revisarImportantes(E, MEDIODIA)).toEqual([]); // sin cuenta conectada
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("la primera vuelta clasifica lo que ya estaba, sin publicidad, y no avisa", async () => {
    await conectar();
    expect((await revisarImportantes(E, MEDIODIA)).sort()).toEqual(IMPORTANTES);
    const f = await filas();
    expect(f.map((x) => x.mensaje)).toEqual(["s01", "s02", "s06", "s07", "s09"]);
    expect(f.filter((x) => x.importante === 1).map((x) => x.mensaje)).toEqual(IMPORTANTES);
    expect(f.every((x) => x.avisado === "inicial" && x.razon)).toBe(true);
    // La petición: Haiku, esfuerzo bajo, salida estructurada y el correo entre etiquetas, con la marca de Trabajo.
    const p = peticionesClaude() as { model: string; output_config: { effort: string; format: { type: string } }; messages: { content: string }[] }[];
    expect(p).toHaveLength(5);
    expect(p[0].model).toBe(MODELO);
    expect(p[0].output_config.effort).toBe("low");
    expect(p[0].output_config.format.type).toBe("json_schema");
    const s01 = p.find((x) => x.messages[0].content.includes("Estado de cuenta de noviembre"))?.messages[0].content ?? "";
    expect(s01).toMatch(/<correo>\nDe: Distribuidores Hycite <avisos@hycite.com> \(está en su lista de Trabajo\)/);
    expect(s01).not.toContain("<script");
    // La segunda vuelta no repite nada.
    expect(await revisarImportantes(E, MEDIODIA + 600_000)).toEqual([]);
    expect(peticionesClaude()).toHaveLength(5);
  });

  it("lo que el filtro de correos deja fuera no se clasifica (ni push ni pendiente)", async () => {
    await conectar();
    await env.DB.prepare("INSERT INTO config (clave, valor, actualizado) VALUES ('correo_filtro', ?, '2026-12-19')")
      .bind(JSON.stringify({ dominios_no: ["banco.ejemplo"], remitentes_no: ["envios@paqueteria.ejemplo"], remitentes_si: [] })).run();
    await revisarImportantes(E, MEDIODIA);
    expect((await filas()).map((x) => x.mensaje)).toEqual(["s01", "s02", "s09"]);
    expect(peticionesClaude()).toHaveLength(3);
  });

  it("fuera del silencio avisa cada importante; de noche espera al resumen de las 6:00", async () => {
    await conectar();
    await yaHabiaCorrido();
    await revisarImportantes(E, NOCHE);
    let f = await filas();
    expect(f.filter((x) => x.importante === 1).every((x) => x.avisado === null)).toBe(true);
    const resumen = await resumenDeLas7(E, SEIS);
    expect(resumen?.titulo).toContain("3 correos importantes");
    expect(resumen?.cuerpo).toContain("⭐ Distribuidores Hycite: Estado de cuenta de noviembre");
    f = await filas();
    expect(f.filter((x) => x.importante === 1).every((x) => x.avisado && x.avisado !== "inicial")).toBe(true);

    await env.DB.prepare("DELETE FROM correo_importancia WHERE mensaje <> 'viejo'").run();
    await revisarImportantes(E, MEDIODIA);
    f = await filas();
    expect(f.filter((x) => x.importante === 1).every((x) => x.avisado === new Date(MEDIODIA).toISOString())).toBe(true);
    expect(f.filter((x) => x.importante === 0).every((x) => x.avisado === null)).toBe(true);
  });

  it("si Claude se niega, el correo queda sin clasificar y se reintenta hasta 3 veces", async () => {
    await conectar();
    await yaHabiaCorrido();
    for (let i = 0; i < 4; i++) {
      forzarRespuestaClaude(mensajeClaude("", "refusal"));
      await revisarImportantes(E, MEDIODIA + i * 600_000);
    }
    const sinVeredicto = (await filas()).filter((x) => x.importante === null);
    expect(sinVeredicto).toHaveLength(1);
    expect(sinVeredicto[0].intentos).toBe(3);
    expect(sinVeredicto[0].error).toContain("refusal");
  });

  it("una llave rechazada detiene la vuelta", async () => {
    await conectar();
    forzarRespuestaClaude(new Response(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "llave inválida" } }), {
      status: 401, headers: { "Content-Type": "application/json" },
    }));
    expect(await revisarImportantes(E, MEDIODIA)).toEqual([]);
    expect(peticionesClaude()).toHaveLength(1);
    expect(await filas()).toHaveLength(1);
  });

  it("las opiniones de Alejandro viajan como ejemplos", async () => {
    await conectar();
    await env.DB.prepare(
      "INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, clasificado, intentos, opinion, opinion_en) VALUES ('ej1', 'h-ej1', 'Paquetería', 'envios@paqueteria.ejemplo', 'Tu paquete va en camino', '2026-12-01T00:00:00Z', 0, 'Envío', '2026-12-01T00:00:00Z', 1, 'si', '2026-12-02T00:00:00Z')",
    ).run();
    await revisarImportantes(E, MEDIODIA);
    const p = peticionesClaude() as { messages: { content: string }[] }[];
    expect(p[0].messages[0].content).toContain('Lo que Alejandro dijo de correos anteriores:\n- De Paquetería <envios@paqueteria.ejemplo> · "Tu paquete va en camino" → sí era importante');
  });
});

describe("pide algo (Pendientes)", () => {
  const veredicto = (v: object) => forzarRespuestaClaude(mensajeClaude(JSON.stringify(v)));
  const fila = (m: string) =>
    env.DB.prepare("SELECT pide, que_pide, aviso FROM correo_importancia WHERE mensaje = ?").bind(m).first<{ pide: number; que_pide: string | null; aviso: number }>();

  it("guarda pide y que_pide, y nunca en avisos", async () => {
    await conectar();
    await yaHabiaCorrido();
    await revisarImportantes(E, MEDIODIA);
    // El simulado contesta pide: false por defecto; s06 (cargo) es de Notificaciones.
    expect(await fila("s01")).toEqual({ pide: 0, que_pide: null, aviso: 0 });
    expect((await fila("s06"))?.aviso).toBe(1);

    await env.DB.prepare("DELETE FROM correo_importancia WHERE mensaje = 's01'").run();
    veredicto({ importante: false, razon: "Un recordatorio", pide: true, que_pide: "Te pide el manual" });
    await revisarImportantes(E, MEDIODIA + 600_000);
    expect(await fila("s01")).toEqual({ pide: 1, que_pide: "Te pide el manual", aviso: 0 });

    // que_pide: hasta 90 caracteres.
    await env.DB.prepare("DELETE FROM correo_importancia WHERE mensaje = 's01'").run();
    veredicto({ importante: false, razon: "Un recordatorio", pide: true, que_pide: "x".repeat(150) });
    await revisarImportantes(E, MEDIODIA + 900_000);
    expect((await fila("s01"))?.que_pide).toHaveLength(90);

    // El mismo correo, ahora en Notificaciones: aunque Claude diga que pide algo, no es pendiente.
    await env.DB.prepare("DELETE FROM correo_importancia WHERE mensaje = 's01'").run();
    ajustarSimulado("s01", { cat: "avisos" });
    veredicto({ importante: false, razon: "Un recordatorio", pide: true, que_pide: "Te pide el manual" });
    await revisarImportantes(E, MEDIODIA + 1_200_000);
    expect(await fila("s01")).toMatchObject({ pide: 0, aviso: 1 });
  });
});

describe("rutas", () => {
  it("lista los importantes, guarda la opinión y el lector trae el veredicto", async () => {
    await conectar();
    await revisarImportantes(E, Date.now());
    let r = await pedir("/correo/importantes?dias=7");
    expect(r.status).toBe(200);
    const lista = (await r.json()) as { activo: boolean; mensajes: { id: string; razon: string; opinion: string | null; de: { nombre: string } }[] };
    expect(lista.activo).toBe(true);
    expect(lista.mensajes.map((m) => m.id).sort()).toEqual(IMPORTANTES);
    expect(lista.mensajes[0].razon).toBeTruthy();

    r = await pedir("/correo/importantes/s01", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opinion: "no" }) });
    expect(r.status).toBe(200);
    // "Sí era" en uno que Claude no marcó: entra a la lista.
    r = await pedir("/correo/importantes/s07", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opinion: "si" }) });
    expect(r.status).toBe(200);
    const ids = ((await (await pedir("/correo/importantes")).json()) as { mensajes: { id: string }[] }).mensajes.map((m) => m.id);
    expect(ids).toContain("s07");

    const detalle = (await (await pedir("/correo/mensajes/s01")).json()) as { importancia: { importante: boolean; razon: string; opinion: string } };
    expect(detalle.importancia).toMatchObject({ importante: true, opinion: "no" });
    expect((await (await pedir("/correo/mensajes/s05")).json()) as { importancia: unknown }).toMatchObject({ importancia: null });

    r = await pedir("/correo/importantes/s01", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opinion: null }) });
    expect(((await r.json()) as { opinion: unknown }).opinion).toBeNull();
    expect((await pedir("/correo/importantes/s05", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opinion: "si" }) })).status).toBe(404);
    expect((await pedir("/correo/importantes/s01", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ opinion: "tal vez" }) })).status).toBe(400);
    expect((await pedir("/correo/importantes?dias=3")).status).toBe(400);
  });

  it("sin sesión, 401", async () => {
    auth = {};
    expect((await pedir("/correo/importantes")).status).toBe(401);
    expect((await pedir("/correo/importantes/s01", { method: "PATCH", body: "{}" })).status).toBe(401);
  });
});

describe("Importantes: leídos", () => {
  it("Importantes de Gmail: bolita y \"Solo no leídos\" con lo que diga Gmail", async () => {
    await conectar();
    const reciente = new Date(Date.now() - 3_600_000).toISOString();
    for (const [m, de] of [["s06", "Banco Ejemplo"], ["s04", "Distribuidor Norte"]]) {
      await env.DB.prepare(`INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon)
        VALUES (?, ?, ?, 'x@ejemplo.com', 'Asunto', ?, 1, 'Porque sí')`).bind(m, m, de, reciente).run();
    }
    const todo = (await (await pedir("/correo/importantes?dias=7")).json()) as { mensajes: { id: string; no_leido: boolean }[] };
    expect(Object.fromEntries(todo.mensajes.map((m) => [m.id, m.no_leido]))).toEqual({ s06: true, s04: false });
    const solo = (await (await pedir("/correo/importantes?dias=7&no_leidos=1")).json()) as { mensajes: { id: string }[] };
    expect(solo.mensajes.map((m) => m.id)).toEqual(["s06"]);
  });
});
