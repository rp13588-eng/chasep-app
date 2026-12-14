import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { diaCdmx } from "../src/agenda";
import { app } from "../src/index";
import { lineasDePendientes, venceDe } from "../src/pendientes";
import { ingestar, sesionDePrueba } from "./ayudas";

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
    expect(l.correo).toBe("ok");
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

  it("editar a un texto que ya existe da 409", async () => {
    await ingestar({ ...META_WA, pie: "- Uno\n- Dos" } as any);
    const [a, b] = (await lista()).abiertos;
    const r = await pedir(`/pendientes/${a.id}`, { method: "PATCH", headers: json(), body: JSON.stringify({ texto: b.texto }) });
    expect(r.status).toBe(409);
  });
});
