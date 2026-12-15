import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { forzarRespuestaClaude, mensajeClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { fijarAgendaSimulada, llamadasGmailSimuladas } from "../src/gmail-simulado";
import { app } from "../src/index";
import { armarContexto, fechaHumana, textoAgenda } from "../src/pregunta";
import { ingestar, sesionDePrueba, subirArchivo } from "./ayudas";

const SIN_COMP = { pedido: false, fuente: "compras", por: "subterritorio", grupos: [], periodos: [] };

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
    const bloque = ctx.texto.slice(ctx.texto.indexOf("PENDIENTES:"), ctx.texto.indexOf("\n\n", ctx.texto.indexOf("PENDIENTES:")));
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
    expect(p.model).toBe("claude-haiku-5-5");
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
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Vas en $999,999 de compras.", fuentes: ["R1"], entregas: [], comparativo: SIN_COMP, sin_datos: false })));
    const r = await preguntar("¿Cómo van las compras?");
    expect(r.status).toBe(502);
    expect((await r.json<{ error: string }>()).error).toContain("datos seguros");
  });

  it("una cifra que trae la pregunta sí se puede repetir; fuentes inventadas y etiquetas se quitan", async () => {
    forzarRespuestaClaude(
      mensajeClaude(JSON.stringify({ respuesta: "No tengo el dato de los 1,500 sartenes [R1].", fuentes: ["R9", "[ESTADO]", "ESTADO"], entregas: ["A99"], comparativo: SIN_COMP, sin_datos: true })),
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
    expect(await (await pedir("/organigrama")).json()).toEqual({ texto: "" });
    expect((await ponerOrganigrama("  Red Uno: ALFA (líder Ana) y BETA (líder Beto).\r\n ")).status).toBe(200);
    expect(await (await pedir("/organigrama")).json()).toEqual({ texto: "Red Uno: ALFA (líder Ana) y BETA (líder Beto)." });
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
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Te entrego el corte.", fuentes: [], entregas: ["A9", "A1", "[A1]", "A2", "A3", "A4", "A5"], comparativo: SIN_COMP, sin_datos: false })));
    const d = await (await preguntar("Dame todo el corte")).json<{ entregas: { nombre: string }[] }>();
    expect(d.entregas.map((e) => e.nombre)).toEqual(["01 Global por subterritorio D13.png", "02 ALFA D13.png", "03 BETA D13.png", "Corte Budget D13 (PDF completo).pdf"]);
  });
});

describe("Mis avisos desde Pregúntale (15-dic-2026)", () => {
  const AVISO = { pedido: true, clase: "regla", concepto: "budget", por: "subterritorio", equipo: "alfa", condicion: "abajo", cifra: 70, texto: "", entendido: "", razon: "" };
  const LIBRE = { ...AVISO, clase: "libre", equipo: "", cifra: 0, texto: "", entendido: "Te aviso cuando ALFA baje de lugar." };
  const contestar = (aviso: unknown) =>
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Te armé el aviso.", fuentes: [], entregas: [], comparativo: SIN_COMP, aviso, sin_datos: false })));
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
    const sistema = (peticionesClaude().at(-1) as any).system as string;
    expect(sistema).toContain('clase: "libre"');
    expect(sistema).toMatch(/Mis bonos[^.]*"no"/);
  });
  it("sin pedido (o sin el campo), aviso null", async () => {
    contestar({ ...AVISO, pedido: false });
    expect((await (await preguntar("hola")).json<{ aviso: unknown }>()).aviso).toBeNull();
    forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Hola.", fuentes: [], entregas: [], comparativo: SIN_COMP, sin_datos: false })));
    expect((await (await preguntar("hola")).json<{ aviso: unknown }>()).aviso).toBeNull();
  });
});

it("Mis avisos: equipo vacío no deja «No encontré a .»", async () => {
  await env.DB.prepare("INSERT OR IGNORE INTO hist_budget (corte, fecha, sub, compras, meta) VALUES ('X', '2026-12-10', 'ALFA', 64, 100)").run();
  forzarRespuestaClaude(mensajeClaude(JSON.stringify({ respuesta: "Te armé el aviso.", fuentes: [], entregas: [], comparativo: SIN_COMP, aviso: { pedido: true, clase: "regla", concepto: "budget", por: "subterritorio", equipo: " ", condicion: "abajo", cifra: 70, texto: "", entendido: "", razon: "" }, sin_datos: false })));
  const d = await (await preguntar("avísame si baja de 70")).json<{ aviso: unknown; respuesta: string }>();
  expect(d.aviso).toBeNull();
  expect(d.respuesta).not.toContain("No encontré");
});
