import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forzarRespuestaClaude, mensajeClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import worker, { app } from "../src/index";
import { contextoAvisos, CRON_AVISOS, huellaOficina, marcarNovedad, novedades, revisarAvisosLibres, type Estado } from "../src/mis-avisos-libres";
// @ts-expect-error: Vite lo entrega como texto (`?raw`).
import wranglerToml from "../wrangler.toml?raw";
import { contarConsultas, ingestar, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

const E = { ...env, CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
const cdmx = (dia: string, hhmm: string) => Date.parse(`${dia}T${hhmm}:00-06:00`);
const iso = (ms: number) => new Date(ms).toISOString();
const HOY = "2026-12-15";
const MEDIODIA = cdmx(HOY, "12:00");
const MIN10 = 600_000;

let auth: Record<string, string>;
let pushes: number;

const TABLAS = [
  "cards", "correo_importancia", "correo_cuenta", "faltas", "llegadas", "pendientes", "hist_budget", "hist_hycite", "hist_mes", "hist_sub", "hist_dist", "hist_compania",
  "mis_avisos", "suscripciones", "oficina_quincenas", "oficina_cargos", "oficina_distribuidores",
];

const pedir = (ruta: string, init: RequestInit = {}) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, "Content-Type": "application/json", ...(init.headers ?? {}) } }, E));

/** Un libre activo (creado hace mucho, salvo que se diga). */
const libre = async (id: number, extra: Record<string, unknown> = {}) => {
  const f = { id, clase: "libre", texto: `Avísame de ALFA ${id}`, entendido: `Te aviso si ALFA baja de lugar (${id})`, concepto: "libre", por: "", equipo: "", condicion: "", cifra: 0, creado: "2026-12-01T00:00:00.000Z", ...extra };
  const c = Object.keys(f);
  await env.DB.prepare(`INSERT INTO mis_avisos (${c.join(", ")}) VALUES (${c.map(() => "?").join(", ")})`).bind(...Object.values(f)).run();
};
const fila = (id = 1) => env.DB.prepare("SELECT * FROM mis_avisos WHERE id = ?").bind(id).first<Record<string, any>>();

/** Una tarjeta que llegó a esa hora. */
const tarjeta = (id: string, llego: number, kpi: string | null = null, tipo = "budget", extra: { importado?: number; titulo?: string } = {}) =>
  env.DB.batch([
    env.DB.prepare(
      "INSERT INTO cards (id, tipo, titulo, fecha, generado, estado, kpi, importado, creado, actualizado) VALUES (?1, ?2, ?3, ?4, ?4, 'aviso', ?5, ?6, ?4, ?4)",
    ).bind(id, tipo, extra.titulo ?? `Tarjeta ${id}`, iso(llego), kpi, extra.importado ?? 0),
    env.DB.prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES (?, ?, ?)").bind(id, tipo, iso(llego)),
  ]);

const correo = (mensaje: string, clasificado: number, razon: string, importante = 1, opinion: string | null = null) =>
  env.DB.prepare(
    "INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, clasificado, intentos, opinion) VALUES (?1, ?1, 'Banco', 'a@ejemplo.test', 'Asunto', ?2, ?3, ?4, ?2, 1, ?5)",
  ).bind(mensaje, iso(clasificado), importante, razon, opinion).run();

const leerEstado = async () => {
  const f = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'mis_avisos_libres'").first<{ valor: string }>();
  return f ? (JSON.parse(f.valor) as Estado) : null;
};
/** Estado de "ya se revisó hoy hace 10 min" con la huella de Oficina al día. */
const yaRevisado = async (extra: Partial<Estado> = {}, ahoraMs = MEDIODIA) => {
  const e: Estado = {
    cursor: iso(ahoraMs - MIN10), huella_oficina: (await huellaOficina(E, ahoraMs)).huella, ultimo_dia: HOY, dia_llamadas: HOY, llamadas_hoy: 1, novedad: false, ...extra,
  };
  await env.DB.prepare("INSERT INTO config (clave, valor, actualizado) VALUES ('mis_avisos_libres', ?1, '2026-12-15') ON CONFLICT (clave) DO UPDATE SET valor = ?1").bind(JSON.stringify(e)).run();
};

/** `evento`: se cumple por algo que llegó en LO NUEVO (si no se dice, es un estado). */
type Respuesta = { id: number; cumple: boolean; motivo: string; evento?: boolean };
const veredicto = (...avisos: Respuesta[]) => mensajeClaude(JSON.stringify({ avisos: avisos.map((a) => ({ evento: false, ...a })) }));
const contestar = (...avisos: Respuesta[]) => forzarRespuestaClaude(veredicto(...avisos));
/** Claude contesta, pero antes pasa algo (Alejandro toca la app mientras tanto). */
async function contestarDespuesDe(accion: () => Promise<unknown>, ...avisos: Respuesta[]) {
  const texto = await veredicto(...avisos).text();
  forzarRespuestaClaude(
    new Response(new ReadableStream({ async pull(c) { await accion(); c.enqueue(new TextEncoder().encode(texto)); c.close(); } }, { highWaterMark: 0 }), { headers: { "Content-Type": "application/json" } }),
  );
}
const falla = () => forzarRespuestaClaude(new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "x" } }), { status: 400 }));
const pedido = (i = 0) => (peticionesClaude()[i] as any).messages[0].content as string;
/** Lo que dice LO NUEVO en una petición. */
const loNuevo = (i = 0) => /LO NUEVO:\n([\s\S]*?)\n<\/datos>/.exec(pedido(i))![1];

async function suscribir() {
  const s = await suscripcionDePrueba("https://web.push.apple.com/iphone");
  const r = await pedir("/subscribe", { method: "POST", body: JSON.stringify(s) });
  expect(r.status).toBe(201);
}

const sucursal = (ensayo: number, nombre = "Sucursal Uno") => env.DB.prepare("UPDATE oficina_ajustes SET nombre = ?, ensayo = ?, dias_limite = 3, dias_aviso = 5 WHERE id = 1").bind(nombre, ensayo).run();
const quincena = (estado: string, extra: { id?: string; limite?: string; pago?: string; ensayo?: number } = {}) =>
  env.DB.prepare(
    "INSERT OR REPLACE INTO oficina_quincenas (sucursal, id, inicio, fin, pago, limite, aviso, estado, ensayo) VALUES (1, ?, '2026-12-01', '2026-12-15', ?, ?, '2026-12-10', ?, ?)",
  ).bind(extra.id ?? "2026-12-1", extra.pago ?? "2026-12-15", extra.limite ?? "2026-12-12", estado, extra.ensayo ?? 0).run();

beforeEach(async () => {
  await env.DB.batch([
    ...TABLAS.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare("DELETE FROM config WHERE clave = 'mis_avisos_libres'"),
    env.DB.prepare("DELETE FROM oficina_ajustes WHERE id <> 1"),
    env.DB.prepare("UPDATE config SET valor = '{\"activo\":true,\"inicio\":\"22:00\",\"fin\":\"06:00\"}' WHERE clave = 'silencio'"),
  ]);
  await sucursal(1);
  await env.ARCHIVOS.delete("historico/crecimiento.json");
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarClaudeSimulado();
  pushes = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
    pushes++;
    return new Response(null, { status: 201 });
  });
  await suscribir();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("cuándo revisa", () => {
  it("sin nada nuevo y ya revisado hoy no llama", async () => {
    await libre(1);
    await yaRevisado();
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("sin libres activos o sin Claude no toca nada", async () => {
    await tarjeta("t1", MEDIODIA);
    const espia = vi.spyOn(env.DB, "prepare");
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(espia).toHaveBeenCalledTimes(1);
    espia.mockRestore();
    await libre(1, { activo: 0 });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    await libre(2);
    expect(await revisarAvisosLibres({ ...E, CLAUDE_SIMULADO: "0", ANTHROPIC_API_KEY: "" }, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    expect(await leerEstado()).toBeNull();
  });

  it("primera corrida solo fija el cursor", async () => {
    await libre(1);
    await tarjeta("vieja", MEDIODIA - 3_600_000, "ALFA 4.º lugar");
    // Antes de las 8:00 no toca la revisión del día: solo guarda el estado.
    const siete = cdmx(HOY, "07:00");
    await env.DB.prepare("UPDATE llegadas SET en = ?").bind(iso(siete - 3_600_000)).run();
    expect(await revisarAvisosLibres(E, siete)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    const e = (await leerEstado())!;
    expect(e).toMatchObject({ cursor: iso(siete), ultimo_dia: "", llamadas_hoy: 0, novedad: false });
    expect(e.huella_oficina).not.toBe("");
    // La revisión del día sí llama, una vez, y la tarjeta vieja no cuenta como nueva.
    await revisarAvisosLibres(E, cdmx(HOY, "08:00"));
    await revisarAvisosLibres(E, cdmx(HOY, "08:10"));
    expect(peticionesClaude()).toHaveLength(1);
    expect(loNuevo()).toBe("(revisión del día)");
    expect((await leerEstado())!.ultimo_dia).toBe(HOY);
  });

  it("primera corrida después de las 8:00: la revisión del día, sin contar lo viejo como nuevo", async () => {
    await libre(1);
    await tarjeta("vieja", MEDIODIA - 3_600_000);
    await revisarAvisosLibres(E, MEDIODIA);
    expect(peticionesClaude()).toHaveLength(1);
    expect(loNuevo()).toBe("(revisión del día)");
    expect(await leerEstado()).toMatchObject({ cursor: iso(MEDIODIA), ultimo_dia: HOY, dia_llamadas: HOY, llamadas_hoy: 1 });
  });

  it("silencio no revisa ni mueve el cursor", async () => {
    await libre(1);
    const noche = cdmx(HOY, "23:00");
    await yaRevisado({}, noche);
    const antes = await leerEstado();
    await tarjeta("nocturna", noche - 60_000);
    expect(await revisarAvisosLibres(E, noche)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    expect(await leerEstado()).toEqual(antes);
    await revisarAvisosLibres(E, cdmx("2026-12-16", "06:10"));
    expect(peticionesClaude()).toHaveLength(1);
    expect(loNuevo()).toContain("Tarjeta nocturna");
  });

  it("tope de 60", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MEDIODIA });
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    await libre(1);
    await yaRevisado({ llamadas_hoy: 59 });
    const vigilancia = async () => ((await (await pedir("/mis-avisos")).json()) as any).vigilancia;
    expect(await vigilancia()).toEqual({ claude: true, pausado: false });
    await yaRevisado({ llamadas_hoy: 60 });
    await tarjeta("t1", MEDIODIA - 1000);
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    expect(await vigilancia()).toEqual({ claude: true, pausado: true });
    // Al día siguiente vuelve a contar desde cero.
    await revisarAvisosLibres(E, MEDIODIA + 86_400_000);
    expect(peticionesClaude()).toHaveLength(1);
    expect(await leerEstado()).toMatchObject({ dia_llamadas: "2026-12-16", llamadas_hoy: 1 });
  });

  it("no lee privados", async () => {
    await libre(1);
    await yaRevisado();
    await tarjeta("bonos-1", MEDIODIA - 1000, "Bono: $1", "bonos", { titulo: "Privada" });
    await env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada) VALUES ('bonos', ?1, ?1)").bind(iso(MEDIODIA - 1000)).run();
    expect(await novedades(E, iso(MEDIODIA - MIN10))).toEqual([]);
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
  });
});

describe("su propio cron", () => {
  const disparar = async (cron: string, ms: number) => {
    const ctx = createExecutionContext();
    await worker.scheduled({ cron, scheduledTime: ms, noRetry() {} } as ScheduledController, E, ctx);
    await waitOnExecutionContext(ctx);
  };
  const vigila = () => peticionesClaude().filter((p) => String(p.system).startsWith("Vigilas avisos")).length;
  const faltaAvisada = async () => (await env.DB.prepare("SELECT avisada FROM faltas WHERE tipo = 'kof'").first<{ avisada: string | null }>())!.avisada;
  const SEIS = cdmx(HOY, "06:00");
  beforeEach(async () => {
    await libre(1);
    await yaRevisado({ novedad: true });
    // Una falta de la noche: el resumen de las 6:00 (cron principal) la marca como avisada.
    await env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada) VALUES ('kof', ?1, ?1)").bind(iso(SEIS - 7_200_000)).run();
  });

  it("el de los avisos solo revisa los avisos libres", async () => {
    await disparar(CRON_AVISOS, SEIS);
    expect(vigila()).toBe(1);
    expect(await faltaAvisada()).toBeNull();
  });

  it("el principal hace lo demás y no toca los avisos libres", async () => {
    const antes = await leerEstado();
    await disparar("*/10 * * * *", SEIS);
    expect(await faltaAvisada()).not.toBeNull();
    expect(vigila()).toBe(0);
    expect(await leerEstado()).toEqual(antes);
  });

  it("los dos están en wrangler.toml, en una sola línea (así los lee regresar.sh)", () => {
    const linea = /^crons = (\[.+\])$/m.exec(wranglerToml)![1];
    expect(JSON.parse(linea)).toEqual(["*/10 * * * *", CRON_AVISOS]);
  });
});

describe("cuándo suena", () => {
  it("tarjeta nueva dispara y suena", async () => {
    await libre(1);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000, "ALFA 4.º lugar");
    contestar({ id: 1, cumple: true, motivo: "ALFA bajó al 4.º lugar" });
    // El push va cifrado: lo que dice se lee justo antes, cuando se pasa a bytes.
    const espia = vi.spyOn(TextEncoder.prototype, "encode");
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(1);
    const textos = espia.mock.calls.map(([t]) => t ?? "").filter((t) => t.startsWith('{"titulo"'));
    espia.mockRestore();
    expect(pushes).toBe(1);
    expect(JSON.parse(textos.at(-1)!)).toMatchObject({ titulo: "🔔 Te aviso si ALFA baja de lugar (1)", cuerpo: "ALFA bajó al 4.º lugar", url: "#/mis-avisos", tag: "mis-avisos-1" });
    expect(await fila()).toMatchObject({ cumple: 1, callado: 0, motivo: "ALFA bajó al 4.º lugar", motivo_aviso: "ALFA bajó al 4.º lugar", ultimo_aviso: iso(MEDIODIA) });
    expect(await leerEstado()).toMatchObject({ cursor: iso(MEDIODIA), llamadas_hoy: 2, novedad: false });
    const p = peticionesClaude()[0] as any;
    expect(p.model).toBe("claude-haiku-5-5");
    expect(p.output_config.effort).toBe("low");
    expect(p.system.startsWith("Vigilas avisos")).toBe(true);
    expect(pedido()).toContain("<datos>\nHoy es martes 15 de diciembre de 2026, 12:00");
    expect(pedido()).toContain("[AV1] Pidió: Avísame de ALFA 1 · Lo entendí: Te aviso si ALFA baja de lugar (1) · Hoy: no se cumple");
    expect(loNuevo()).toMatch(/^Reporte .+: Tarjeta t1 · KPI ALFA 4\.º lugar$/);
  });

  /** Suenan `n` avisos en la misma corrida; devuelve lo que regresó y lo que dice cada push. */
  async function suenan(n: number) {
    for (let i = 1; i <= n; i++) await libre(i);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    contestar(...Array.from({ length: n }, (_, i) => ({ id: i + 1, cumple: true, motivo: `Pasó lo ${i + 1}` })));
    const espia = vi.spyOn(TextEncoder.prototype, "encode");
    const r = await revisarAvisosLibres(E, MEDIODIA);
    const textos = espia.mock.calls.map(([t]) => t ?? "").filter((t) => t.startsWith('{"titulo"'));
    espia.mockRestore();
    const marcados = await env.DB.prepare("SELECT COUNT(*) AS n FROM mis_avisos WHERE cumple = 1 AND ultimo_aviso = ? AND motivo_aviso = motivo").bind(iso(MEDIODIA)).first<{ n: number }>();
    return { r, marcados: marcados!.n, avisos: textos.map((t) => JSON.parse(t) as { titulo: string; cuerpo: string; url: string; tag: string }) };
  }

  it("3 a la vez: un push cada uno", async () => {
    const s = await suenan(3);
    expect(s).toMatchObject({ r: 3, marcados: 3 });
    expect(pushes).toBe(3);
    expect(s.avisos.map((a) => [a.cuerpo, a.tag])).toEqual([1, 2, 3].map((i) => [`Pasó lo ${i}`, `mis-avisos-${i}`]));
  });

  it.each([
    [4, "• Pasó lo 1\n• Pasó lo 2\n• Pasó lo 3\n• Pasó lo 4"],
    [5, "• Pasó lo 1\n• Pasó lo 2\n• Pasó lo 3\n• Pasó lo 4\n• Pasó lo 5"],
    [7, "• Pasó lo 1\n• Pasó lo 2\n• Pasó lo 3\n• Pasó lo 4\n• Pasó lo 5\n• y 2 más"],
  ])("%i a la vez: un solo push con todos, y todos quedan marcados", async (n, cuerpo) => {
    const s = await suenan(n);
    expect(s).toMatchObject({ r: 1, marcados: n });
    expect(pushes).toBe(1);
    expect(s.avisos).toEqual([expect.objectContaining({ titulo: `🔔 ${n} avisos`, cuerpo, url: "#/mis-avisos", tag: "mis-avisos-varios" })]);
  });

  it("sigue cumpliéndose: no suena dos veces", async () => {
    await libre(1);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    contestar({ id: 1, cumple: true, motivo: "ALFA bajó" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(1);
    await tarjeta("t2", MEDIODIA + 1000);
    contestar({ id: 1, cumple: true, motivo: "ALFA sigue abajo" });
    expect(await revisarAvisosLibres(E, MEDIODIA + MIN10)).toBe(0);
    expect(pushes).toBe(1);
    expect(await fila()).toMatchObject({ cumple: 1, motivo: "ALFA sigue abajo", motivo_aviso: "ALFA bajó", ultimo_aviso: iso(MEDIODIA) });
    expect(pedido(1)).toContain("Hoy: se cumple · Motivo anterior: ALFA bajó");
  });

  it("deja de cumplirse y vuelve: suena otra vez", async () => {
    await libre(1);
    await yaRevisado();
    const salidas = [];
    for (const [i, cumple] of [true, false, true].entries()) {
      const t = MEDIODIA + i * MIN10;
      await tarjeta(`t${i}`, t - 1000);
      contestar({ id: 1, cumple, motivo: cumple ? "ALFA bajó" : "ALFA está bien" });
      salidas.push(await revisarAvisosLibres(E, t));
    }
    expect(salidas).toEqual([1, 0, 1]);
    expect(pushes).toBe(2);
  });

  it("callado no suena hasta un false", async () => {
    await libre(1, { cumple: 1, callado: 1, motivo: "M", ultimo_aviso: "ya", rechazos: JSON.stringify(["ALFA empató"]) });
    await yaRevisado();
    const salidas = [];
    for (const [i, cumple] of [true, false, true].entries()) {
      const t = MEDIODIA + i * MIN10;
      await tarjeta(`t${i}`, t - 1000);
      contestar({ id: 1, cumple, motivo: "ALFA cambió" });
      salidas.push(await revisarAvisosLibres(E, t));
      if (i === 0) expect((await fila())!.callado).toBe(1);
      if (i === 1) expect(await fila()).toMatchObject({ cumple: 0, callado: 0 });
    }
    expect(salidas).toEqual([0, 0, 1]);
    expect(pedido()).toContain("Alejandro dijo que esto NO era: ALFA empató");
  });

  it("id desconocido o apagado se ignora", async () => {
    await libre(1);
    await libre(2, { activo: 0 });
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    contestar({ id: 99, cumple: true, motivo: "x" }, { id: 2, cumple: true, motivo: "x" }, { id: 1.5, cumple: true, motivo: "x" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(pushes).toBe(0);
    expect((await fila(2))!.cumple).toBe(0);
    expect(pedido()).not.toContain("[AV2]");
    expect((await leerEstado())!.cursor).toBe(iso(MEDIODIA));
  });

  it("cifra sin respaldo no cambia el aviso", async () => {
    await libre(1);
    await libre(2);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    contestar({ id: 1, cumple: true, motivo: "ALFA bajó 37 %" }, { id: 2, cumple: true, motivo: "ALFA bajó" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(1);
    expect(await fila(1)).toMatchObject({ cumple: 0, motivo: null });
    expect(await fila(2)).toMatchObject({ cumple: 1, motivo: "ALFA bajó" });
  });

  it("el motivo puede citar la cifra de su motivo anterior", async () => {
    await libre(1, { motivo: "ALFA va en 72%" });
    await libre(2);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000, "ALFA 65%");
    contestar({ id: 1, cumple: true, motivo: "ALFA bajó de 72% a 65%" }, { id: 2, cumple: true, motivo: "ALFA bajó de 72% a 65%" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(1);
    expect(await fila(1)).toMatchObject({ cumple: 1, motivo_aviso: "ALFA bajó de 72% a 65%" });
    expect((await fila(2))!.cumple).toBe(0);
  });

  it("las instrucciones dicen cómo comparar un cambio y qué es un evento", async () => {
    await libre(1);
    await yaRevisado({ novedad: true });
    await revisarAvisosLibres(E, MEDIODIA);
    const sistema = (peticionesClaude()[0] as any).system as string;
    expect(sistema).toMatch(/cambio \(baja, sube, cambia\)[^\n]*Motivo anterior/);
    expect(sistema).toMatch(/Si no hay Motivo anterior, o no trae cifra ni lugar, cumple: false/);
    expect(sistema).toMatch(/Si no se cumple,[^\n]*lugar o la cifra de hoy[^\n]*nunca solo "sin cambios"/);
    expect(sistema).toMatch(/"evento": true[^\n]*LO NUEVO/);
  });

  it("el motivo puede citar el umbral del propio aviso, no el de otro", async () => {
    await libre(1, { texto: "Avísame si no llega a 43 registrados" });
    await libre(2);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    contestar({ id: 1, cumple: true, motivo: "No llega a 43 registrados" }, { id: 2, cumple: true, motivo: "No llega a 43 registrados" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(1);
    expect((await fila(1))!.cumple).toBe(1);
    expect((await fila(2))!.cumple).toBe(0);
  });

  it("el motivo se recorta a 120 sin partir palabras", async () => {
    await libre(1);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    contestar({ id: 1, cumple: true, motivo: "ALFA bajó de lugar ".repeat(10) });
    await revisarAvisosLibres(E, MEDIODIA);
    const { motivo } = (await fila())!;
    expect(motivo.length).toBeLessThanOrEqual(120);
    expect(motivo).toMatch(/(ALFA|bajó|de|lugar)…$/);
  });
});

describe("fallos y carreras", () => {
  it("Claude falla: nada cambia y se reintenta", async () => {
    await libre(1);
    await yaRevisado();
    const antes = (await leerEstado())!;
    await tarjeta("t1", MEDIODIA - 1000);
    falla();
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(await leerEstado()).toEqual({ ...antes, llamadas_hoy: 2 });
    expect(await fila()).toMatchObject({ cumple: 0, motivo: null });
    forzarRespuestaClaude(mensajeClaude("", "refusal"));
    expect(await revisarAvisosLibres(E, MEDIODIA + MIN10)).toBe(0);
    forzarRespuestaClaude(mensajeClaude('{"avisos":[', "max_tokens"));
    expect(await revisarAvisosLibres(E, MEDIODIA + 2 * MIN10)).toBe(0);
    expect(await leerEstado()).toEqual({ ...antes, llamadas_hoy: 4 });
    await revisarAvisosLibres(E, MEDIODIA + 3 * MIN10);
    expect(peticionesClaude()).toHaveLength(4);
    expect((await leerEstado())!.cursor).toBe(iso(MEDIODIA + 3 * MIN10));
  });

  it("si Claude falla, la novedad se queda", async () => {
    await libre(1);
    await yaRevisado({ novedad: true });
    falla();
    await revisarAvisosLibres(E, MEDIODIA);
    expect(await leerEstado()).toMatchObject({ novedad: true, llamadas_hoy: 2 });
    await revisarAvisosLibres(E, MEDIODIA + MIN10);
    expect(peticionesClaude()).toHaveLength(2);
    expect((await leerEstado())!.novedad).toBe(false);
  });

  it("la llamada se cuenta y la novedad se consume antes de preguntarle a Claude", async () => {
    await libre(1);
    await yaRevisado({ novedad: true });
    let durante: Estado | null = null;
    await contestarDespuesDe(async () => { durante = await leerEstado(); });
    await revisarAvisosLibres(E, MEDIODIA);
    expect(durante).toMatchObject({ llamadas_hoy: 2, novedad: false });
  });

  it("un libre creado mientras Claude contesta se revisa en la siguiente corrida", async () => {
    await libre(1);
    await yaRevisado({ novedad: true });
    await contestarDespuesDe(() => marcarNovedad(E));
    await revisarAvisosLibres(E, MEDIODIA);
    expect(await leerEstado()).toMatchObject({ novedad: true, cursor: iso(MEDIODIA) });
    await revisarAvisosLibres(E, MEDIODIA + MIN10);
    expect(peticionesClaude()).toHaveLength(2);
  });

  it.each([
    ["apagado", "UPDATE mis_avisos SET activo = 0"],
    ["cambiado", "UPDATE mis_avisos SET entendido = 'Otra cosa'"],
    ["vuelto regla", "UPDATE mis_avisos SET clase = 'regla'"],
    ["borrado", "DELETE FROM mis_avisos"],
  ])("un aviso %s mientras Claude contesta no cambia ni suena", async (_, sql) => {
    await libre(1);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    await contestarDespuesDe(() => env.DB.prepare(sql).run(), { id: 1, cumple: true, motivo: "ALFA bajó" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(pushes).toBe(0);
    expect((await fila())?.cumple ?? 0).toBe(0);
  });

  it.each([true, false])("callado mientras Claude contesta (%s): no suena y sigue callado", async (cumple) => {
    await libre(1, { ultimo_aviso: "ya" });
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    await contestarDespuesDe(() => env.DB.prepare("UPDATE mis_avisos SET callado = 1").run(), { id: 1, cumple, motivo: "ALFA bajó" });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(await fila()).toMatchObject({ callado: 1, cumple: cumple ? 1 : 0 });
  });

  it("si apagan todos los avisos antes de preguntar, no llama ni cuenta la llamada", async () => {
    await libre(1);
    await yaRevisado({ novedad: true });
    const antes = await leerEstado();
    // Justo mientras se arma el contexto (el ranking se lee de R2).
    const espia = vi.spyOn(env.ARCHIVOS, "get").mockImplementation((async () => {
      await env.DB.prepare("UPDATE mis_avisos SET activo = 0").run();
      return null;
    }) as never);
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(espia).toHaveBeenCalled();
    expect(peticionesClaude()).toHaveLength(0);
    expect(await leerEstado()).toEqual(antes);
  });

  it("la fila queda marcada aunque el push falle", async () => {
    await libre(1);
    await yaRevisado();
    await tarjeta("t1", MEDIODIA - 1000);
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error("sin red"));
    contestar({ id: 1, cumple: true, motivo: "ALFA bajó" });
    await revisarAvisosLibres(E, MEDIODIA);
    expect(await fila()).toMatchObject({ cumple: 1, ultimo_aviso: iso(MEDIODIA) });
  });
});

describe("No era esto", () => {
  const CORREO = "Correo de Banco: te piden un pago";
  const noEra = async () => (await (await pedir("/mis-avisos/1", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) })).json<any>()).aviso;
  /** Una corrida con algo nuevo y el veredicto dado. */
  const corrida = async (i: number, cumple: boolean, motivo: string) => {
    const t = MEDIODIA + i * MIN10;
    await tarjeta(`t${i}`, t - 1000);
    contestar({ id: 1, cumple, motivo });
    return revisarAvisosLibres(E, t);
  };
  beforeEach(async () => {
    await libre(1);
    await yaRevisado();
    expect(await corrida(0, true, CORREO)).toBe(1);
  });

  it("tras un veredicto que no, guarda lo que decía el push, no calla, y el siguiente sí suena", async () => {
    await corrida(1, false, "No ha llegado correo de Banco");
    expect(await fila()).toMatchObject({ motivo: "No ha llegado correo de Banco", motivo_aviso: CORREO });
    expect(await noEra()).toMatchObject({ callado: false, motivo_aviso: null, opinable: false, rechazos: JSON.stringify([CORREO]) });
    expect(await corrida(2, true, "Correo de Banco: otro")).toBe(1);
    expect(pedido(2)).toContain(`Alejandro dijo que esto NO era: ${CORREO}`);
  });

  it("si se sigue cumpliendo con otro motivo, guarda lo que decía el push y lo calla", async () => {
    await corrida(1, true, "Banco insiste");
    expect(await noEra()).toMatchObject({ cumple: true, callado: true, motivo: "Banco insiste", rechazos: JSON.stringify([CORREO]) });
    expect(await corrida(2, true, "Banco sigue")).toBe(0);
  });
});

describe("eventos: se rearman cuando deja de llegar algo", () => {
  const corrida = async (i: number, evento: boolean, motivo: string) => {
    const t = MEDIODIA + i * MIN10;
    await tarjeta(`t${i}`, t - 1000);
    contestar({ id: 1, cumple: true, motivo, evento });
    return revisarAvisosLibres(E, t);
  };
  const callada = (i: number) => revisarAvisosLibres(E, MEDIODIA + i * MIN10);
  beforeEach(async () => {
    await libre(1);
    await yaRevisado();
  });

  it("suena, corrida sin nada nuevo, y el segundo evento vuelve a sonar sin otra llamada en medio", async () => {
    expect(await corrida(0, true, "Escribió Banco")).toBe(1);
    expect(await fila()).toMatchObject({ cumple: 1, evento: 1 });
    expect(await callada(1)).toBe(0);
    expect(await fila()).toMatchObject({ cumple: 0, evento: 0, motivo: "Escribió Banco", motivo_aviso: "Escribió Banco" });
    expect(peticionesClaude()).toHaveLength(1);
    expect(await corrida(2, true, "Banco escribió otra vez")).toBe(1);
    expect(peticionesClaude()).toHaveLength(2);
    expect(pushes).toBe(2);
  });

  it("dos llegadas en corridas seguidas dan un solo push", async () => {
    expect(await corrida(0, true, "Escribió Banco")).toBe(1);
    expect(await corrida(1, true, "Banco escribió otra vez")).toBe(0);
    expect(await fila()).toMatchObject({ cumple: 1, evento: 1 });
  });

  it("No era esto no calla el siguiente evento", async () => {
    await corrida(0, true, "Escribió Banco");
    expect((await pedir("/mis-avisos/1", { method: "PATCH", body: JSON.stringify({ opinion: "no" }) })).status).toBe(200);
    expect((await fila())!.callado).toBe(1);
    await callada(1);
    expect(await fila()).toMatchObject({ cumple: 0, callado: 0, evento: 0 });
    expect(await corrida(2, true, "Banco escribió otra vez")).toBe(1);
  });

  it("un estado que se sigue cumpliendo no se rearma", async () => {
    await corrida(0, false, "ALFA va abajo");
    await callada(1);
    expect(await fila()).toMatchObject({ cumple: 1, evento: 0 });
    expect(await corrida(2, false, "ALFA sigue abajo")).toBe(0);
  });

  it("en el silencio no se rearma", async () => {
    await corrida(0, true, "Escribió Banco");
    await revisarAvisosLibres(E, cdmx(HOY, "23:00"));
    expect(await fila()).toMatchObject({ cumple: 1, evento: 1 });
  });

  it("antes de la revisión del día: Claude ya lo ve como no cumplido", async () => {
    await corrida(0, true, "Escribió Banco");
    await callada(144);
    expect(peticionesClaude()).toHaveLength(2);
    expect(pedido(1)).toContain("Hoy: no se cumple · Motivo anterior: Escribió Banco");
  });

  it("la revisión del día, sin nada nuevo, no repite un evento viejo", async () => {
    await corrida(0, true, "Escribió Banco");
    await callada(1);
    contestar({ id: 1, cumple: true, motivo: "Banco te escribió", evento: true });
    expect(await revisarAvisosLibres(E, cdmx("2026-12-16", "08:00"))).toBe(0);
    expect(peticionesClaude()).toHaveLength(2);
    expect(loNuevo(1)).toBe("(revisión del día)");
    expect(pushes).toBe(1);
    expect(await fila()).toMatchObject({ cumple: 0, callado: 0, evento: 0, motivo: "Escribió Banco", ultimo_aviso: iso(MEDIODIA) });
    // La revisión sí cuenta como hecha, y un estado en la misma situación sí suena.
    expect((await leerEstado())!.ultimo_dia).toBe("2026-12-16");
    await yaRevisado({ novedad: true });
    contestar({ id: 1, cumple: true, motivo: "ALFA va abajo", evento: false });
    expect(await callada(2)).toBe(1);
  });

  it("un no con evento true se guarda con evento 0", async () => {
    await tarjeta("x", MEDIODIA - 1000);
    contestar({ id: 1, cumple: false, motivo: "Nada", evento: true });
    await callada(0);
    expect(await fila()).toMatchObject({ cumple: 0, evento: 0, motivo: "Nada" });
  });

  it("un cambio de Oficina también cuenta como algo que llegó", async () => {
    await sucursal(0);
    await quincena("borrador");
    await yaRevisado();
    await quincena("enviada");
    contestar({ id: 1, cumple: true, motivo: "Enviaron la quincena", evento: true });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(1);
    expect((await fila())!.evento).toBe(1);
  });

  it("una corrida callada sin eventos por rearmar no gasta otra consulta", async () => {
    const consultas = async () => {
      const c = contarConsultas(env.DB);
      await revisarAvisosLibres({ ...E, DB: c.db }, MEDIODIA);
      return c.n();
    };
    const base = await consultas();
    await env.DB.prepare("UPDATE mis_avisos SET cumple = 1, evento = 1").run();
    expect(await consultas()).toBe(base + 1);
    expect(await consultas()).toBe(base);
  });
});

describe("marcarNovedad", () => {
  it("crear un libre cuenta como novedad", async () => {
    await yaRevisado();
    const r = await pedir("/mis-avisos", { method: "POST", body: JSON.stringify({ clase: "libre", texto: "Avísame si ALFA baja", entendido: "Te aviso si ALFA baja" }) });
    expect(r.status).toBe(201);
    expect((await leerEstado())!.novedad).toBe(true);
    await revisarAvisosLibres(E, MEDIODIA);
    expect(peticionesClaude()).toHaveLength(1);
    expect((await leerEstado())!.novedad).toBe(false);
  });

  it("sin estado lo crea con el cursor de ahora, y la huella vacía no cuenta como cambio", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MEDIODIA });
    await marcarNovedad(E);
    expect(await leerEstado()).toEqual({ cursor: iso(MEDIODIA), huella_oficina: "", ultimo_dia: "", dia_llamadas: "", llamadas_hoy: 0, novedad: true });
    await yaRevisado({ huella_oficina: "" });
    await libre(1);
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    expect((await leerEstado())!.huella_oficina).toBe((await huellaOficina(E, MEDIODIA)).huella);
  });

  it("nunca lanza: el POST contesta 201 aunque falle", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await env.DB.prepare("INSERT INTO config (clave, valor, actualizado) VALUES ('mis_avisos_libres', 'no es json', '2026-12-15')").run();
    const r = await pedir("/mis-avisos", { method: "POST", body: JSON.stringify({ clase: "libre", texto: "Avísame si ALFA baja", entendido: "Te aviso si ALFA baja" }) });
    expect(r.status).toBe(201);
    expect(error).toHaveBeenCalled();
    // La vigilancia se repone sola: un estado ilegible cuenta como si no hubiera.
    await revisarAvisosLibres(E, MEDIODIA);
    expect((await leerEstado())!.cursor).toBe(iso(MEDIODIA));
  });
});

describe("LO NUEVO", () => {
  it("tarjetas, correos y faltas desde el cursor, sin importados", async () => {
    const desde = MEDIODIA - MIN10;
    await tarjeta("vieja", desde);
    await tarjeta("importada", desde + 1, null, "budget", { importado: 1 });
    await tarjeta("t1", desde + 1000, "ALFA 64 %");
    await correo("c1", desde + 2000, "Te piden autorizar un pago");
    await correo("c2", desde + 2000, "Publicidad", 0);
    await correo("c3", desde + 2000, "No era", 1, "no");
    const falta = (tipo: string) => env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada) VALUES (?, ?, ?)").bind(tipo, iso(desde - 1000), iso(desde + 3000)).run();
    await falta("kof");
    await falta("compras");
    // Compras llegó tarde: ya no es una falta.
    await env.DB.prepare("INSERT INTO llegadas (card_id, tipo, en) VALUES ('x', 'compras', ?)").bind(iso(desde + 4000)).run();
    const l = await novedades(E, iso(desde));
    expect(l).toHaveLength(3);
    expect(l[0]).toMatch(/^Reporte .+: Tarjeta t1 · KPI ALFA 64 %$/);
    expect(l[1]).toBe("Correo importante de Banco: Te piden autorizar un pago");
    expect(l[2]).toMatch(/^No llegó .+/);
  });

  it("editar el pie de una tarjeta no cuenta como nuevo; que vuelva a llegar, sí, y en una sola línea", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: MEDIODIA - 3_600_000 });
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    expect((await ingestar({ id: "k1", tipo: "kof", titulo: "Corte uno" })).status).toBeLessThan(300);
    await libre(1);
    await yaRevisado();
    vi.setSystemTime(MEDIODIA - 60_000);
    expect((await pedir("/cards/k1", { method: "PATCH", body: JSON.stringify({ pie: "Pie editado" }) })).status).toBe(200);
    await revisarAvisosLibres(E, MEDIODIA);
    expect(peticionesClaude()).toHaveLength(0);
    for (const s of [60_000, 90_000]) {
      vi.setSystemTime(MEDIODIA + s);
      expect((await ingestar({ id: "k1", tipo: "kof", titulo: "Corte uno" })).status).toBeLessThan(300);
    }
    await revisarAvisosLibres(E, MEDIODIA + MIN10);
    expect(peticionesClaude()).toHaveLength(1);
    expect(loNuevo()).toMatch(/^Reporte [^\n]+: Corte uno$/);
  });

  it("hasta 40 líneas, las más nuevas", async () => {
    for (let i = 0; i < 45; i++) await tarjeta(`t${i}`, MEDIODIA + i);
    const l = await novedades(E, iso(MEDIODIA - 1));
    expect(l).toHaveLength(40);
    expect(l.at(-1)).toContain("Tarjeta t44");
  });

  it("un aviso nuevo no cuenta lo de antes de que existiera ningún libre", async () => {
    await libre(1, { creado: iso(MEDIODIA - 60_000) });
    await yaRevisado({ cursor: iso(MEDIODIA - 5 * 86_400_000), novedad: true });
    await tarjeta("antes", MEDIODIA - 120_000);
    await tarjeta("despues", MEDIODIA - 30_000);
    await revisarAvisosLibres(E, MEDIODIA);
    expect(loNuevo()).toContain("Tarjeta despues");
    expect(loNuevo()).not.toContain("Tarjeta antes");
  });
});

describe("LO NUEVO: límite hacia atrás", () => {
  it("un aviso prendido tras semanas apagado no cuenta lo de hace más de 3 días", async () => {
    await libre(1);
    await yaRevisado({ cursor: "2026-11-01T00:00:00.000Z" });
    await tarjeta("vieja", MEDIODIA - 5 * 86_400_000);
    await tarjeta("reciente", MEDIODIA - 86_400_000);
    await revisarAvisosLibres(E, MEDIODIA);
    expect(loNuevo()).toContain("Tarjeta reciente");
    expect(loNuevo()).not.toContain("Tarjeta vieja");
  });
});

describe("Oficina", () => {
  it("Oficina en ensayo no dispara", async () => {
    await libre(1);
    await quincena("borrador", { ensayo: 1 });
    await yaRevisado();
    await quincena("enviada", { ensayo: 1 });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    const c = await contextoAvisos(E, MEDIODIA, []);
    expect(c).toContain("OFICINA:");
    expect(c).not.toContain("Sucursal Uno");
  });

  it("una quincena de ensayo en una sucursal real tampoco", async () => {
    await libre(1);
    await sucursal(0);
    await quincena("borrador", { ensayo: 1 });
    await yaRevisado();
    await quincena("enviada", { ensayo: 1 });
    expect(await revisarAvisosLibres(E, MEDIODIA)).toBe(0);
    expect(peticionesClaude()).toHaveLength(0);
    expect((await huellaOficina(E, MEDIODIA)).lineas.join()).not.toContain("enviada");
  });

  it("Oficina real dispara", async () => {
    await libre(1);
    await sucursal(0);
    await quincena("borrador");
    await yaRevisado();
    await quincena("enviada");
    await revisarAvisosLibres(E, MEDIODIA);
    expect(peticionesClaude()).toHaveLength(1);
    expect(pedido()).toContain("Sucursal Uno");
    expect(loNuevo()).toBe("Cambió Oficina (ver OFICINA)");
    await revisarAvisosLibres(E, MEDIODIA + MIN10);
    expect(peticionesClaude()).toHaveLength(1);
  });

  it("la huella dice quincena, estado y si venció; la línea, días al pago y cargos por quitar", async () => {
    await sucursal(0);
    await quincena("aprobada", { id: "2026-11-2" });
    await quincena("borrador", { limite: "2026-12-15", pago: "2026-12-18" });
    await env.DB.batch([
      env.DB.prepare("INSERT INTO oficina_distribuidores (id, numero, nombre, renta, alta) VALUES (1, '1', 'ALFA', 1, '2026-01-01')"),
      env.DB.prepare("INSERT INTO oficina_cargos (distribuidor_id, mes, tipo, monto, estado, creado) VALUES (1, '2026-12', 'multa', 1, 'quitar_pendiente', 'x')"),
    ]);
    const r = await huellaOficina(E, MEDIODIA);
    expect(JSON.parse(r.huella)).toEqual([[1, "2026-12-1", "borrador", false]]);
    expect(r.lineas).toHaveLength(1);
    expect(r.lineas[0]).toContain("faltan 3 días");
    expect(r.lineas[0]).toContain("1 cargo por quitar");
    // Al pasar el límite sin enviar, vence.
    expect(JSON.parse((await huellaOficina(E, MEDIODIA + 86_400_000)).huella)).toEqual([[1, "2026-12-1", "borrador", true]]);
    await quincena("enviada", { limite: "2026-12-15" });
    expect(JSON.parse((await huellaOficina(E, MEDIODIA + 86_400_000)).huella)).toEqual([[1, "2026-12-1", "enviada", false]]);
  });

  it("la quincena en curso que nadie ha abierto cuenta como sin capturar (igual que el cron de Oficina)", async () => {
    await sucursal(0);
    await quincena("aprobada", { id: "2026-11-2" });
    const r = await huellaOficina(E, MEDIODIA);
    expect(JSON.parse(r.huella)).toEqual([[1, "2026-12-1", "borrador", true]]);
    expect(r.lineas[0]).toContain("sin capturar");
    // Aprobada la de esta quincena, se muestra esa.
    await quincena("aprobada");
    expect(JSON.parse((await huellaOficina(E, MEDIODIA)).huella)).toEqual([[1, "2026-12-1", "aprobada", false]]);
  });
});

describe("contexto", () => {
  it("CIFRAS con líderes, HyCite y budget", async () => {
    await env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta, archivado) VALUES ('X', '2026-12-10', 'ALFA', 64, 100, 51)").run();
    const doce = (v: number) => [v, ...Array(11).fill(0)];
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify({ current: 2026, years: { "2026": { cur: 0, cutDate: "2026-01-31", T: [
      { id: "1", n: "BETA", a: doce(10), b: doce(20) }, { id: "13588", n: "DIRECTOR UNO", a: doce(10), b: doce(11) },
    ] } } }));
    const c = await contextoAvisos(E, MEDIODIA, ["Reporte X"]);
    expect(c).toMatch(/CIFRAS:[\s\S]*ALFA 64% al ritmo[\s\S]*1\.º BETA[\s\S]*2\.º DIRECTOR UNO \(CHASEP\)[\s\S]*ALFA 51%[\s\S]*OFICINA:[\s\S]*LO NUEVO:\nReporte X$/);
  });

  it("una sección que falla lo dice y no tumba lo demás", async () => {
    await env.ARCHIVOS.put("historico/crecimiento.json", "no es json");
    const c = await contextoAvisos(E, MEDIODIA, []);
    expect(c).toContain("(no se pudo leer el ranking HyCite)");
    expect(c).toContain("LO NUEVO:\n(revisión del día)");
  });
});

describe("límite de D1 por invocación", () => {
  it("pocas consultas aunque haya 50 avisos", async () => {
    for (let i = 1; i <= 50; i++) await libre(i);
    await yaRevisado();
    // Cuenta ejecuciones (first/all/run/raw y cada batch), como el límite de 50 por invocación.
    const a = contarConsultas(env.DB);
    await revisarAvisosLibres({ ...E, DB: a.db } as Cloudflare.Env, MEDIODIA);
    const callada = a.n();
    await marcarNovedad(E);
    contestar(...Array.from({ length: 50 }, (_, i) => ({ id: i + 1, cumple: false, motivo: "Sin cambios" })));
    const b = contarConsultas(env.DB);
    await revisarAvisosLibres({ ...E, DB: b.db } as Cloudflare.Env, MEDIODIA);
    const completa = b.n(); // medido el 19-dic-2026: 5 y 25
    expect((await fila(50))!.motivo).toBe("Sin cambios");
    expect(callada).toBeLessThanOrEqual(5);
    expect(completa).toBeLessThanOrEqual(35);
  });
});
