import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cabecerasClaude, encolarClaude, forzarRespuestaClaude, mensajeClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { fijarAgendaSimulada, llamadasGmailSimuladas } from "../src/gmail-simulado";
import { app } from "../src/index";
import { armarContexto, fechaCorte, fechaHumana, LIMITE_MS, lineaDeCortes, nuevaPlatica, responder, resumenConsulta, sinRespaldoPregunta, textoAgenda } from "../src/pregunta";
import { contarConsultas, ingestar, sesionDePrueba, subirArchivo } from "./ayudas";

const E = { ...env, CLAUDE_SIMULADO: "1", CORREO_SIMULADO: "1" } as Cloudflare.Env;

let auth: Record<string, string>;
const pedir = (ruta: string, init: RequestInit = {}, entorno = E) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, entorno));
const preguntar = (texto: unknown, entorno = E) =>
  pedir("/pregunta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto }) }, entorno);

async function conectar() {
  const r = await pedir("/correo/conectar", { method: "POST" });
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  expect((await pedir(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`)).status).toBe(200);
}

const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();

async function corteBudget(id: string, fecha: string) {
  const archivos = [];
  for (const [nombre, mime] of [["01 Global por subterritorio D13.png", "image/png"], ["02 ALFA D13.png", "image/png"], ["03 BETA D13.png", "image/png"], ["Corte Budget D13 (PDF completo).pdf", "application/pdf"]]) {
    const datos = `${id}-${nombre}`;
    archivos.push({ nombre, mime, bytes: datos.length, sha256: await subirArchivo(datos, mime) });
  }
  const r = await ingestar({ id, tipo: "budget", fecha, generado: fecha, kpi: "Budget D: 28.2%", archivos });
  expect(r.status).toBeLessThan(300);
}

async function reporte(id: string, tipo: string, fecha: string, kpi: string | null) {
  const datos = `${id}-datos`;
  const sha = await subirArchivo(datos, "application/pdf");
  const r = await ingestar({ id, tipo, fecha, generado: fecha, kpi, archivos: [{ nombre: `${id}.pdf`, mime: "application/pdf", bytes: datos.length, sha256: sha }] });
  expect(r.status).toBeLessThan(300);
}

const importante = (mensaje: string, recibido: string, opinion: string | null = null) =>
  env.DB.prepare(
    `INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, clasificado, intentos, opinion)
     VALUES (?1, 'h-' || ?1, 'Banco ' || ?1, 'avisos@banco.ejemplo', 'Asunto ' || ?1, ?2, 1, 'Te toca revisarlo', ?2, 1, ?3)`,
  ).bind(mensaje, recibido, opinion).run();

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM cards"),
    env.DB.prepare("DELETE FROM correo_importancia"),
    env.DB.prepare("DELETE FROM correo_cuenta"),
    env.DB.prepare("DELETE FROM faltas"),
    env.DB.prepare("DELETE FROM llegadas"),
    env.DB.prepare("DELETE FROM pendientes"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarClaudeSimulado();
  fijarAgendaSimulada("ok");
});

describe("piezas", () => {
  it("la fecha en palabras, en hora de CDMX", () => {
    expect(fechaHumana(Date.parse("2026-12-14T01:55:00Z"))).toBe("domingo 13 de diciembre de 2026, 19:55");
    expect(fechaHumana(Date.parse("2026-12-15T12:05:00Z"))).toBe("martes 15 de diciembre de 2026, 6:05");
  });

  it("la agenda en una línea, y qué falta cuando no se puede ver", () => {
    const ok = textoAgenda("Hoy", "2026-12-13", {
      estado: "ok",
      eventos: [
        { titulo: "Pago de la renta", dia: "2026-12-13", inicio: null, fin: null, todo_el_dia: true, lugar: null },
        { titulo: "Junta", dia: "2026-12-13", inicio: "2026-12-13T09:00:00-06:00", fin: "2026-12-13T10:30:00-06:00", todo_el_dia: false, lugar: "Oficina" },
      ],
    });
    expect(ok).toBe("Hoy (2026-12-13): todo el día Pago de la renta; 9:00–10:30 Junta (Oficina).");
    expect(textoAgenda("Hoy", "2026-12-13", { estado: "sin_permiso", eventos: [] })).toContain("falta el permiso de Calendar");
    expect(textoAgenda("Mañana", "2026-12-14", { estado: "ok", eventos: [] })).toBe("Mañana (2026-12-14): sin eventos.");
  });
});

describe("fecha del corte en la respuesta", () => {
  const tb = (fuente: string, corte: string | null) => ({ id: "T1", titulo: "", columnas: [], filas: [], nota: null, faltan: [], resumen: "", fuente, corte, ruta: null });
  it("fechaCorte escribe días y meses", () => {
    expect(fechaCorte("2026-12-01")?.texto).toBe("1-dic-2026");
    expect(fechaCorte("2026-09")?.texto).toBe("septiembre 2026");
    expect(fechaCorte("corte raro")).toBeNull();
  });
  it("lineaDeCortes agrega solo las fechas que el texto no dice, una vez por fuente y corte", () => {
    const tablas = [tb("HyCite · Mexico Purchase Growth", "2026-12-01"), tb("Budget", "2026-12-13"), tb("Budget", "2026-12-13"), tb("Radiografía", null)];
    expect(lineaDeCortes("Vas bien.", tablas)).toBe("Datos: HyCite · Mexico Purchase Growth al 1-dic-2026; Budget al 13-dic-2026.");
    expect(lineaDeCortes("HyCite al 1 de diciembre y budget al 13-dic.", tablas)).toBe("");
    expect(lineaDeCortes("Budget del 13 de diciembre de 2026.", tablas)).toBe("Datos: HyCite · Mexico Purchase Growth al 1-dic-2026.");
  });
  it("el 1 de diciembre no cuenta dentro del 11 de diciembre", () => {
    expect(lineaDeCortes("Al 11 de diciembre.", [tb("HyCite", "2026-12-01")])).toBe("Datos: HyCite al 1-dic-2026.");
  });
});

describe("el contexto", () => {
  it("la última tarjeta de cada tipo, pendientes, correos y agenda; sin importadas ni lo marcado como incorrecto", async () => {
    await conectar();
    await reporte("budget-X-vieja", "budget", hace(5), "Budget viejo 50%");
    await reporte("budget-D-nueva", "budget", hace(1), "Budget X: 92% · +4 pts vs D");
    await reporte("compras-1", "compras", hace(2), "Compras $26,922");
    await env.DB.prepare("UPDATE cards SET importado = 1 WHERE id = 'compras-1'").run();
    await env.DB.prepare(
      "INSERT INTO card_explicacion (card_id, version, lineas, explicable, modelo, generado, intentos, opinion) VALUES ('budget-D-nueva', 1, ?, 1, 'x', ?, 1, 'no')",
    ).bind(JSON.stringify(["Explicación que Alejandro marcó mal."]), hace(0)).run();
    await importante("m1", hace(1));
    await importante("m2", hace(1), "no");
    await importante("m3", hace(9));

    const ctx = await armarContexto(E, Date.now());
    expect(ctx.texto).toContain("KPI: Budget X: 92% · +4 pts vs D");
    expect(ctx.texto).not.toContain("Budget viejo");
    expect(ctx.texto).not.toContain("26,922");
    expect(ctx.texto).not.toContain("marcó mal");
    expect(ctx.texto).toContain("Banco m1");
    expect(ctx.texto).not.toContain("Banco m2");
    expect(ctx.texto).not.toContain("Banco m3");
    expect(ctx.texto).toContain("Por reenviar:");
    expect(ctx.texto).toMatch(/\[AGENDA\] Hoy \(\d{4}-\d{2}-\d{2}\): .*Junta de líderes/);
    expect(ctx.texto).toMatch(/\[AGENDA\] Mañana/);
    expect(ctx.fuentes.R1).toEqual({ titulo: expect.any(String), ruta: "#/tarjeta/budget-D-nueva" });
    expect(ctx.fuentes.C1.ruta).toBe("#/correo/m1");
    expect(ctx.fuentes.R2).toBeUndefined();
  });

  it("no lee ni entrega Mis bonos y fondo NL (privado)", async () => {
    await reporte("bonos-nov", "bonos", hace(1), "Bono noviembre $12,345");
    const ctx = await armarContexto(E, Date.now());
    expect(ctx.texto).not.toContain("12,345");
    expect(ctx.texto).not.toContain("bonos-nov");
    expect(Object.values(ctx.fuentes).some((f) => f.ruta?.includes("bonos-nov"))).toBe(false);
  });

  it("una falta de un reporte privado no sale en ESTADO; las demás sí", async () => {
    const config = await (await pedir("/config")).json<{ tipos: { id: string; nombre: string }[] }>();
    const nombre = (id: string) => config.tipos.find((t) => t.id === id)!.nombre;
    const falta = (tipo: string) => env.DB.prepare("INSERT INTO faltas (tipo, esperada, detectada) VALUES (?1, ?2, ?2)").bind(tipo, hace(0.1)).run();
    await falta("bonos");
    let { texto } = await armarContexto(E, Date.now());
    expect(texto).not.toContain(nombre("bonos"));
    expect(texto).toContain("Todos los reportes esperados");
    await falta("kof");
    ({ texto } = await armarContexto(E, Date.now()));
    expect(texto).toContain(`No llegó ${nombre("kof")}`);
    expect(texto).not.toContain(nombre("bonos"));
  });

  it("sabe qué tengo pendiente", async () => {
    const ahora = Date.parse("2026-12-15T18:00:00Z");
    const alta = (texto: string, fecha: string | null, hecho: string | null = null) =>
      env.DB.prepare("INSERT INTO pendientes (texto, fecha_limite, origen, creado, hecho) VALUES (?, ?, 'mano', ?, ?)").bind(texto, fecha, hace(1), hecho).run();
    await alta("Mandar la lista de precios a la oficina", "2026-12-16");
    await alta("Comprar tóner", null);
    await alta("Ya lo hice", null, hace(0));
    const ctx = await armarContexto(E, ahora);
    const bloque = ctx.texto.slice(ctx.texto.indexOf("PENDIENTES:"));
    expect(ctx.texto.indexOf("PENDIENTES:")).toBeGreaterThan(ctx.texto.indexOf("AGENDA:"));
    expect(bloque).toContain("[PENDIENTES] Mandar la lista de precios a la oficina (para el 2026-12-16)");
    expect(bloque).toContain("[PENDIENTES] Comprar tóner (sin fecha)");
    expect(ctx.texto).not.toContain("Ya lo hice");
    expect(ctx.fuentes.PENDIENTES).toEqual({ titulo: "Pendientes", ruta: "#/pendientes" });
  });

  it("los correos que piden algo, de D1 y sin llamar a Gmail", async () => {
    const ahora = Date.now();
    const pide = (mensaje: string, hilo: string, de: string, quePide: string | null, dias: number) =>
      env.DB.prepare(
        `INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, pide, que_pide, aviso)
         VALUES (?1, ?2, ?3, 'x@ejemplo.com', 'Asunto ' || ?1, ?4, 0, 'Pide algo', 1, ?5, 0)`,
      ).bind(mensaje, hilo, de, new Date(ahora - dias * 86_400_000).toISOString(), quePide).run();
    await pide("g1", "h-g1", "Distribuidor Norte", "Te pide el inventario", 1);
    await pide("g2", "h-g2", "Oficina", null, 2); // sin que_pide: sale el asunto
    await pide("g3v", "h-g3", "Proveedor", "Te pidió una cotización", 3); // la misma conversación: sale solo la más nueva
    await pide("g3", "h-g3", "Proveedor", "Te pide confirmar la cotización", 2);
    await pide("g4", "h-g4", "Banco Ejemplo", "Te pide firmar", 1); // descartado con "Ya no"
    await pide("g5v", "h-g5", "Contador", "Te pidió facturas", 20); // fuera de los 14 días
    await pide(`ic-1-9`, `ic-1-9`, "Agencia", "Te pide la fecha del evento", 1);
    await pide("g6", "h-g6", "Cliente *Uno*", "Te pide _la_ garantía", 1); // marcas de formato: se limpian
    await pide("g7", "h-g7", "Proveedor Sur", "Te pide el pedido de enero", 1); // ya contestado (resuelto): no sale
    await env.DB.prepare("UPDATE correo_importancia SET resuelto = ?1 WHERE mensaje = 'g7'").bind(new Date(ahora).toISOString()).run();
    await env.DB.prepare("INSERT INTO pendientes (texto, origen, creado) VALUES ('Pagar *la* luz', 'mano', ?1)").bind(new Date(ahora).toISOString()).run();
    await env.DB.prepare("INSERT INTO pendientes (texto, origen, origen_id, cuenta, creado, descartado) VALUES ('Ya no', 'correo', 'g4', 'gmail', ?1, ?1)")
      .bind(new Date(ahora).toISOString()).run();
    await conectar();
    const antes = llamadasGmailSimuladas();
    const ctx = await armarContexto(E, ahora);
    expect(llamadasGmailSimuladas()).toBe(antes);
    // PENDIENTES es lo último del contexto (el índice ya no va aquí: va en el system).
    const bloque = ctx.texto.slice(ctx.texto.indexOf("PENDIENTES:"));
    expect(bloque).toContain("[PENDIENTES] - Te pide el inventario · correo de Distribuidor Norte");
    expect(bloque).toContain("[PENDIENTES] - Asunto g2 · correo de Oficina");
    expect(bloque).toContain("[PENDIENTES] - Te pide confirmar la cotización · correo de Proveedor");
    expect(bloque).toContain("[PENDIENTES] - Te pide la fecha del evento · correo de Agencia");
    expect(bloque).not.toContain("Te pidió una cotización");
    expect(bloque).not.toContain("Te pide firmar");
    expect(bloque).not.toContain("Te pidió facturas");
    expect(bloque).not.toContain("Te pide el pedido de enero");
    expect(bloque).toContain("[PENDIENTES] - Te pide la garantía · correo de Cliente Uno");
    expect(bloque).toContain("[PENDIENTES] Pagar la luz (sin fecha)");
    // Honesto: la marca de contestado es tan fresca como la última vez que se abrió Pendientes.
    expect(bloque).toContain("pidieron algo");
    expect(bloque).not.toContain("sin respuesta");
    expect(bloque).not.toContain("No hay pendientes abiertos");
  });

  it("sin Google conectado lo dice en vez de tronar", async () => {
    const ctx = await armarContexto(E, Date.now());
    expect(ctx.texto).toContain("Google no está conectado");
    expect(ctx.texto).toContain("(no hay reportes recientes)");
  });
});

describe("POST /pregunta", () => {
  it("exige sesión y una pregunta de 3 a 300 caracteres", async () => {
    auth = {};
    expect((await preguntar("¿Cómo va el budget?")).status).toBe(401);
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    expect((await preguntar("")).status).toBe(400);
    expect((await preguntar("ok")).status).toBe(400);
    expect((await preguntar("x".repeat(301))).status).toBe(400);
    expect((await preguntar(42)).status).toBe(400);
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("sin llave de Anthropic: 503 y no llama a nadie", async () => {
    const r = await preguntar("¿Cómo va el budget?", { ...E, CLAUDE_SIMULADO: "0", ANTHROPIC_API_KEY: "" } as Cloudflare.Env);
    expect(r.status).toBe(503);
  });

  it("contesta con el reporte y su link", async () => {
    await reporte("budget-D-nueva", "budget", hace(1), "Budget X: 92% · +4 pts vs D");
    const r = await preguntar("  ¿Cómo va   el budget? ");
    expect(r.status).toBe(200);
    const d = await r.json<{ respuesta: string; fuentes: { titulo: string; ruta: string | null }[]; sin_datos: boolean }>();
    expect(d.respuesta).toContain("92%");
    expect(d.sin_datos).toBe(false);
    expect(d.fuentes).toEqual([{ titulo: expect.any(String), ruta: "#/tarjeta/budget-D-nueva" }]);
    const p = peticionesClaude()[0] as { model: string; messages: { content: string }[] };
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.messages[0].content).toContain("<pregunta>\n¿Cómo va el budget?\n</pregunta>");
  });

  it("la agenda de hoy, con la fuente Agenda sin link", async () => {
    await conectar();
    const d = await (await preguntar("¿Qué tengo hoy?")).json<{ respuesta: string; fuentes: { titulo: string; ruta: string | null }[] }>();
    expect(d.respuesta).toContain("Junta de líderes");
    expect(d.fuentes).toEqual([{ titulo: "Agenda", ruta: null }]);
  });

  it("una cifra que no está en los datos tumba la respuesta", async () => {
    await reporte("budget-D-nueva", "budget", hace(1), "Budget X: 92%");
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Vas en $999,999 de compras.", fuentes: ["R1"], entregas: [], tablas: [], sin_datos: false })));
    const r = await preguntar("¿Cómo van las compras?");
    expect(r.status).toBe(502);
    expect((await r.json<{ error: string }>()).error).toContain("datos seguros");
  });

  it("una cifra que trae la pregunta sí se puede repetir; fuentes inventadas y etiquetas se quitan", async () => {
    forzarRespuestaClaude(
      mensajeClaude(JSON.stringify({ respuesta: "No tengo el dato de los 1,500 sartenes [R1].", fuentes: ["R9", "[ESTADO]", "ESTADO"], entregas: ["A99"], tablas: [], sin_datos: true })),
    );
    const d = await (await preguntar("¿Vendimos 1,500 sartenes?")).json<{ respuesta: string; fuentes: unknown[]; sin_datos: boolean }>();
    expect(d.respuesta).toBe("No tengo el dato de los 1,500 sartenes.");
    expect(d.fuentes).toEqual([{ titulo: "Estado de los reportes", ruta: "#/estado" }]);
    expect(d.sin_datos).toBe(true);
    expect((d as unknown as { entregas: unknown[] }).entregas).toEqual([]);
  });

  it("si Claude se niega o falla: 502 con un mensaje para Alejandro", async () => {
    forzarRespuestaClaude(mensajeClaude("", "refusal"));
    expect((await preguntar("¿Cómo va el budget?")).status).toBe(502);
    forzarRespuestaClaude(new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "x" } }), { status: 400 }));
    const r = await preguntar("¿Cómo va el budget?");
    expect(r.status).toBe(502);
    expect((await r.json<{ error: string }>()).error).toContain("Claude no contestó");
  });
});

describe("organigrama y entregas", () => {
  const ponerOrganigrama = (texto: unknown) =>
    pedir("/organigrama", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto }) });

  it("guarda y lee el organigrama (texto libre, hasta 4000 caracteres), con sesión", async () => {
    expect(await (await pedir("/organigrama")).json()).toEqual({ texto: "", drive: null });
    expect((await ponerOrganigrama("  Red Uno: ALFA (líder Ana) y BETA (líder Beto).\r\n ")).status).toBe(200);
    expect(await (await pedir("/organigrama")).json()).toEqual({ texto: "Red Uno: ALFA (líder Ana) y BETA (líder Beto).", drive: null });
    expect((await ponerOrganigrama("x".repeat(4001))).status).toBe(400);
    expect((await ponerOrganigrama(5)).status).toBe(400);
    auth = {};
    expect((await pedir("/organigrama")).status).toBe(401);
  });

  it("el contexto trae el organigrama y los archivos de cada reporte", async () => {
    await ponerOrganigrama("Red Uno: ALFA (líder Ana).");
    await corteBudget("budget-D-13", hace(1));
    const ctx = await armarContexto(E, Date.now());
    expect(ctx.texto).toContain("ORGANIGRAMA (lo escribió Alejandro):\nRed Uno: ALFA (líder Ana).");
    expect(ctx.texto).toContain("[A2] Archivo: 02 ALFA D13.png (imagen)");
    expect(ctx.texto).toContain("(PDF)");
    expect(ctx.archivos.A2).toMatchObject({ nombre: "02 ALFA D13.png", mime: "image/png", ruta: "#/tarjeta/budget-D-13" });
    expect(ctx.archivos.A2.archivo).toMatch(/^\/f\/.+/);
  });

  it("'dame el reporte de Alfa' entrega su imagen, con un link que abre sin sesión", async () => {
    await corteBudget("budget-D-13", hace(1));
    const r = await preguntar("Dame el reporte de Alfa");
    expect(r.status).toBe(200);
    const d = await r.json<{ respuesta: string; entregas: { nombre: string; archivo: string; reporte: string }[] }>();
    expect(d.entregas.map((e) => e.nombre)).toEqual(["02 ALFA D13.png"]);
    auth = {};
    const f = await pedir(d.entregas[0].archivo);
    expect(f.status).toBe(200);
    expect(f.headers.get("Content-Type")).toContain("image/png");
  });

  it("entregas inventadas o repetidas se quitan, y nunca más de 4", async () => {
    await corteBudget("budget-D-13", hace(1));
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Te entrego el corte.", fuentes: [], entregas: ["A9", "A1", "[A1]", "A2", "A3", "A4", "A5"], tablas: [], sin_datos: false })));
    const d = await (await preguntar("Dame todo el corte")).json<{ entregas: { nombre: string }[] }>();
    expect(d.entregas.map((e) => e.nombre)).toEqual(["01 Global por subterritorio D13.png", "02 ALFA D13.png", "03 BETA D13.png", "Corte Budget D13 (PDF completo).pdf"]);
  });
});

describe("Mis avisos desde Pregúntale (15-dic-2026)", () => {
  const AVISO = { pedido: true, clase: "regla", concepto: "budget", por: "subterritorio", equipo: "alfa", condicion: "abajo", cifra: 70, texto: "", entendido: "", razon: "" };
  const LIBRE = { ...AVISO, clase: "libre", equipo: "", cifra: 0, texto: "", entendido: "Te aviso cuando ALFA baje de lugar." };
  const contestar = (aviso: unknown) =>
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Te armé el aviso.", fuentes: [], entregas: [], tablas: [], aviso, sin_datos: false })));
  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare("DELETE FROM hist_budget"), env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta) VALUES ('X', '2026-12-10', 'ALFA', 64, 100)")]);
  });

  it("arma el aviso con el nombre canónico, sin crearlo", async () => {
    contestar(AVISO);
    const d = await (await preguntar("avísame si alfa va abajo de 70% del budget")).json<{ aviso: unknown }>();
    expect(d.aviso).toEqual({ clase: "regla", concepto: "budget", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 70 });
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM mis_avisos").first<{ n: number }>())!.n).toBe(0);
  });
  it("equipo que no existe: sin aviso y lo dice", async () => {
    contestar({ ...AVISO, equipo: "ZETA" });
    const d = await (await preguntar("avísame si zeta baja de 70")).json<{ aviso: unknown; respuesta: string }>();
    expect(d.aviso).toBeNull();
    expect(d.respuesta.endsWith("No encontré a ZETA.")).toBe(true);
  });
  it("aviso libre: propone texto y entendido; sin texto propio, la pregunta", async () => {
    contestar(LIBRE);
    const d = await (await preguntar("avísame si ALFA baja de lugar")).json<{ aviso: unknown }>();
    expect(d.aviso).toEqual({ clase: "libre", texto: "avísame si ALFA baja de lugar", entendido: "Te aviso cuando ALFA baje de lugar." });
    contestar({ ...LIBRE, texto: "ALFA baja de lugar" });
    expect((await (await preguntar("avísame si ALFA baja de lugar")).json<{ aviso: { texto: string } }>()).aviso.texto).toBe("ALFA baja de lugar");
  });
  it("clase no: aviso null y su razón al final de la respuesta", async () => {
    contestar({ ...AVISO, clase: "no", razon: "Mis bonos no se puede vigilar." });
    const d = await (await preguntar("avísame de mis bonos")).json<{ aviso: unknown; respuesta: string }>();
    expect(d.aviso).toBeNull();
    expect(d.respuesta.endsWith("Mis bonos no se puede vigilar.")).toBe(true);
  });
  it("el sistema explica las dos clases y que Mis bonos no se vigila", async () => {
    contestar({ ...AVISO, pedido: false });
    await preguntar("hola");
    const sistema = ((peticionesClaude().at(-1) as any).system as { text: string }[]).map((b) => b.text).join("\n");
    expect(sistema).toContain('clase: "libre"');
    expect(sistema).toMatch(/Mis bonos[^.]*"no"/);
  });
  it("sin pedido (o sin el campo), aviso null", async () => {
    contestar({ ...AVISO, pedido: false });
    expect((await (await preguntar("hola")).json<{ aviso: unknown }>()).aviso).toBeNull();
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Hola.", fuentes: [], entregas: [], tablas: [], sin_datos: false })));
    expect((await (await preguntar("hola")).json<{ aviso: unknown }>()).aviso).toBeNull();
  });
});

it("Mis avisos: equipo vacío no deja «No encontré a .»", async () => {
  await env.DB.prepare("INSERT OR IGNORE INTO hist_budget (corte, fecha, sub, compras, meta) VALUES ('X', '2026-12-10', 'ALFA', 64, 100)").run();
  forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Te armé el aviso.", fuentes: [], entregas: [], tablas: [], aviso: { pedido: true, clase: "regla", concepto: "budget", por: "subterritorio", equipo: " ", condicion: "abajo", cifra: 70, texto: "", entendido: "", razon: "" }, sin_datos: false })));
  const d = await (await preguntar("avísame si baja de 70")).json<{ aviso: unknown; respuesta: string }>();
  expect(d.aviso).toBeNull();
  expect(d.respuesta).not.toContain("No encontré");
});

// ---------- La plática con Opus 5.5 y sus herramientas (19-dic-2026) ----------

describe("la plática con Opus 5.5", () => {
  const CV = { fuente: "compras", por: "subterritorio", grupos: ["ALFA"], periodos: ["202611"], vista: "total", orden: "ninguno", limite: 0 };
  const usar = (id: string, name = "compras_ventas", input: unknown = CV) => ({ type: "tool_use" as const, id, name, input });
  const final = (o: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    content: [{ type: "text" as const, text: JSON.stringify({ respuesta: "Listo.", tablas: [], fuentes: [], entregas: [], sin_datos: false, ...o }) }],
    stop_reason: "end_turn",
    ...extra,
  });
  const usarSolo = (id: string, name = "compras_ventas", input: unknown = CV) => ({ content: [usar(id, name, input)] });
  const conAntes = (texto: string, antes: unknown, entorno = E) =>
    pedir("/pregunta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texto, antes }) }, entorno);
  const hoyCdmx = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const t = ["hist_hycite", "hist_mes", "hist_sub", "hist_compania", "hist_dist", "hist_budget", "pregunta_uso"];
    await env.DB.batch(t.map((x) => env.DB.prepare(`DELETE FROM ${x}`)));
    await env.DB.batch([
      env.DB.prepare("INSERT INTO hist_sub (sub, red) VALUES ('ALFA','CHASEP'),('BETA','CHASEP')"),
      env.DB.prepare("INSERT INTO hist_dist (dist, nombre, sub, compania) VALUES ('100','Ana Uno','ALFA',NULL),('200','Beto Dos','BETA',NULL)"),
      env.DB.prepare("INSERT INTO hist_mes (mes, al, parcial) VALUES ('202611','2026-11-28',0)"),
      env.DB.prepare("INSERT INTO hist_hycite (mes, dist, m, p, pm, pp, v, pv) VALUES ('202611','100',1100,100,1000,0,0,0),('202611','200',450,0,500,0,0,0)"),
    ]);
  });

  it("una consulta y la respuesta final: tabla T1, cifra de la tabla y su fuente", async () => {
    encolarClaude(
      { content: [{ type: "thinking", thinking: "Busco compras de ALFA.", signature: "firma-1" }, usar("toolu_1")], usage: { input_tokens: 1000, output_tokens: 50 } },
      final({ respuesta: "ALFA compró $1,200 en noviembre, contra $1,000 del año anterior.", tablas: ["T1"] }),
    );
    const r = await preguntar("¿Cuánto compró ALFA en noviembre?");
    expect(r.status).toBe(200);
    const d = await r.json<{ respuesta: string; tablas: { id: string; filas: { grupo: string; celdas: string[] }[] }[]; fuentes: { titulo: string; ruta: string | null }[]; sin_datos: boolean }>();
    expect(d.tablas.map((t) => t.id)).toEqual(["T1"]);
    expect(d.tablas[0].filas[0].grupo).toBe("ALFA");
    expect(d.tablas[0].filas[0].celdas[0]).toBe("$1,200");
    expect(d.respuesta).toContain("$1,200");
    expect(d.fuentes).toEqual([{ titulo: "Portal Hycite · compras · corte 2026-11-28", ruta: "#/reporte/chasep_interno" }]);
    expect(d).not.toHaveProperty("comparativo");
  });

  it("si Claude no dice la fecha del corte, la respuesta la agrega; si la dice, no se repite", async () => {
    encolarClaude(usarSolo("toolu_1"), final({ respuesta: "ALFA compró $1,200.", tablas: ["T1"] }));
    const sin = await (await preguntar("¿Cuánto compró ALFA?")).json<{ respuesta: string }>();
    expect(sin.respuesta).toBe("ALFA compró $1,200. Datos: Portal Hycite · compras al 28-nov-2026.");
    encolarClaude(usarSolo("toolu_1"), final({ respuesta: "ALFA compró $1,200 al 28 de noviembre.", tablas: ["T1"] }));
    const con = await (await preguntar("¿Cuánto compró ALFA?")).json<{ respuesta: string }>();
    expect(con.respuesta).toBe("ALFA compró $1,200 al 28 de noviembre.");
  });

  it("un grupo de subterritorios trae su renglón Total en la tabla", async () => {
    encolarClaude(usarSolo("toolu_1", "compras_ventas", { ...CV, grupos: ["ALFA", "BETA"] }), final({ respuesta: "Juntos van en $1,650 al 28-nov-2026.", tablas: ["T1"] }));
    const r = await preguntar("¿Cómo van ALFA y BETA juntos?");
    expect(r.status).toBe(200);
    const d = await r.json<{ tablas: { filas: { grupo: string; celdas: string[] }[] }[] }>();
    expect(d.tablas[0].filas.map((f) => [f.grupo, f.celdas[0]])).toEqual([["ALFA", "$1,200"], ["BETA", "$450"], ["Total (2 subterritorios)", "$1,650"]]);
  });

  it("la segunda vuelta trae la respuesta de Claude tal cual (con su pensamiento) y el tool_result con la tabla", async () => {
    const primera = [
      { type: "thinking" as const, thinking: "Busco compras de ALFA.", signature: "firma-1" },
      { type: "text" as const, text: "Consulto." },
      usar("toolu_1"),
    ];
    encolarClaude({ content: primera }, final({ respuesta: "ALFA compró $1,200.", tablas: ["T1"] }));
    expect((await preguntar("¿Cuánto compró ALFA?")).status).toBe(200);
    const [p1, p2] = peticionesClaude() as { messages: { role: string; content: any }[] }[];
    expect(p1.messages).toHaveLength(1);
    expect(p2.messages).toHaveLength(3);
    expect(p2.messages[0]).toEqual(p1.messages[0]);
    expect(p2.messages[1]).toEqual({ role: "assistant", content: primera });
    expect(p2.messages[2].role).toBe("user");
    expect(p2.messages[2].content).toEqual([expect.objectContaining({ type: "tool_result", tool_use_id: "toolu_1" })]);
    expect(p2.messages[2].content[0].content).toContain("T1 · Compras Hycite por subterritorio");
    expect(p2.messages[2].content[0].content).toContain("$1,200");
  });

  it("pide Opus 5.5 con effort medium, fallbacks, herramientas estrictas, sin tool_choice ni thinking, y caché en el system", async () => {
    encolarClaude(final({ respuesta: "Hola." }));
    expect((await preguntar("Hola, ¿qué puedes hacer?")).status).toBe(200);
    const p = peticionesClaude()[0] as any;
    expect(p.model).toBe("claude-opus-5-5");
    expect(p.stream).toBe(true);
    expect(p.output_config.effort).toBe("medium");
    expect(p.output_config.format.type).toBe("json_schema");
    expect(p.fallbacks).toBe("default");
    expect(p.tools.map((t: { name: string }) => t.name)).toEqual(["compras_ventas", "budget", "hycite_mexico", "icebreakers", "radiografia", "financiamiento", "oficina"]);
    expect(p.tools.every((t: { strict: boolean }) => t.strict === true)).toBe(true);
    expect(p).not.toHaveProperty("tool_choice");
    expect(p).not.toHaveProperty("thinking");
    expect(Array.isArray(p.system)).toBe(true);
    expect(p.system.at(-1).cache_control).toEqual({ type: "ephemeral" });
    expect(p.system.slice(0, -1).some((b: any) => b.cache_control)).toBe(false);
    expect(p.system.at(-1).text).toContain("HISTÓRICO");
    // Caché automática para el contexto y los tool_results de las vueltas 2 a 6 (además del punto del system): 2 de 4.
    expect(p.cache_control).toEqual({ type: "ephemeral" });
    expect(JSON.stringify(p).match(/"cache_control"/g)).toHaveLength(2);
    expect(p.max_tokens).toBe(16000);
    expect(p.messages[0].content).not.toContain("HISTÓRICO");
    expect(p.messages[0].content).toContain("<datos>");
    expect(cabecerasClaude()[0].get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
  });

  it("una cifra que solo está en el índice (el que va en el system) sí tiene respaldo", async () => {
    // Los datos de prueba no pasan por hist_carga: se borra el índice guardado para que se rehaga con ellos.
    await env.DB.prepare("DELETE FROM config WHERE clave = 'pregunta_indice'").run();
    encolarClaude(final({ respuesta: "Hay compras cargadas hasta el mes 202611." }));
    const r = await preguntar("¿Hasta qué mes hay compras?");
    expect(r.status).toBe(200);
    const p = peticionesClaude()[0] as any;
    expect(p.system.at(-1).text).toContain("202611");
    expect(p.messages[0].content).not.toContain("202611");
  });

  it("una cifra que no está en ninguna tabla: 502", async () => {
    encolarClaude({ content: [usar("toolu_1")] }, final({ respuesta: "ALFA compró $7,777 en noviembre.", tablas: ["T1"] }));
    const r = await preguntar("¿Cuánto compró ALFA?");
    expect(r.status).toBe(502);
    expect((await r.json<{ error: string }>()).error).toBe("No pude contestar con datos seguros. Prueba preguntarlo de otra forma.");
  });

  it("cifras chicas con decimales o con %, $, M, millones o pts también necesitan respaldo", async () => {
    // Sin respaldo: 502 aunque sean menores de 10.
    for (const respuesta of ["ALFA va en $1.2M este año.", "ALFA creció 7.3 % en noviembre.", "ALFA subió +4.1 pts.", "ALFA lleva 1.2 millones."]) {
      reiniciarClaudeSimulado();
      encolarClaude({ content: [usar("toolu_1")] }, final({ respuesta, tablas: ["T1"] }));
      const r = await preguntar("¿Cómo va ALFA?");
      expect(r.status, respuesta).toBe(502);
      expect((await r.json<{ error: string }>()).error).toContain("datos seguros");
    }
    // Con la cifra en la tabla (BETA: $1,073 contra $1,000 = +7.3%): 200.
    await env.DB.prepare("UPDATE hist_hycite SET m = 1073, pm = 1000 WHERE dist = '200'").run();
    reiniciarClaudeSimulado();
    encolarClaude({ content: [usar("toolu_1", "compras_ventas", { ...CV, grupos: ["BETA"] })] }, final({ respuesta: "BETA creció 7.3 % en noviembre: 3 subterritorios lo vieron en 2026.", tablas: ["T1"] }));
    expect((await preguntar("¿Cómo va BETA?")).status).toBe(200);
  });

  it("sinRespaldoPregunta: compara por valor y deja pasar enteros sueltos chicos y años", () => {
    expect(sinRespaldoPregunta("Va en $1.2M y 7.3 %.", ["T1 · Compras | $1,200,000 | +7.4%"])).toEqual(["$1.2M", "7.3 %"]);
    expect(sinRespaldoPregunta("Va en $1.2M y 7.3 %.", ["T1 · Ventas | $1.2M | +7.3%"])).toEqual([]);
    expect(sinRespaldoPregunta("Subió +4.1 pts; 1.2 millones; 5 mil; $5.", ["nada"])).toEqual(["4.1 pts", "1.2 millones", "5 mil", "$5"]);
    expect(sinRespaldoPregunta("Bajó 1.2 pts.", ["Dif. vs anterior | -1.20 pts"])).toEqual([]);
    expect(sinRespaldoPregunta("3 subterritorios en 2026, 2 de ellos arriba.", [])).toEqual([]);
    expect(sinRespaldoPregunta("Compró $1,234 (12 %).", ["$1,234 | 12.0%"])).toEqual([]);
    expect(sinRespaldoPregunta("Compró 15 piezas.", ["14"])).toEqual(["15"]);
  });

  it("una cifra de 'antes' sí se puede repetir", async () => {
    encolarClaude(final({ respuesta: "Como te dije, ALFA iba en $4,321." }));
    const r = await conAntes("¿Y ALFA?", [{ pregunta: "¿Cómo va ALFA?", respuesta: "ALFA va en $4,321." }]);
    expect(r.status).toBe(200);
    const m = (peticionesClaude()[0] as any).messages[0].content as string;
    expect(m).toContain("<antes>");
    expect(m.indexOf("<antes>")).toBeLessThan(m.indexOf("<datos>"));
    expect(m.indexOf("<datos>")).toBeLessThan(m.indexOf("<pregunta>"));
  });

  it("'antes' enorme o mal formado se recorta a 3 vueltas y a los largos máximos, sin tronar", async () => {
    const largas = Array.from({ length: 10 }, (_, i) => ({ pregunta: `P${i} ${"p".repeat(5000)}`, respuesta: `R${i} ${"r".repeat(5000)}` }));
    const raras = [null, 5, "hola", { pregunta: 3, respuesta: "x" }, { pregunta: "sin respuesta" }, ...largas];
    encolarClaude(final({ respuesta: "Listo." }));
    expect((await conAntes("¿Y en octubre?", raras)).status).toBe(200);
    const m = (peticionesClaude()[0] as any).messages[0].content as string;
    const antes = m.slice(m.indexOf("<antes>"), m.indexOf("</antes>"));
    expect(antes).not.toContain("P6 ");
    expect(antes).toContain("P7 ");
    expect(antes).toContain("P9 ");
    expect(antes).not.toContain("p".repeat(300));
    expect(antes).not.toContain("r".repeat(900));
    expect(antes.length).toBeLessThan(3 * (300 + 900 + 40) + 20);
    for (const malo of [{ x: 1 }, "texto", 42, null]) {
      encolarClaude(final({ respuesta: "Listo." }));
      expect((await conAntes("¿Y en octubre?", malo)).status).toBe(200);
    }
  });

  it("13 consultas en una vuelta: corren 12 y la 13.ª contesta que ya no hay más", async () => {
    const pedidos = Array.from({ length: 13 }, (_, i) => usar(`toolu_${i + 1}`, "radiografia", {}));
    encolarClaude({ content: pedidos }, final({ respuesta: "Con lo que hay." }));
    expect((await preguntar("Dame todo")).status).toBe(200);
    const resultados = (peticionesClaude()[1] as any).messages[2].content as { tool_use_id: string; content: string }[];
    expect(resultados).toHaveLength(13);
    expect(resultados.map((r) => r.tool_use_id)).toEqual(pedidos.map((p) => p.id));
    for (const r of resultados.slice(0, 12)) expect(r.content).not.toContain("Ya no hay más consultas");
    expect(resultados[12].content).toContain("Ya no hay más consultas: contesta con lo que tienes.");
  });

  it("la vuelta 6 va con tool_choice none y contesta con las tablas que tiene", async () => {
    encolarClaude(
      ...Array.from({ length: 5 }, (_, i) => ({ content: [usar(`toolu_${i + 1}`)] })),
      final({ respuesta: "ALFA compró $1,200.", tablas: ["T1"] }),
    );
    const r = await preguntar("Dame todo");
    expect(r.status).toBe(200);
    expect((await r.json<{ tablas: { id: string }[] }>()).tablas.map((t) => t.id)).toEqual(["T1"]);
    const ps = peticionesClaude() as any[];
    expect(ps).toHaveLength(6);
    expect(ps[5].tool_choice).toEqual({ type: "none" });
    for (const x of ps.slice(0, 5)) expect(x).not.toHaveProperty("tool_choice");
    expect(ps[5].tools).toHaveLength(7);
  });

  it("la vuelta 6 pide otra consulta de todos modos: 502; la anterior le avisó que era la última", async () => {
    encolarClaude(...Array.from({ length: 6 }, (_, i) => ({ content: [usar(`toolu_${i + 1}`, "radiografia", {})] })));
    const r = await preguntar("Dame todo");
    expect(r.status).toBe(502);
    expect(peticionesClaude()).toHaveLength(6);
    const ultimo = (peticionesClaude()[5] as any).messages.at(-1).content[0].content as string;
    expect(ultimo).toContain("última vuelta");
    const penultimo = (peticionesClaude()[4] as any).messages.at(-1).content[0].content as string;
    expect(penultimo).not.toContain("última vuelta");
  });

  it("tiempo: con menos de 5 s avisa que es la última vuelta; sin tiempo no llama a Claude", async () => {
    const ctx = await armarContexto(E, Date.now());
    encolarClaude({ content: [usar("toolu_1", "radiografia", {})] }, final({ respuesta: "Listo." }));
    const casi = nuevaPlatica(E, Date.now() - (LIMITE_MS - 4000));
    expect((await responder(E, "¿Qué hay?", [], ctx, casi)).respuesta).toBe("Listo.");
    expect((peticionesClaude()[1] as any).messages.at(-1).content[0].content).toContain("última vuelta");
    expect((peticionesClaude()[1] as any).tool_choice).toEqual({ type: "none" });
    reiniciarClaudeSimulado();
    await expect(responder(E, "¿Qué hay?", [], ctx, nuevaPlatica(E, Date.now() - LIMITE_MS))).rejects.toThrow(/tiempo/);
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("se acaban los tokens de salida (max_tokens): 502 'Claude no contestó', no el de datos seguros", async () => {
    encolarClaude({ content: [{ type: "text", text: '{"respuesta": "ALFA comp' }], stop_reason: "max_tokens" });
    const r = await preguntar("¿Cómo va ALFA?");
    expect(r.status).toBe(502);
    expect(await r.json()).toEqual({ error: "Claude no contestó. Intenta en un momento." });
  });

  it("si el contexto falla, la pregunta no cuenta ni llama a Claude", async () => {
    const real = env.DB;
    const rota = new Proxy(real, {
      get(t, k) {
        if (k === "prepare") return (sql: string) => {
          if (sql.includes("card_explicacion")) throw new Error("D1 caído");
          return t.prepare(sql);
        };
        const v = Reflect.get(t, k);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const r = await preguntar("¿Cómo va ALFA?", { ...E, DB: rota } as Cloudflare.Env);
    expect(r.status).toBe(502);
    expect(peticionesClaude()).toHaveLength(0);
    const uso = await env.DB.prepare("SELECT preguntas FROM pregunta_uso WHERE dia = ?").bind(hoyCdmx()).first<{ preguntas: number }>();
    expect(uso?.preguntas ?? 0).toBe(0);
  });

  it("si Claude se niega: 502", async () => {
    encolarClaude({ content: [], stop_reason: "refusal" });
    const r = await preguntar("¿Cómo va ALFA?");
    expect(r.status).toBe(502);
    expect((await r.json<{ error: string }>()).error).toContain("datos seguros");
  });

  it("Anthropic se cae en la vuelta 2: 502 sin respuesta a medias; la pregunta y los tokens de la vuelta 1 cuentan", async () => {
    encolarClaude(
      { content: [usar("toolu_1")], usage: { input_tokens: 1000, output_tokens: 50, cache_read_input_tokens: 200, cache_creation_input_tokens: 300 } },
      { error: 500 },
      { error: 500 },
    );
    const r = await preguntar("¿Cuánto compró ALFA?");
    expect(r.status).toBe(502);
    const d = await r.json<Record<string, unknown>>();
    expect(d).toEqual({ error: "Claude no contestó. Intenta en un momento." });
    const uso = await env.DB.prepare("SELECT * FROM pregunta_uso WHERE dia = ?").bind(hoyCdmx()).first<Record<string, number>>();
    expect(uso).toMatchObject({ preguntas: 1, entrada: 1000, salida: 50, cache_lectura: 200, cache_escritura: 300 });
    expect(uso!.costo).toBeCloseTo((1000 * 4 + 50 * 20 + 200 * 0.2 + 300 * 5) / 1_000_000, 10);
  });

  it("tope del día: con 60 preguntas hoy, la siguiente da 429 y no llama a Claude", async () => {
    await env.DB.prepare("INSERT INTO pregunta_uso (dia, preguntas) VALUES (?, 60)").bind(hoyCdmx()).run();
    const r = await preguntar("¿Cómo va ALFA?");
    expect(r.status).toBe(429);
    expect(await r.json()).toEqual({ error: "Llegaste al tope de 60 preguntas de hoy. Mañana se reinicia." });
    expect(peticionesClaude()).toHaveLength(0);
  });

  it("una pregunta que sale bien suma 1 y sus tokens de todas las vueltas", async () => {
    encolarClaude({ content: [usar("toolu_1")], usage: { input_tokens: 1000, output_tokens: 50 } }, final({ respuesta: "ALFA compró $1,200.", tablas: ["T1"] }, { usage: { input_tokens: 1500, output_tokens: 70 } }));
    expect((await preguntar("¿Cuánto compró ALFA?")).status).toBe(200);
    const uso = await env.DB.prepare("SELECT * FROM pregunta_uso WHERE dia = ?").bind(hoyCdmx()).first<Record<string, number>>();
    expect(uso).toMatchObject({ preguntas: 1, entrada: 2500, salida: 120 });
  });

  it("el log dice cómo terminó y qué consultas pidió, sin la pregunta, nombres ni cifras", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const H = { anio: 2026, mes: 0, vista: "ranking", limite: 0, directores: ["Ana Uno", "Beto Dos"] };
    encolarClaude(
      { content: [usar("toolu_1"), usar("toolu_2", "hycite_mexico", H)], usage: { input_tokens: 1000, output_tokens: 50 } },
      final({ respuesta: "ALFA compró $1,200.", tablas: ["T1"] }),
    );
    expect((await preguntar("¿Cómo van Ana Uno y Beto Dos?")).status).toBe(200);
    const linea = log.mock.calls.find((c) => c[0] === "pregunta")?.[1] as string;
    log.mockRestore();
    const d = JSON.parse(linea);
    expect(d.final).toBe("ok");
    expect(d.registro).toEqual([
      { h: "compras_ventas", e: { fuente: "compras", por: "subterritorio", grupos: "1 textos", periodos: "1 textos", vista: "total", orden: "ninguno", limite: 0 }, filas: 1, faltan: 0, error: false },
      { h: "hycite_mexico", e: { anio: 2026, mes: 0, vista: "ranking", limite: 0, directores: "2 textos" }, filas: 0, faltan: 1, error: false },
    ]);
    expect(linea).not.toMatch(/Ana|Beto|ALFA|1,200|Cómo/);
  });

  it("resumenConsulta: textos libres y listas solo como cuántos; nombres de herramienta raros como ?", () => {
    expect(resumenConsulta("oficina", { sucursal: "Sucursal ALFA", quincenas: 2, detalle: "totales" }, null, false)).toEqual({ h: "oficina", e: { sucursal: "1 texto", quincenas: 2, detalle: "totales" }, filas: 0, faltan: 0, error: false });
    expect(resumenConsulta("borrar todo", "x", null, true)).toEqual({ h: "?", e: {}, filas: 0, faltan: 0, error: true });
    expect(resumenConsulta("budget", { grupos: [], cortes: [], desde: "", hasta: "2026-12-13" }, null, false).e).toEqual({ grupos: "0 textos", cortes: "0 textos", desde: "0 texto", hasta: "1 texto" });
  });

  it("el log del tope del día dice 'tope'", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await env.DB.prepare("INSERT INTO pregunta_uso (dia, preguntas) VALUES (?, 60)").bind(hoyCdmx()).run();
    expect((await preguntar("¿Cómo va ALFA?")).status).toBe(429);
    const linea = log.mock.calls.find((c) => c[0] === "pregunta")?.[1] as string;
    log.mockRestore();
    expect(JSON.parse(linea).final).toBe("tope");
  });

  it("'tablas' con ids inventados o repetidos se ignoran, y nunca más de 3", async () => {
    const otra = { ...CV, grupos: ["BETA"] };
    encolarClaude(
      { content: [usar("toolu_1"), usar("toolu_2", "compras_ventas", otra), usar("toolu_3", "compras_ventas", { ...CV, grupos: [] }), usar("toolu_4")] },
      final({ respuesta: "Listo.", tablas: ["T9", "T2", "t2", "T2", "T1", "T4", "T3"] }),
    );
    const d = await (await preguntar("Compara todo")).json<{ tablas: { id: string }[]; fuentes: { titulo: string }[] }>();
    expect(d.tablas.map((t) => t.id)).toEqual(["T2", "T1", "T4"]);
    expect(d.fuentes.map((f) => f.titulo)).toEqual(["Portal Hycite · compras · corte 2026-11-28"]);
  });

  it("peor caso de D1: contexto + 12 consultas pesadas + aviso no pasan de 50; las que no caben dicen 'Sin margen'", async () => {
    await conectar();
    await env.DB.prepare("DELETE FROM config WHERE clave = 'pregunta_indice'").run();
    await corteBudget("budget-D-13", hace(1));
    await env.DB.prepare("INSERT INTO hist_budget (corte, fecha, sub, compras, meta) VALUES ('D13', '2026-12-13', 'ALFA', 64, 100)").run();
    const pesada = { fuente: "compras", por: "distribuidor", grupos: [], periodos: ["2026", "202611"], vista: "mes_a_mes", orden: "mayor", limite: 0 };
    const aviso = { pedido: true, clase: "regla", concepto: "budget", por: "subterritorio", equipo: "alfa", condicion: "abajo", cifra: 70, texto: "", entendido: "", razon: "" };
    encolarClaude(
      { content: Array.from({ length: 12 }, (_, i) => usar(`toolu_${i + 1}`, "compras_ventas", pesada)) },
      final({ respuesta: "Te armé el aviso.", aviso }),
    );
    const contado = contarConsultas(env.DB);
    const r = await preguntar("Todo por distribuidor y avísame si ALFA baja de 70", { ...E, DB: contado.db } as Cloudflare.Env);
    expect(r.status).toBe(200);
    expect((await r.json<{ aviso: unknown }>()).aviso).toMatchObject({ clase: "regla", equipo: "ALFA" });
    // Medido el 19-dic-2026 con el presupuesto en 42 y el tope después del contexto: 47 (sesión 2 + contexto y consultas
    // hasta 42 + tope 1 + aviso 2 + tokens 1 = 48 como máximo; el plan gratis da 50).
    expect(contado.n()).toBeLessThanOrEqual(48);
    const resultados = (peticionesClaude()[1] as any).messages[2].content as { content: string }[];
    expect(resultados.some((x) => x.content.includes("Sin margen"))).toBe(true);
  });
});
