import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { diaCdmx } from "../src/agenda";
import { app } from "../src/index";
import { agregarSimulado, ajustarSimulado, contestarSimulado, llamadasGmailSimuladas, reiniciarSimulado } from "../src/gmail-simulado";
import { VALIDEZ_SIMULADA, marcasIcloudSimuladas, reiniciarIcloudSimulado, usarTransporte } from "../src/icloud";
import { fijarEsperaCorreo, lineasDePendientes, venceDe } from "../src/pendientes";
import { conToken, ingestar, sesionDePrueba } from "./ayudas";
import { forzarRespuestaClaude, mensajeClaude } from "../src/claude-simulado";

let auth: Record<string, string>;
const json = (extra: Record<string, string> = {}) => ({ ...auth, "Content-Type": "application/json", ...extra });
const pedir = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));
const crear = (cuerpo: unknown) => pedir("/pendientes", { method: "POST", headers: json(), body: JSON.stringify(cuerpo) });
const lista = async () => (await (await pedir("/pendientes", { headers: auth })).json()) as { abiertos: any[]; hechos: any[]; correo: string };

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM pendientes").run();
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});

describe("pendientes a mano", () => {
  it("agrega, palomea y borra", async () => {
    const r = await crear({ texto: "Llamar a la oficina", fecha_limite: "2026-12-15" });
    expect(r.status).toBe(201);
    const { pendiente } = (await r.json()) as { pendiente: any };
    expect(pendiente.origen).toBe("mano");
    let l = await lista();
    expect(l.abiertos.map((p) => p.texto)).toEqual(["Llamar a la oficina"]);

    const p = await pedir(`/pendientes/${pendiente.id}`, { method: "PATCH", headers: json(), body: JSON.stringify({ hecho: true }) });
    expect(p.status).toBe(200);
    l = await lista();
    expect(l.abiertos).toHaveLength(0);
    expect(l.hechos.map((x) => x.texto)).toEqual(["Llamar a la oficina"]);
    expect(l.hechos[0].hecho).toBeTruthy();

    const d = await pedir(`/pendientes/${pendiente.id}`, { method: "DELETE", headers: auth });
    expect(d.status).toBe(204);
    l = await lista();
    expect(l.abiertos).toHaveLength(0);
    expect(l.hechos).toHaveLength(0);
  });

  it("valida", async () => {
    expect((await crear({ texto: "  " })).status).toBe(400);
    expect((await crear({ texto: "x".repeat(201) })).status).toBe(400);
    expect((await crear({ texto: "ok", fecha_limite: "15-12-2026" })).status).toBe(400);
    expect((await pedir("/pendientes")).status).toBe(401);
    const ahora = new Date().toISOString();
    await env.DB.batch(
      Array.from({ length: 300 }, (_, i) =>
        env.DB.prepare("INSERT INTO pendientes (texto, origen, creado) VALUES (?, 'mano', ?)").bind(`tarea ${i}`, ahora),
      ),
    );
    expect((await crear({ texto: "la 301" })).status).toBe(409);
  });

  it("vence hoy en CDMX aunque en UTC ya sea mañana", () => {
    expect(venceDe("2026-12-13", diaCdmx(Date.parse("2026-12-14T03:00:00Z")))).toBe("hoy");
    expect(venceDe("2026-12-12", "2026-12-13")).toBe("vencido");
    expect(venceDe("2026-12-16", "2026-12-13")).toBe("pronto");
    expect(venceDe("2026-12-20", "2026-12-13")).toBeNull();
    expect(venceDe(null, "2026-12-13")).toBeNull();
  });

  it("orden", async () => {
    // hoy en CDMX; el reloj real manda, así que las fechas salen de él
    const hoy = diaCdmx(Date.now());
    const mas = (n: number) => diaCdmx(Date.now() + n * 86_400_000);
    await crear({ texto: "sin fecha" });
    await crear({ texto: "lejano", fecha_limite: mas(10) });
    await crear({ texto: "hoy", fecha_limite: hoy });
    await crear({ texto: "vencido", fecha_limite: mas(-2) });
    await crear({ texto: "sin fecha nuevo" });
    const l = await lista();
    expect(l.abiertos.map((p) => p.texto)).toEqual(["vencido", "hoy", "lejano", "sin fecha nuevo", "sin fecha"]);
    expect(l.abiertos.map((p) => p.vence)).toEqual(["vencido", "hoy", null, null, null]);
  });
});

const META_WA = {
  id: "pendientes-2026-12-13-2130",
  tipo: "pendientes",
  titulo: "Pendientes de WhatsApp",
  fecha: "2026-12-13T21:30:00-06:00",
  archivos: [],
  pie: "- Mandar el manual al líder\n- Pagar la renta · vence 2026-12-15",
};

describe("pendientes de WhatsApp", () => {
  it("de whatsapp a la lista", async () => {
    const r = await ingestar(META_WA as any);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, pendientes: 2 });
    const l = await lista();
    expect(l.abiertos).toHaveLength(2);
    expect(l.abiertos.every((p) => p.origen === "whatsapp")).toBe(true);
    expect(l.abiertos.find((p) => p.texto === "Pagar la renta")?.fecha_limite).toBe("2026-12-15");
    const n = await env.DB.prepare("SELECT count(*) AS n FROM cards WHERE id = ?").bind(META_WA.id).first<{ n: number }>();
    expect(n!.n).toBe(0);
  });

  it("reenviar el mismo meta respeta lo hecho y lo borrado", async () => {
    await ingestar(META_WA as any);
    const [a, b] = (await lista()).abiertos;
    await pedir(`/pendientes/${a.id}`, { method: "PATCH", headers: json(), body: JSON.stringify({ hecho: true }) });
    await pedir(`/pendientes/${b.id}`, { method: "DELETE", headers: auth });
    await ingestar({ ...META_WA, pie: `${META_WA.pie}\n- Revisar el inventario` } as any);
    expect((await lista()).abiertos.map((p) => p.texto)).toEqual(["Revisar el inventario"]);
    // uno que se quitó del pie y seguía abierto desaparece
    await ingestar({ ...META_WA, pie: "- Otro distinto" } as any);
    expect((await lista()).abiertos.map((p) => p.texto)).toEqual(["Otro distinto"]);
  });

  it("lineas raras del pie", async () => {
    expect(lineasDePendientes("Hola\n-  \n• Uno\n- Dos · vence 2026-13-40\n- Uno")).toEqual([
      { texto: "Uno", fecha_limite: null },
      { texto: "Dos · vence 2026-13-40", fecha_limite: null },
    ]);
    const r = await ingestar({ ...META_WA, pie: "Nada válido aquí" } as any);
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).pendientes).toBe(0);
    const v = await ingestar({ ...META_WA, pie: undefined } as any);
    expect(v.status).toBe(200);
  });

  it("el mismo texto en otro meta de WhatsApp no se duplica (14 días, abierto, hecho o borrado)", async () => {
    await ingestar(META_WA as any);
    // Otro meta (otra hora) con una línea igual: no se repite.
    await ingestar({ ...META_WA, id: "pendientes-2026-12-14-0800", pie: "- Mandar el manual al líder\n- Llamar al proveedor" } as any);
    let textos = (await lista()).abiertos.map((p) => p.texto).sort();
    expect(textos).toEqual(["Llamar al proveedor", "Mandar el manual al líder", "Pagar la renta"]);
    // Hecho o borrado tampoco vuelve desde otro meta.
    const l = (await lista()).abiertos;
    await pedir(`/pendientes/${l.find((p) => p.texto === "Llamar al proveedor").id}`, { method: "PATCH", headers: json(), body: JSON.stringify({ hecho: true }) });
    await pedir(`/pendientes/${l.find((p) => p.texto === "Pagar la renta").id}`, { method: "DELETE", headers: auth });
    await ingestar({ ...META_WA, id: "pendientes-2026-12-14-1200", pie: "- Llamar al proveedor\n- Pagar la renta" } as any);
    textos = (await lista()).abiertos.map((p) => p.texto);
    expect(textos).toEqual(["Mandar el manual al líder"]);
    // Uno de hace más de 14 días ya no cuenta: el mismo texto vuelve a entrar.
    await env.DB.prepare("UPDATE pendientes SET creado = ? WHERE texto = 'Llamar al proveedor'").bind(new Date(Date.now() - 15 * 86_400_000).toISOString()).run();
    await ingestar({ ...META_WA, id: "pendientes-2026-12-14-1300", pie: "- Llamar al proveedor" } as any);
    expect((await lista()).abiertos.map((p) => p.texto).sort()).toEqual(["Llamar al proveedor", "Mandar el manual al líder"]);
  });

  it("editar a un texto que ya existe da 409", async () => {
    await ingestar({ ...META_WA, pie: "- Uno\n- Dos" } as any);
    const [a, b] = (await lista()).abiertos;
    const r = await pedir(`/pendientes/${a.id}`, { method: "PATCH", headers: json(), body: JSON.stringify({ texto: b.texto }) });
    expect(r.status).toBe(409);
  });
});

// Correos que piden algo (Task 3): Gmail e iCloud simulados (CORREO_SIMULADO también simula iCloud).
const E = { ...env, CORREO_SIMULADO: "1" } as Cloudflare.Env;
const pedirE = (ruta: string, init: RequestInit = {}) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, E));
const listaE = async () => (await (await pedirE("/pendientes")).json()) as { abiertos: any[]; hechos: any[]; correo: string };
const deCorreoEn = (l: { abiertos: any[] }) => l.abiertos.filter((p) => p.origen === "correo");
const IC = `ic-${VALIDEZ_SIMULADA}-102`;

async function conectarGmail() {
  const r = await pedirE("/correo/conectar", { method: "POST" });
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  expect((await pedirE(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`)).status).toBe(200);
}

/** Una fila de Importantes con `pide = 1`, recibida hace `horas` horas (como el correo simulado). */
async function pide(mensaje: string, de: string, quePide: string, horas: number, hilo = mensaje.startsWith("ic-") ? mensaje : `h-${mensaje}`) {
  await env.DB.prepare(
    `INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, pide, que_pide, aviso)
     VALUES (?1, ?2, ?3, 'x@ejemplo.com', 'Asunto', ?4, 0, 'Pide algo', 1, ?5, 0)`,
  ).bind(mensaje, hilo, de, new Date(Date.now() - horas * 3_600_000).toISOString(), quePide).run();
}

describe("pendientes de correo", () => {
  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare("DELETE FROM correo_cuenta"), env.DB.prepare("DELETE FROM correo_importancia")]);
    reiniciarSimulado();
    reiniciarIcloudSimulado(Date.now());
  });

  it("contestado o archivado sale de la lista", async () => {
    await conectarGmail();
    await pide("s04", "Distribuidor Norte", "Te pregunta si recogen el pedido el lunes", 30);
    await pide("s01", "Distribuidores Hycite", "Te pide revisar el estado de cuenta", 2);
    await pide(IC, "Banco Ejemplo", "Te pide autorizar un cargo", 30);
    let l = await listaE();
    expect(l.correo).toBe("ok");
    const s04 = deCorreoEn(l).find((p) => p.id === "correo:s04");
    expect(s04).toEqual({
      id: "correo:s04", texto: "Te pregunta si recogen el pedido el lunes · Distribuidor Norte", fecha_limite: null,
      origen: "correo", cuenta: "gmail", ruta: "#/correo/s04", hecho: null, vence: null,
    });
    expect(deCorreoEn(l).find((p) => p.id === `correo:${IC}`)).toMatchObject({ cuenta: "icloud", ruta: `#/correo/${IC}` });
    expect(deCorreoEn(l).map((p) => p.id)).toContain("correo:s01");

    // Una respuesta suya de antes del correo no cuenta; una de después, sí.
    contestarSimulado("s04", Date.now() - 40 * 3_600_000);
    expect(deCorreoEn(await listaE()).map((p) => p.id)).toContain("correo:s04");
    contestarSimulado("s04");
    l = await listaE();
    expect(deCorreoEn(l).map((p) => p.id)).not.toContain("correo:s04");

    // Archivado (fuera de Recibidos): sale.
    expect((await pedirE("/correo/hilos/h-s01", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recibidos: false }) })).status).toBe(200);
    expect(deCorreoEn(await listaE()).map((p) => p.id)).not.toContain("correo:s01");

    // iCloud: respondido en Mail (\Answered) sale.
    marcasIcloudSimuladas("INBOX", 102, "\\Answered");
    l = await listaE();
    expect(deCorreoEn(l).map((p) => p.id)).not.toContain(`correo:${IC}`);
    expect(l.correo).toBe("ok");
  });

  it("estrella", async () => {
    await conectarGmail();
    ajustarSimulado("s02", { horas: 72 }); // con estrella, hace 3 días
    ajustarSimulado("s10", { horas: 480 }); // con estrella, hace 20 días
    const l = deCorreoEn(await listaE());
    expect(l.find((p) => p.id === "correo:s02")?.texto).toBe("★ Depósitos de la semana · Oficina");
    expect(l.map((p) => p.id)).not.toContain("correo:s10");
    expect(l.map((p) => p.id)).not.toContain("correo:s13");
    // Con estrella y además pide algo: una sola fila, con lo que pide.
    await pide("s02", "Oficina", "Te pide confirmar los depósitos", 72);
    const otra = deCorreoEn(await listaE()).filter((p) => p.id === "correo:s02");
    expect(otra.map((p) => p.texto)).toEqual(["Te pide confirmar los depósitos · Oficina"]);
  });

  it("Ya no", async () => {
    await conectarGmail();
    await pide("s04", "Distribuidor Norte", "Te pregunta por el pedido", 30);
    // s02 y s10 traen estrella (5 h y 12 días); s04 pide algo; IC, en iCloud.
    for (const id of ["s02", "s10", "s04", IC]) {
      expect((await pedirE(`/pendientes/correo:${id}`, { method: "DELETE" })).status).toBe(204);
    }
    expect((await pedirE("/pendientes/correo:s04", { method: "DELETE" })).status).toBe(204); // otra vez: igual
    expect((await pedirE("/pendientes/correo:no%20vale", { method: "DELETE" })).status).toBe(404);
    const l = await listaE();
    expect(deCorreoEn(l)).toEqual([]);
    const n = await env.DB.prepare("SELECT count(*) AS n FROM pendientes WHERE origen = 'correo' AND descartado IS NOT NULL").first<{ n: number }>();
    expect(n!.n).toBe(4);
  });

  it("Ya no vale para toda la conversación hasta ese correo", async () => {
    await conectarGmail();
    // Dos correos que piden algo en la misma conversación: sale uno, el más nuevo.
    await pide("s04v", "Distribuidor Norte", "Te pidió el inventario", 40, "h-s04");
    await pide("s04", "Distribuidor Norte", "Te pregunta por el pedido", 30, "h-s04");
    let ids = deCorreoEn(await listaE()).map((p) => p.id);
    expect(ids).toContain("correo:s04");
    expect(ids).not.toContain("correo:s04v");
    // "Ya no" en el más nuevo: el viejo de la misma conversación no reaparece.
    expect((await pedirE("/pendientes/correo:s04", { method: "DELETE" })).status).toBe(204);
    ids = deCorreoEn(await listaE()).map((p) => p.id);
    expect(ids.filter((id) => id.startsWith("correo:s04"))).toEqual([]);
    // Uno nuevo en esa conversación, después del "Ya no", sí sale.
    await pide("s04n", "Distribuidor Norte", "Te pide la factura", 10, "h-s04");
    ids = deCorreoEn(await listaE()).map((p) => p.id);
    expect(ids.filter((id) => id.startsWith("correo:s04"))).toEqual(["correo:s04n"]);
  });

  it("no pasa de 45 llamadas por consulta (plan gratis: 50)", async () => {
    await conectarGmail();
    // 25 conversaciones con estrella (la lista trae 20) y 20 más que piden algo.
    for (let i = 0; i < 25; i++) agregarSimulado({ id: `e${i}`, de: `"Equipo ${i}" <e${i}@ejemplo.com>`, asunto: `Tema ${i}`, extracto: "", horas: 1 + i, cat: "principal", no_leido: false, estrella: true });
    for (let i = 0; i < 20; i++) {
      agregarSimulado({ id: `p${i}`, de: `"Líder ${i}" <p${i}@ejemplo.com>`, asunto: `Pide ${i}`, extracto: "", horas: 30 + i, cat: "principal", no_leido: false, estrella: false });
      await pide(`p${i}`, `Líder ${i}`, `Te pide algo ${i}`, 30 + i);
    }
    const antes = llamadasGmailSimuladas();
    const l = await listaE();
    // 1 lista de estrellas + 20 metadatos + 21 conversaciones = 42 a Gmail; con el token, iCloud y margen, 45.
    expect(llamadasGmailSimuladas() - antes).toBeLessThanOrEqual(42);
    expect(l.correo).toBe("ok");
    // Las 21 conversaciones más nuevas: las 20 estrellas y el que pide algo más reciente.
    const gmail = deCorreoEn(l).filter((p) => p.cuenta === "gmail");
    expect(gmail).toHaveLength(21);
    expect(gmail.at(-1)?.id).toBe("correo:p0");
  });

  it("lo contestado, archivado o respondido en Mail queda resuelto en D1 (y ya no sale aunque Gmail no conteste)", async () => {
    await conectarGmail();
    await pide("s04", "Distribuidor Norte", "Te pregunta por el pedido", 30);
    await pide("s04v", "Distribuidor Norte", "Te pidió el inventario", 40, "h-s04");
    await pide("s01", "Distribuidores Hycite", "Te pide revisar el estado de cuenta", 2);
    await pide("s06", "Oficina", "Te pide la lista", 3);
    await pide(IC, "Banco Ejemplo", "Te pide autorizar un cargo", 30);
    contestarSimulado("s04");
    expect((await pedirE("/correo/hilos/h-s01", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recibidos: false }) })).status).toBe(200);
    marcasIcloudSimuladas("INBOX", 102, "\\Answered");
    const ids = deCorreoEn(await listaE()).map((p) => p.id);
    expect(ids).toContain("correo:s06");
    const resueltos = (await env.DB.prepare("SELECT mensaje FROM correo_importancia WHERE resuelto IS NOT NULL ORDER BY mensaje").all<{ mensaje: string }>()).results.map((f) => f.mensaje);
    // Contestado (s04 y el viejo de su conversación), archivado (s01) y \Answered en iCloud; s06 sigue abierto.
    expect(resueltos).toEqual([IC, "s01", "s04", "s04v"].sort());
    // Sin Gmail ni iCloud (lista sin filtrar), los resueltos no vuelven.
    await env.DB.prepare("DELETE FROM correo_cuenta").run();
    const r = await pedir("/pendientes", { headers: auth });
    const l = (await r.json()) as { abiertos: any[]; correo: string };
    expect(l.correo).toBe("sin_conexion");
    expect(deCorreoEn(l).map((p) => p.id)).toEqual(["correo:s06"]);
  });

  it("si Gmail o iCloud tardan, sale lo de D1 con correo sin_conexion", async () => {
    await crear({ texto: "Llamar al contador" });
    await pide(IC, "Banco Ejemplo", "Te pide autorizar un cargo", 30);
    // iCloud que no contesta nunca (hasta que la prueba lo suelta).
    let soltar = () => {};
    const colgado = new Promise<null>((r) => { soltar = () => r(null); });
    usarTransporte(() => ({ leer: () => colgado, escribir: async () => {}, cerrar: async () => {} }));
    fijarEsperaCorreo(50);
    try {
      const inicio = Date.now();
      const l = await listaE();
      expect(Date.now() - inicio).toBeLessThan(3_000);
      expect(l.correo).toBe("sin_conexion");
      expect(l.abiertos.map((p) => p.id.startsWith("correo:") ? p.id : p.texto)).toEqual([`correo:${IC}`, "Llamar al contador"]);
    } finally {
      fijarEsperaCorreo(null);
      soltar();
      usarTransporte(null);
    }
  });

  it("sin Gmail la lista sale igual", async () => {
    // Sin Gmail conectado ni iCloud configurado: lo de D1 sale tal cual, después de vencidos y de hoy.
    await crear({ texto: "sin fecha" });
    await crear({ texto: "vencido", fecha_limite: diaCdmx(Date.now() - 2 * 86_400_000) });
    await pide("s04", "Distribuidor Norte", "Te pregunta por el pedido", 30);
    await pide(IC, "Banco Ejemplo", "Te pide autorizar un cargo", 31);
    const r = await pedir("/pendientes", { headers: auth });
    expect(r.status).toBe(200);
    const l = (await r.json()) as { abiertos: any[]; correo: string };
    expect(l.correo).toBe("sin_conexion");
    expect(l.abiertos.map((p) => p.id.startsWith("correo:") ? p.id : p.texto)).toEqual(["vencido", "correo:s04", `correo:${IC}`, "sin fecha"]);
  });
});

describe("pendientes de correo con fecha límite (28-dic-2026)", () => {
  beforeEach(async () => {
    await env.DB.batch([env.DB.prepare("DELETE FROM correo_cuenta"), env.DB.prepare("DELETE FROM correo_importancia"), env.DB.prepare("DELETE FROM recordatorios_orden")]);
    reiniciarSimulado();
    reiniciarIcloudSimulado(Date.now());
  });

  /** Como `pide`, con remitente y fecha límite. */
  async function pago(mensaje: string, de: string, vence: string | null, horas: number) {
    await env.DB.prepare(
      `INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, pide, que_pide, aviso, pago, vence, regla)
       VALUES (?1, ?2, 'Banco', ?3, 'Asunto', ?4, 1, 'Pago', 1, 'Te pide pagar', 0, 1, ?5, 2)`,
    ).bind(mensaje, `h-${mensaje}`, de, new Date(Date.now() - horas * 3_600_000).toISOString(), vence).run();
  }

  it("trae la fecha límite y sale una vez por remitente y fecha", async () => {
    const manana = diaCdmx(Date.now() + 86_400_000);
    await pago("p1", "avisos@banco.ejemplo", manana, 5);
    await pago("p2", "AVISOS@banco.ejemplo", manana, 2);
    await pago("p3", "avisos@banco.ejemplo", null, 3);
    const l = (await (await pedir("/pendientes", { headers: auth })).json()) as { abiertos: any[] };
    const c = l.abiertos.filter((p) => p.origen === "correo");
    expect(c.map((p) => p.id)).toEqual(["correo:p2", "correo:p3"]);
    expect(c[0]).toMatchObject({ fecha_limite: manana, vence: "pronto" });
    expect(c[1]).toMatchObject({ fecha_limite: null, vence: null });
  });

  it("repaso: seco no cambia nada; el real aplica la regla y crea los recordatorios", async () => {
    const EC = { ...env, CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
    const repasar = (seco: boolean) =>
      Promise.resolve(app.request("https://worker.prueba/ingest/correo/repasar", {
        method: "POST", headers: conToken({ "Content-Type": "application/json" }), body: JSON.stringify({ seco }),
      }, EC));
    await pide("r1", "Banco", "Te pide revisar un cargo", 10);
    await pide("r2", "Telmex", "Te pide pagar el recibo", 20);
    await pide("r3", "Joanna", "Te pide revisar la activación", 30);
    const manana = diaCdmx(Date.now() + 86_400_000);
    const lejos = diaCdmx(Date.now() + 10 * 86_400_000);
    const veredicto = () => forzarRespuestaClaude(mensajeClaude(JSON.stringify({ lista: [
      { n: 1, pide: false, que_pide: "", pago: false, vence: "", recordatorio: "" },
      { n: 2, pide: true, que_pide: "Te pide pagar Telmex $1,399", pago: true, vence: lejos, recordatorio: "Pagar Telmex $1,399" },
      { n: 3, pide: true, que_pide: "Te pide revisar la activación del DJ", pago: false, vence: manana, recordatorio: "Revisar activación del DJ" },
    ] })));

    veredicto();
    let r = await repasar(true);
    expect(r.status).toBe(200);
    let j = (await r.json()) as any;
    expect(j).toMatchObject({ seco: true, revisados: 3, sin_respuesta: 0 });
    expect(j.se_van).toEqual([{ de: "Banco", antes: "Te pide revisar un cargo" }]);
    expect(j.quedan.map((x: any) => x.de)).toEqual(["Telmex", "Joanna"]);
    expect(await env.DB.prepare("SELECT COUNT(*) n FROM correo_importancia WHERE regla = 2").first()).toEqual({ n: 0 });
    expect(await env.DB.prepare("SELECT COUNT(*) n FROM recordatorios_orden").first()).toEqual({ n: 0 });

    veredicto();
    j = (await (await repasar(false)).json()) as any;
    expect(j.recordatorios).toEqual([
      { titulo: "Pagar Telmex $1,399", dia: diaCdmx(Date.now() + 9 * 86_400_000) },
      { titulo: "Revisar activación del DJ", dia: diaCdmx(Date.now()) },
    ]);
    const filas = (await env.DB.prepare("SELECT mensaje, pide, pago, vence, recordatorio, regla FROM correo_importancia ORDER BY mensaje").all()).results;
    expect(filas).toEqual([
      { mensaje: "r1", pide: 0, pago: null, vence: null, recordatorio: null, regla: 2 },
      { mensaje: "r2", pide: 1, pago: 1, vence: lejos, recordatorio: "Pagar Telmex $1,399", regla: 2 },
      { mensaje: "r3", pide: 1, pago: 0, vence: manana, recordatorio: "Revisar activación del DJ", regla: 2 },
    ]);
    expect(await env.DB.prepare("SELECT COUNT(*) n FROM recordatorios_orden").first()).toEqual({ n: 2 });
    // Ya repasados: otro repaso no tiene qué revisar.
    expect(await (await repasar(false)).json()).toMatchObject({ revisados: 0 });
    // Sin token, 401.
    expect((await app.request("https://worker.prueba/ingest/correo/repasar", { method: "POST" }, EC)).status).toBe(401);
  });
});
