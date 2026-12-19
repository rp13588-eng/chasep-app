import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { entra, exclusionGmail, filtroVacio, validarFiltro, type FiltroCorreo } from "../src/correo-filtro";
import { consultaGmail } from "../src/gmail";
import { reiniciarSimulado } from "../src/gmail-simulado";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";

const SIMULADO = { ...env, CORREO_SIMULADO: "1" };
let auth: Record<string, string>;
const pedir = (ruta: string, init: RequestInit = {}, e: Cloudflare.Env = SIMULADO) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, e));
const put = (cuerpo: unknown): RequestInit => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
const f = (x: Partial<FiltroCorreo>): FiltroCorreo => ({ ...filtroVacio(), ...x });

async function conectar() {
  const r = await pedir("/correo/conectar", { method: "POST" });
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  await pedir(`/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM correo_cuenta"),
    env.DB.prepare("DELETE FROM correo_oauth"),
    env.DB.prepare("DELETE FROM correo_importancia"),
    env.DB.prepare("DELETE FROM config WHERE clave = 'correo_filtro'"),
    env.DB.prepare("UPDATE config SET valor = '{\"dominios\":[],\"remitentes\":[]}' WHERE clave = 'correo_trabajo'"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarSimulado();
});

describe("reglas del filtro", () => {
  const filtro = f({ dominios_no: ["tienda.ejemplo", "accounts.google.com"], remitentes_no: ["noreply@google.com"], remitentes_si: ["pedidos@tienda.ejemplo"] });
  it("remitente NO, luego remitente SÍ, luego dominio exacto; lo demás entra", () => {
    expect(entra("noreply@google.com", filtro)).toBe(false);
    expect(entra('"Google" <NoReply@Google.com>', filtro)).toBe(false);
    expect(entra("calendar-notification@google.com", filtro)).toBe(true); // google.com sigue en Sí
    expect(entra("x@accounts.google.com", filtro)).toBe(false);
    expect(entra("ofertas@tienda.ejemplo", filtro)).toBe(false);
    expect(entra("pedidos@tienda.ejemplo", filtro)).toBe(true);
    expect(entra("x@sub.tienda.ejemplo", filtro)).toBe(true); // un subdominio cuenta aparte
    expect(entra("nuevo@desconocido.ejemplo", filtro)).toBe(true);
  });
  it("la búsqueda de Gmail quita remitentes y dominios, menos los dominios con un remitente en Sí", () => {
    expect(exclusionGmail(filtro)).toBe("-from:(noreply@google.com OR accounts.google.com)");
    expect(exclusionGmail(filtroVacio())).toBeNull();
    expect(consultaGmail("avisos", { dias: 7, noLeidos: false }, { dominios: [], remitentes: [] }, exclusionGmail(filtro))).toBe(
      "in:inbox {category:updates category:social} newer_than:7d -from:(noreply@google.com OR accounts.google.com)",
    );
    expect(consultaGmail("pendientes", { dias: 7, noLeidos: false }, { dominios: [], remitentes: [] }, exclusionGmail(filtro))).toBe("is:starred -in:trash");
  });
  it("valida: normaliza, quita repetidos y @, rechaza lo que no es dominio o correo, y un remitente no queda en las dos listas", () => {
    expect(validarFiltro({ dominios_no: [" @Tienda.Ejemplo ", "tienda.ejemplo"], remitentes_no: ["A@B.com"], remitentes_si: ["a@b.com", "c@d.com"] })).toEqual({
      dominios_no: ["tienda.ejemplo"], remitentes_no: ["a@b.com"], remitentes_si: ["c@d.com"],
    });
    expect(validarFiltro({ dominios_no: ["no es dominio"] })).toMatchObject({ campo: "dominios_no" });
    expect(validarFiltro({ remitentes_no: ["sin-arroba"] })).toMatchObject({ campo: "remitentes_no" });
    expect(validarFiltro({ dominios_no: "x" })).toMatchObject({ campo: "dominios_no" });
    expect(validarFiltro({ dominios_no: Array.from({ length: 301 }, (_, i) => `d${i}.com`) })).toMatchObject({ campo: "cuerpo" });
    expect(validarFiltro(null)).toEqual(filtroVacio());
  });
});

describe("rutas y bandeja", () => {
  it("pide sesión; guarda y devuelve el filtro normalizado; 400 si no es válido", async () => {
    auth = {};
    expect((await pedir("/correo/filtro")).status).toBe(401);
    expect((await pedir("/correo/filtro", put({}))).status).toBe(401);
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    expect(await (await pedir("/correo/filtro")).json()).toEqual(filtroVacio());
    const r = await pedir("/correo/filtro", put({ dominios_no: ["Tienda.Ejemplo"] }));
    expect(r.status).toBe(200);
    expect(await (await pedir("/correo/filtro")).json()).toEqual(f({ dominios_no: ["tienda.ejemplo"] }));
    expect((await pedir("/correo/filtro", put({ remitentes_no: ["x"] }))).status).toBe(400);
  });

  it("Publicidad y Avisos ya no traen lo filtrado; Pendientes (estrellas) sí", async () => {
    await conectar();
    await pedir("/correo/filtro", put({ dominios_no: ["tienda.ejemplo", "red.ejemplo"], remitentes_no: ["contabilidad@ejemplo.com"] }));
    const ids = async (q: string) => ((await (await pedir(`/correo/mensajes?${q}`)).json()) as { mensajes: { id: string }[] }).mensajes.map((m) => m.id);
    expect(await ids("seccion=publicidad&dias=7")).toEqual(["s03", "s08"]);
    expect(await ids("seccion=avisos&dias=7")).toEqual(["s06", "s07"]);
    expect(await ids("seccion=pendientes")).toContain("s13");
  });

  it("lo ya clasificado de un remitente filtrado sale de Importantes, y vuelve al quitarlo del filtro", async () => {
    const ahora = new Date().toISOString();
    const fila = (id: string, de: string) =>
      env.DB.prepare(
        "INSERT INTO correo_importancia (mensaje, hilo, de_nombre, de_correo, asunto, recibido, importante, razon, clasificado) VALUES (?, ?, 'X', ?, 'Asunto', ?, 1, 'porque', ?)",
      ).bind(id, `h-${id}`, de, ahora, ahora);
    await env.DB.batch([fila("g1", "ofertas@tienda.ejemplo"), fila("g2", "jefe@hycite.com"), fila("ic-1-1", "ofertas@tienda.ejemplo")]);
    const importantes = async () =>
      ((await (await pedir("/correo/importantes?dias=7")).json()) as { mensajes: { id: string }[] }).mensajes.map((m) => m.id).sort();
    await pedir("/correo/filtro", put({ dominios_no: ["tienda.ejemplo"] }));
    expect(await importantes()).toEqual(["g2"]);
    // iCloud no se filtra.
    expect((await env.DB.prepare("SELECT filtrado FROM correo_importancia WHERE mensaje = 'ic-1-1'").first<{ filtrado: number }>())?.filtrado).toBe(0);
    await pedir("/correo/filtro", put({ dominios_no: [] }));
    expect(await importantes()).toEqual(["g1", "g2"]);
  });
});
