import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { correoValido } from "../src/icloud-mac";
import { app } from "../src/index";
import { conToken, sesionDePrueba } from "./ayudas";

// Con CORREO_CLAVE: firma el link del cuerpo del correo (como en producción).
const E = { ...env, CORREO_CLAVE: btoa(String.fromCharCode(...new Uint8Array(32).fill(3))) } as Cloudflare.Env;
const pedir = (ruta: string, init: RequestInit = {}) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init, E));

let auth: Record<string, string>;
const json = (h: Record<string, string>) => ({ ...h, "Content-Type": "application/json" });
const hace = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const subir = (correos: unknown[], ids?: string[]) =>
  pedir("/ingest/icloud/correos", {
    method: "POST",
    headers: json(conToken()),
    body: JSON.stringify({ correo: "persona@icloud.ejemplo", ids: ids ?? correos.map((c) => (c as { id: string }).id), correos }),
  });

const UNO = { id: "ic-0-101", message_id: "abc@ejemplo", buzon: "INBOX", de_nombre: "Tienda Ejemplo", de_correo: "Ventas@Tienda.Ejemplo", para: "persona@icloud.ejemplo", cc: "", asunto: "Tu pedido salió", fecha: hace(2), leido: false, respondido: false, texto: "Hola,\nTu pedido 123 ya salió.", html: null, adjuntos: [{ nombre: "guia.pdf", tamano: 2048 }] };
const DOS = { id: "ic-0-102", buzon: "Facturas", de_nombre: "Banco Ejemplo", de_correo: "avisos@banco.ejemplo", asunto: "Estado de cuenta", fecha: hace(30), leido: true, respondido: false, texto: "Adjunto tu estado.", html: '<p>Adjunto <b>tu</b> estado.</p><img src="https://banco.ejemplo/logo.png"><script>x()</script>' };

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM icloud_correos"), env.DB.prepare("DELETE FROM config WHERE clave = 'icloud_mac'")]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
});
afterEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM icloud_correos"), env.DB.prepare("DELETE FROM config WHERE clave = 'icloud_mac'")]);
});

describe("iCloud desde la Mac mini", () => {
  it("la subida pide el token de ingesta y valida lo que llega", async () => {
    expect((await pedir("/ingest/icloud/correos", { method: "POST", body: "{}" })).status).toBe(401);
    expect((await pedir("/ingest/icloud/correos", { method: "POST", headers: json(conToken()), body: "{}" })).status).toBe(400);
    expect(correoValido({ id: "ic-123-4", fecha: hace(1) })).toBeNull(); // un id de IMAP no entra por aquí
    expect(correoValido({ id: "ic-0-5", fecha: "ayer" })).toBeNull();
    expect(correoValido({ id: "ic-0-5", fecha: hace(1) })?.texto).toBeNull(); // sin texto: se conserva el de antes
  });

  it("sin subida de la Mac, el estado de iCloud sigue como antes", async () => {
    const e = (await (await pedir("/correo/icloud/estado", { headers: auth })).json()) as { desde_mac: boolean };
    expect(e.desde_mac).toBe(false);
  });

  it("con lo que sube la Mac, la app lista y abre los correos (solo lectura)", async () => {
    const r = (await (await subir([UNO, DOS])).json()) as { guardados: number; con_texto: string[] };
    expect(r.guardados).toBe(2);
    expect(r.con_texto.sort()).toEqual(["ic-0-101", "ic-0-102"]);

    const e = (await (await pedir("/correo/icloud/estado", { headers: auth })).json()) as { configurado: boolean; correo: string; desde_mac: boolean };
    expect(e).toEqual({ configurado: true, correo: "persona@icloud.ejemplo", desde_mac: true });

    const l = (await (await pedir("/correo/icloud/mensajes?dias=7", { headers: auth })).json()) as { mensajes: any[] };
    expect(l.mensajes.map((m) => m.id)).toEqual(["ic-0-101", "ic-0-102"]);
    expect(l.mensajes[0]).toMatchObject({ de: { nombre: "Tienda Ejemplo", correo: "ventas@tienda.ejemplo" }, no_leido: true });
    expect(l.mensajes[1].no_leido).toBe(false);
    const sin = (await (await pedir("/correo/icloud/mensajes?dias=7&no_leidos=1", { headers: auth })).json()) as { mensajes: any[] };
    expect(sin.mensajes.map((m) => m.id)).toEqual(["ic-0-101"]);

    const d = (await (await pedir("/correo/icloud/mensajes/ic-0-101", { headers: auth })).json()) as any;
    expect(d).toMatchObject({ asunto: "Tu pedido salió", message_id: "abc@ejemplo", en_recibidos: true, desde_mac: true, adjuntos: [{ nombre: "guia.pdf", tamano: 2048 }] });
    const pagina = await (await pedir(d.ver)).text();
    expect(pagina).toContain("Tu pedido 123 ya salió.");

    // Marcar leído solo cambia la app.
    expect((await pedir("/correo/icloud/mensajes/ic-0-101", { method: "PATCH", headers: json(auth), body: JSON.stringify({ leido: true }) })).status).toBe(200);
    const f = await env.DB.prepare("SELECT leido, leido_app FROM icloud_correos WHERE id = 'ic-0-101'").first();
    expect(f).toEqual({ leido: 0, leido_app: 1 });
    expect((await pedir("/correo/icloud/mensajes/ic-0-999", { headers: auth })).status).toBe(404);
  });

  it("una subida sin texto conserva el de antes, y lo que Mail ya no tiene se borra", async () => {
    await subir([UNO, DOS]);
    const { texto: _t, ...sinTexto } = UNO;
    await subir([{ ...sinTexto, leido: true }], ["ic-0-101"]);
    const filas = (await env.DB.prepare("SELECT id, leido, texto FROM icloud_correos").all()).results;
    expect(filas).toEqual([{ id: "ic-0-101", leido: 1, texto: UNO.texto }]);
  });

  it("subir lo mismo otra vez no reescribe nada (límite diario de D1)", async () => {
    const r1 = (await (await subir([UNO, DOS])).json()) as { escritos: number };
    expect(r1.escritos).toBeGreaterThan(0);
    const r2 = (await (await subir([UNO, DOS])).json()) as { escritos: number };
    expect(r2.escritos).toBe(0);
    const { texto: _t, ...sinTexto } = UNO; // sin texto y sin cambios: tampoco
    const r3 = (await (await subir([sinTexto, DOS])).json()) as { escritos: number };
    expect(r3.escritos).toBe(0);
    const r4 = (await (await subir([{ ...UNO, leido: true }, DOS])).json()) as { escritos: number };
    expect(r4.escritos).toBeGreaterThan(0); // cambió: sí se escribe
    const fila = await env.DB.prepare("SELECT leido, texto FROM icloud_correos WHERE id = 'ic-0-101'").first();
    expect(fila).toEqual({ leido: 1, texto: UNO.texto });
  });

  it("si D1 no deja anotar el último uso de la sesión, la app sigue leyendo", async () => {
    await env.DB.prepare("UPDATE sesiones SET ultimo_uso = '2000-01-01T00:00:00.000Z'").run(); // toca anotarlo
    const db = new Proxy(env.DB, {
      get(t, k) {
        if (k === "prepare") return (sql: string) => {
          const st = t.prepare(sql);
          if (!sql.startsWith("UPDATE sesiones")) return st;
          return { bind: () => ({ run: () => Promise.reject(new Error("D1_ERROR: daily row write limit")) }) };
        };
        const v = Reflect.get(t, k);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const r = await app.request("https://worker.prueba/correo/icloud/estado", { headers: auth }, { ...E, DB: db } as Cloudflare.Env);
    expect(r.status).toBe(200);
  });

  it("con su diseño (28-dic-2026): guarda el HTML, lo muestra limpio y con imágenes bloqueadas; lo subido sin el campo html se vuelve a pedir", async () => {
    const { html: _h, ...viejo } = UNO;
    const r = (await (await subir([viejo, DOS])).json()) as { con_texto: string[] };
    expect(r.con_texto).toEqual(["ic-0-102"]); // el 101 llegó sin el campo html (watcher de antes): se vuelve a pedir
    const d = (await (await pedir("/correo/icloud/mensajes/ic-0-102", { headers: auth })).json()) as any;
    expect(d).toMatchObject({ html: true, imagenes_remotas: true });
    const pagina = await (await pedir(d.ver)).text();
    expect(pagina).toContain("<b>tu</b>");
    expect(pagina).not.toContain("<script");
    const uno = (await (await pedir("/correo/icloud/mensajes/ic-0-101", { headers: auth })).json()) as any;
    expect(uno).toMatchObject({ html: false, imagenes_remotas: false });
    // La lista no trae el HTML.
    const l = (await (await pedir("/correo/icloud/mensajes?dias=7", { headers: auth })).json()) as { mensajes: any[] };
    expect(JSON.stringify(l)).not.toContain("<b>tu</b>");
    // El watcher nuevo lo vuelve a mandar con html (null: no tiene): ya cuenta como listo.
    const r2 = (await (await subir([UNO, DOS])).json()) as { con_texto: string[] };
    expect(r2.con_texto.sort()).toEqual(["ic-0-101", "ic-0-102"]);
  });

  it("lo de más de 14 días no se guarda", async () => {
    await subir([{ ...UNO, id: "ic-0-7", fecha: hace(24 * 15) }]);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM icloud_correos").first())?.n).toBe(0);
  });
});
