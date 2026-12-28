import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cifrar, descifrar } from "../src/correo-cifrado";
import { analizarRemitente, consultaGmail, sinEntidades } from "../src/gmail";
import { fetchSimulado, reiniciarSimulado, enviadosSimulados } from "../src/gmail-simulado";
import { asuntoRespuesta, destinatarios, direcciones, mimeRespuesta } from "../src/gmail-respuesta";
import { cuerpoDe, decodificar, limpiarHtml, tieneImagenesRemotas, cspCorreo } from "../src/gmail-mime";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";

const CLAVE = btoa(String.fromCharCode(...new Uint8Array(32).fill(3)));
const REAL = { ...env, GOOGLE_CLIENT_ID: "cliente-de-prueba", GOOGLE_CLIENT_SECRET: "secreto-de-prueba", CORREO_CLAVE: CLAVE };
const SIMULADO = { ...env, CORREO_SIMULADO: "1" };

let auth: Record<string, string>;
const pedirCon = (e: Cloudflare.Env, ruta: string, init: RequestInit = {}) =>
  Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, e));
const json = (cuerpo: unknown): RequestInit => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });

/** Conecta la cuenta: pide el link, toma su state y vuelve como lo haría Google con el código. */
async function conectar(e: Cloudflare.Env, codigo = "simulado"): Promise<Response> {
  const r = await pedirCon(e, "/correo/conectar", { method: "POST" });
  expect(r.status).toBe(200);
  const url = new URL(((await r.json()) as { url: string }).url);
  const state = url.searchParams.get("state") as string;
  return pedirCon(e, `/correo/oauth/callback?state=${encodeURIComponent(state)}&code=${codigo}`);
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM correo_cuenta"),
    env.DB.prepare("DELETE FROM correo_oauth"),
    env.DB.prepare("UPDATE config SET valor = '{\"dominios\":[],\"remitentes\":[]}' WHERE clave = 'correo_trabajo'"),
  ]);
  auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  reiniciarSimulado();
});
afterEach(() => vi.restoreAllMocks());

describe("búsqueda de cada sección", () => {
  const lista = { dominios: ["hycite.com"], remitentes: [{ nombre: "Oficina", correo: "oficina@ejemplo.com" }] };
  it("Trabajo usa la lista en el Recibidos; Publicidad y Avisos la excluyen; Pendientes no tiene límite de días", () => {
    expect(consultaGmail("trabajo", { dias: 7, noLeidos: false }, lista)).toBe("in:inbox from:(hycite.com OR oficina@ejemplo.com) newer_than:7d");
    expect(consultaGmail("publicidad", { dias: 30, noLeidos: true }, lista)).toBe(
      "in:inbox category:promotions -from:(hycite.com OR oficina@ejemplo.com) newer_than:30d is:unread",
    );
    expect(consultaGmail("avisos", { dias: 7, noLeidos: false }, lista)).toBe(
      "in:inbox {category:updates category:social} -from:(hycite.com OR oficina@ejemplo.com) newer_than:7d",
    );
    expect(consultaGmail("pendientes", { dias: 7, noLeidos: false }, lista)).toBe("is:starred -in:trash");
  });
  it("sin lista: Trabajo no busca nada y las demás no excluyen", () => {
    const vacia = { dominios: [], remitentes: [] };
    expect(consultaGmail("trabajo", { dias: 7, noLeidos: false }, vacia)).toBeNull();
    expect(consultaGmail("publicidad", { dias: 7, noLeidos: false }, vacia)).toBe("in:inbox category:promotions newer_than:7d");
  });
  it("remitente y extracto", () => {
    expect(analizarRemitente('"Oficina CHASEP" <Oficina@Ejemplo.com>')).toEqual({ nombre: "Oficina CHASEP", correo: "oficina@ejemplo.com" });
    expect(analizarRemitente("solo@ejemplo.com")).toEqual({ nombre: "solo@ejemplo.com", correo: "solo@ejemplo.com" });
    expect(sinEntidades("Revisa &amp; confirma, it&#39;s &quot;hoy&quot; &#x2014; ya&nbsp;")).toBe('Revisa & confirma, it\'s "hoy" — ya ');
  });
});

describe("cifrado del permiso", () => {
  it("descifra lo suyo y rechaza otra llave u otro uso", async () => {
    const v = await cifrar(CLAVE, "correo-refresh", "permiso-secreto");
    expect(v.startsWith("v1.")).toBe(true);
    expect(v).not.toContain("permiso-secreto");
    expect(await descifrar(CLAVE, "correo-refresh", v)).toBe("permiso-secreto");
    await expect(descifrar(CLAVE, "correo-acceso", v)).rejects.toThrow();
    await expect(descifrar(btoa(String.fromCharCode(...new Uint8Array(32).fill(9))), "correo-refresh", v)).rejects.toThrow();
  });
});

describe("conectar Gmail", () => {
  it("sin sesión no hay nada; sin secretos de Google, conectar da 503", async () => {
    auth = {};
    expect((await pedirCon(REAL, "/correo/estado")).status).toBe(401);
    expect((await pedirCon(REAL, "/correo/mensajes")).status).toBe(401);
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
    const e = await pedirCon(env, "/correo/estado");
    expect(await e.json()).toEqual({ configurado: false, conectado: false, correo: null, conectado_en: null, agenda: false, hojas: false });
    expect((await pedirCon(env, "/correo/conectar", { method: "POST" })).status).toBe(503);
  });

  it("el link pide gmail.modify y leer la agenda, permiso duradero y PKCE, y vuelve al Worker", async () => {
    const r = await pedirCon(REAL, "/correo/conectar", { method: "POST" });
    const url = new URL(((await r.json()) as { url: string }).url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/spreadsheets.readonly");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("https://worker.prueba/correo/oauth/callback");
    expect(url.searchParams.get("client_id")).toBe("cliente-de-prueba");
  });

  it("la vuelta de Google guarda el permiso cifrado; el state no se puede usar dos veces", async () => {
    const llamadas: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      llamadas.push(String(u));
      return fetchSimulado(String(u), init as RequestInit);
    });
    const r = await pedirCon(REAL, "/correo/conectar", { method: "POST" });
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
    const vuelta = await pedirCon(REAL, `/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`);
    expect(vuelta.status).toBe(200);
    expect(vuelta.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(await vuelta.text()).toContain("Gmail conectado");
    expect(llamadas).toEqual(["https://oauth2.googleapis.com/token", "https://gmail.googleapis.com/gmail/v1/users/me/profile"]);
    const fila = await env.DB.prepare("SELECT * FROM correo_cuenta").first<Record<string, string>>();
    expect(fila?.correo).toBe("alejandro@ejemplo.com");
    expect(JSON.stringify(fila)).not.toContain("permiso-simulado");
    expect(JSON.stringify(fila)).not.toContain("acceso-simulado");
    const otraVez = await pedirCon(REAL, `/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`);
    expect(otraVez.status).toBe(400);
    expect(await otraVez.text()).toContain("ya venció o ya se usó");
    const e = (await (await pedirCon(REAL, "/correo/estado")).json()) as { conectado: boolean; correo: string };
    expect(e).toMatchObject({ conectado: true, correo: "alejandro@ejemplo.com", agenda: true, hojas: true });
    // Una conexión de antes (sin el permiso de hojas): el estado lo dice para que la app ofrezca "Conectar de nuevo".
    await env.DB.prepare("UPDATE correo_cuenta SET permisos = ?").bind("https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.readonly").run();
    expect(await (await pedirCon(REAL, "/correo/estado")).json()).toMatchObject({ agenda: true, hojas: false });
  });

  it("si no dio el permiso, o el código es malo, no se guarda nada", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => fetchSimulado(String(u), init as RequestInit));
    const r = await pedirCon(REAL, "/correo/conectar", { method: "POST" });
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
    const negado = await pedirCon(REAL, `/correo/oauth/callback?state=${encodeURIComponent(state)}&error=access_denied`);
    expect(negado.status).toBe(400);
    expect((await conectar(REAL, "codigo-malo")).status).toBe(400);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM correo_cuenta").first("n")).toBe(0);
  });

  it("un state vencido no sirve", async () => {
    const r = await pedirCon(SIMULADO, "/correo/conectar", { method: "POST" });
    const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
    await env.DB.prepare("UPDATE correo_oauth SET expira = '2000-01-01T00:00:00.000Z'").run();
    expect((await pedirCon(SIMULADO, `/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`)).status).toBe(400);
  });

  it("desconectar revoca en Google y borra la cuenta", async () => {
    const llamadas: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      llamadas.push(String(u));
      return fetchSimulado(String(u), init as RequestInit);
    });
    await conectar(REAL);
    expect((await pedirCon(REAL, "/correo/desconectar", { method: "POST" })).status).toBe(200);
    expect(llamadas.at(-1)).toBe("https://oauth2.googleapis.com/revoke");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM correo_cuenta").first("n")).toBe(0);
  });
});

describe("lista de Trabajo", () => {
  it("guarda normalizado, sin repetidos, y rechaza lo que no es dominio o correo", async () => {
    const r = await pedirCon(env, "/correo/trabajo", json({
      dominios: ["@Hycite.com", "hycite.com", "royalprestige.com"],
      remitentes: [{ nombre: " Oficina ", correo: "Oficina@Ejemplo.com" }, { correo: "oficina@ejemplo.com" }, { correo: "otro@ejemplo.com" }],
    }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      dominios: ["hycite.com", "royalprestige.com"],
      remitentes: [{ nombre: "Oficina", correo: "oficina@ejemplo.com" }, { nombre: "otro@ejemplo.com", correo: "otro@ejemplo.com" }],
    });
    expect(await (await pedirCon(env, "/correo/trabajo")).json()).toMatchObject({ dominios: ["hycite.com", "royalprestige.com"] });
    for (const malo of [
      { dominios: ["hycite"], remitentes: [] },
      { dominios: ["a.com) OR (x"], remitentes: [] },
      { dominios: [], remitentes: [{ correo: "no es correo" }] },
      { dominios: [] },
    ]) {
      expect((await pedirCon(env, "/correo/trabajo", json(malo))).status).toBe(400);
    }
  });
});

describe("bandeja del correo", () => {
  beforeEach(async () => {
    await pedirCon(SIMULADO, "/correo/trabajo", json({ dominios: ["hycite.com"], remitentes: [{ nombre: "Oficina", correo: "oficina@ejemplo.com" }] }));
  });
  const lista = async (q: string) => {
    const r = await pedirCon(SIMULADO, `/correo/mensajes?${q}`);
    expect(r.status).toBe(200);
    return (await r.json()) as { mensajes: { id: string; asunto: string; extracto: string; no_leido: boolean; estrella: boolean; de: { correo: string } }[]; siguiente: string | null };
  };

  it("sin Gmail conectado responde 409", async () => {
    expect((await pedirCon(SIMULADO, "/correo/mensajes?seccion=avisos")).status).toBe(409);
  });

  it("cada sección trae lo suyo, con los filtros de días y no leídos", async () => {
    await conectar(SIMULADO);
    const trabajo = await lista("seccion=trabajo&dias=7");
    expect(trabajo.mensajes.map((m) => m.id)).toEqual(["s01", "s02"]);
    expect(trabajo.mensajes[1].extracto).toContain("revises & confirmes");
    expect((await lista("seccion=trabajo&dias=30")).mensajes.map((m) => m.id)).toEqual(["s01", "s02", "s10"]);
    expect((await lista("seccion=publicidad&dias=7")).mensajes.map((m) => m.id)).toEqual(["s05", "s03", "s08"]);
    expect((await lista("seccion=publicidad&dias=7&no_leidos=1")).mensajes.map((m) => m.id)).toEqual(["s05"]);
    expect((await lista("seccion=avisos&dias=7")).mensajes.map((m) => m.id)).toEqual(["s06", "s09", "s07"]);
    const pendientes = await lista("seccion=pendientes&dias=7");
    expect(pendientes.mensajes.map((m) => m.id)).toEqual(["s02", "s10", "s13"]);
    expect(pendientes.mensajes.every((m) => m.estrella)).toBe(true);
  });

  it("Trabajo sin lista no le pregunta a Gmail", async () => {
    await conectar(SIMULADO);
    await pedirCon(SIMULADO, "/correo/trabajo", json({ dominios: [], remitentes: [] }));
    expect(await lista("seccion=trabajo")).toEqual({ mensajes: [], siguiente: null, sin_lista: true });
  });

  it("valida sección, días y página", async () => {
    for (const q of ["seccion=spam", "dias=15", "pagina=a%20b"]) {
      expect((await pedirCon(SIMULADO, `/correo/mensajes?${q}`)).status).toBe(400);
    }
  });

  it("renueva el acceso vencido; si Google ya no acepta el permiso, desconecta", async () => {
    let refrescos = 0;
    let negar = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => {
      const url = String(u);
      if (url.endsWith("/token") && String((init as RequestInit).body).includes("grant_type=refresh_token")) {
        refrescos++;
        if (negar) return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
      }
      return fetchSimulado(url, init as RequestInit);
    });
    await conectar(REAL);
    await env.DB.prepare("UPDATE correo_cuenta SET acceso_expira = '2000-01-01T00:00:00.000Z'").run();
    expect((await pedirCon(REAL, "/correo/mensajes?seccion=avisos")).status).toBe(200);
    expect(refrescos).toBe(1);
    expect((await pedirCon(REAL, "/correo/mensajes?seccion=avisos")).status).toBe(200);
    expect(refrescos).toBe(1);
    negar = true;
    await env.DB.prepare("UPDATE correo_cuenta SET acceso_expira = '2000-01-01T00:00:00.000Z'").run();
    expect((await pedirCon(REAL, "/correo/mensajes?seccion=avisos")).status).toBe(409);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM correo_cuenta").first("n")).toBe(0);
  });

  it("si D1 no deja guardar el acceso renovado (límite de escrituras), igual responde", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) => fetchSimulado(String(u), init as RequestInit));
    await conectar(REAL);
    await env.DB.prepare("UPDATE correo_cuenta SET acceso_expira = '2000-01-01T00:00:00.000Z'").run();
    await env.DB.prepare("CREATE TRIGGER sin_escribir BEFORE UPDATE ON correo_cuenta BEGIN SELECT RAISE(ABORT, 'limite'); END").run();
    try {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect((await pedirCon(REAL, "/correo/mensajes?seccion=avisos")).status).toBe(200);
    } finally {
      await env.DB.prepare("DROP TRIGGER sin_escribir").run();
    }
  });

  it("si Gmail falla responde 502", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) =>
      String(u).includes("/messages") ? new Response("{}", { status: 500 }) : fetchSimulado(String(u), init as RequestInit));
    await conectar(REAL);
    expect((await pedirCon(REAL, "/correo/mensajes?seccion=avisos")).status).toBe(502);
  });
});

describe("leer un correo (parte 2)", () => {
  it("cuerpo: prefiere el HTML que no es adjunto; decodifica su charset; limpia scripts y detecta imágenes", () => {
    const b = (t: string) => btoa(t).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const payload = {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/html", filename: "adjunto.html", body: { data: b("<p>no</p>") } },
        { mimeType: "multipart/alternative", parts: [
          { mimeType: "text/plain", body: { data: b("texto") } },
          { mimeType: "text/html", headers: [{ name: "Content-Type", value: 'text/html; charset="ISO-8859-1"' }], body: { data: b("<p>Se\xf1or</p>") } },
        ] },
      ],
    };
    const c = cuerpoDe(payload);
    expect(c?.tipo).toBe("html");
    expect(c?.charset).toBe("iso-8859-1");
    expect(decodificar(c?.parte.body?.data as string, c?.charset as string)).toBe("<p>Señor</p>");
    expect(limpiarHtml('<p>a</p><script>x()</script><meta http-equiv="refresh" content="0;url=https://x"><base href="https://x"><iframe src="https://x">')).toBe("<p>a</p>");
    expect(tieneImagenesRemotas('<img src="https://x/a.png">')).toBe(true);
    expect(tieneImagenesRemotas('<div style="background:url(//x/a.png)">')).toBe(true);
    expect(tieneImagenesRemotas('<img src="data:image/png;base64,AA">')).toBe(false);
    expect(cspCorreo("https://app", false)).toContain("img-src data: cid:;");
    expect(cspCorreo("https://app", true)).toContain("img-src data: cid: https: http:");
    expect(cspCorreo("https://app", true)).toContain("frame-ancestors https://app");
    expect(cspCorreo("https://app", true)).not.toContain("script-src");
  });

  it("detalle con adjuntos e imágenes; la página firmada no deja correr scripts y bloquea imágenes hasta pedirlas", async () => {
    await conectar(SIMULADO);
    const r = await pedirCon(SIMULADO, "/correo/mensajes/s01");
    expect(r.status).toBe(200);
    const d = (await r.json()) as Record<string, unknown> & { ver: string };
    expect(d).toMatchObject({
      id: "s01", hilo: "h-s01", asunto: "Estado de cuenta de noviembre", para: "alejandro@ejemplo.com", no_leido: true,
      en_recibidos: true, html: true, imagenes_remotas: true, adjuntos: [{ nombre: "Estado_de_cuenta.pdf", tamano: 48213 }],
    });
    expect(d.ver).toMatch(/^\/correo\/ver\/s01\?f=/);
    // Leerlo no lo marca como leído.
    expect(((await (await pedirCon(SIMULADO, "/correo/mensajes/s01")).json()) as { no_leido: boolean }).no_leido).toBe(true);
    auth = {};
    const pagina = await pedirCon(SIMULADO, d.ver);
    expect(pagina.status).toBe(200);
    const csp = pagina.headers.get("Content-Security-Policy") as string;
    expect(csp).toContain("img-src data: cid:;");
    expect(csp).toContain("sandbox");
    expect(pagina.headers.get("Cache-Control")).toBe("private, no-store");
    const html = await pagina.text();
    expect(html).toContain("Ver detalle");
    expect(html).toContain('<base target="_blank">');
    expect(html).not.toContain("<script>");
    const conImagenes = await pedirCon(SIMULADO, `${d.ver}&imagenes=1`);
    expect(conImagenes.headers.get("Content-Security-Policy")).toContain("https: http:");
  });

  it("un correo de solo texto va escapado; firma ajena, vencida o de otro correo no sirve", async () => {
    await conectar(SIMULADO);
    const d = (await (await pedirCon(SIMULADO, "/correo/mensajes/s02")).json()) as { ver: string; html: boolean };
    expect(d.html).toBe(false);
    const html = await (await pedirCon(SIMULADO, d.ver)).text();
    expect(html).toContain('<pre class="texto">Hola:');
    expect(html).toContain("revises &amp; confirmes");
    const firma = new URL(`https://x${d.ver}`).searchParams.get("f") as string;
    expect((await pedirCon(SIMULADO, `/correo/ver/s01?f=${encodeURIComponent(firma)}`)).status).toBe(403);
    expect((await pedirCon(SIMULADO, `/correo/ver/s02?f=${encodeURIComponent(firma.replace(/^\d+/, "1"))}`)).status).toBe(403);
    expect((await pedirCon(SIMULADO, "/correo/ver/s02?f=basura")).status).toBe(403);
    expect((await pedirCon(SIMULADO, "/correo/mensajes/no*valido")).status).toBe(400);
    expect((await pedirCon(SIMULADO, "/correo/mensajes/zzz")).status).toBe(502);
  });

  it("leído, pendiente y archivar (con deshacer) cambian Gmail", async () => {
    await conectar(SIMULADO);
    await pedirCon(SIMULADO, "/correo/trabajo", json({ dominios: ["hycite.com"], remitentes: [{ nombre: "Oficina", correo: "oficina@ejemplo.com" }] }));
    const patch = (hilo: string, cuerpo: unknown) =>
      pedirCon(SIMULADO, `/correo/hilos/${hilo}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
    const ver = async (id: string) => (await (await pedirCon(SIMULADO, `/correo/mensajes/${id}`)).json()) as { no_leido: boolean; estrella: boolean; en_recibidos: boolean };
    expect((await patch("h-s01", { leido: true })).status).toBe(200);
    expect((await ver("s01")).no_leido).toBe(false);
    expect((await patch("h-s01", { leido: false })).status).toBe(200);
    expect((await ver("s01")).no_leido).toBe(true);
    expect((await patch("h-s01", { estrella: true, mensaje: "s01" })).status).toBe(200);
    expect((await ver("s01")).estrella).toBe(true);
    expect((await patch("h-s01", { estrella: false })).status).toBe(200);
    expect((await ver("s01")).estrella).toBe(false);
    expect((await patch("h-s01", { recibidos: false })).status).toBe(200);
    const lista = async () => ((await (await pedirCon(SIMULADO, "/correo/mensajes?seccion=trabajo")).json()) as { mensajes: { id: string }[] }).mensajes.map((m) => m.id);
    expect(await lista()).toEqual(["s02"]);
    expect((await patch("h-s01", { recibidos: true })).status).toBe(200);
    expect(await lista()).toEqual(["s01", "s02"]);
  });

  it("valida el cambio y responde 404 si la conversación ya no existe", async () => {
    await conectar(SIMULADO);
    const patch = (hilo: string, cuerpo: unknown) =>
      pedirCon(SIMULADO, `/correo/hilos/${hilo}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
    for (const malo of [{}, { leido: "si" }, { estrella: true }, { estrella: true, mensaje: "a b" }, { borrar: true }]) {
      expect((await patch("h-s01", malo)).status).toBe(400);
    }
    expect((await patch("h-zzz", { leido: true })).status).toBe(404);
    auth = {};
    expect((await patch("h-s01", { leido: true })).status).toBe(401);
  });
});

describe("varias conversaciones a la vez (parte 3)", () => {
  const lote = (cuerpo: unknown) =>
    pedirCon(SIMULADO, "/correo/lote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });
  const ids = async (seccion: string) =>
    ((await (await pedirCon(SIMULADO, `/correo/mensajes?seccion=${seccion}&dias=30`)).json()) as { mensajes: { id: string }[] }).mensajes.map((m) => m.id);

  it("archivar en bloque y deshacer", async () => {
    await conectar(SIMULADO);
    expect(await ids("publicidad")).toEqual(["s05", "s03", "s08", "s12"]);
    const r = await lote({ hilos: ["h-s05", "h-s03"], accion: "archivar" });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, hechos: ["h-s05", "h-s03"], fallidos: [] });
    expect(await ids("publicidad")).toEqual(["s08", "s12"]);
    expect((await lote({ hilos: ["h-s05", "h-s03"], accion: "recibidos" })).status).toBe(200);
    expect(await ids("publicidad")).toEqual(["s05", "s03", "s08", "s12"]);
  });

  it("papelera en bloque y deshacer (regresa a Recibidos); una que ya no existe no frena las demás", async () => {
    await conectar(SIMULADO);
    const r = await lote({ hilos: ["h-s06", "h-zzz", "h-s07", "h-s06"], accion: "papelera" });
    expect(await r.json()).toEqual({ ok: true, hechos: ["h-s06", "h-s07"], fallidos: ["h-zzz"] });
    expect(await ids("avisos")).toEqual(["s09", "s11"]);
    expect((await lote({ hilos: ["h-s06", "h-s07"], accion: "sacar_papelera" })).status).toBe(200);
    expect(await ids("avisos")).toEqual(["s06", "s09", "s07", "s11"]);
  });

  it("Darme de baja: el detalle dice si el correo trae List-Unsubscribe", async () => {
    await conectar(SIMULADO);
    expect(((await (await pedirCon(SIMULADO, "/correo/mensajes/s05")).json()) as { baja: boolean }).baja).toBe(true);
    expect(((await (await pedirCon(SIMULADO, "/correo/mensajes/s02")).json()) as { baja: boolean }).baja).toBe(false);
  });

  it("valida el lote, pide sesión y responde 409 sin Gmail", async () => {
    for (const malo of [{}, { hilos: ["h-s05"], accion: "borrar" }, { hilos: [], accion: "archivar" }, { hilos: ["a b"], accion: "archivar" },
      { hilos: Array.from({ length: 21 }, (_, i) => `h-${i}`), accion: "archivar" }]) {
      expect((await lote(malo)).status).toBe(400);
    }
    expect((await lote({ hilos: ["h-s05"], accion: "archivar" })).status).toBe(409);
    auth = {};
    expect((await lote({ hilos: ["h-s05"], accion: "archivar" })).status).toBe(401);
  });

  it("si Gmail falla en todas, 502; si rechaza el permiso, 409", async () => {
    let estado = 500;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (u, init) =>
      String(u).includes("/threads/") ? new Response("{}", { status: estado }) : fetchSimulado(String(u), init as RequestInit));
    await conectar(REAL);
    const pedir = (accion: string) =>
      pedirCon(REAL, "/correo/lote", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hilos: ["h-s01", "h-s02"], accion }) });
    expect((await pedir("papelera")).status).toBe(502);
    estado = 401;
    expect((await pedir("archivar")).status).toBe(409);
  });
});

describe("responder (parte 4)", () => {
  const cabeceras = (h: Record<string, string>) => (n: string) => h[n] ?? "";
  const decodificar = (raw: string) => {
    const bin = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  };
  const cuerpoDe = (mime: string) => {
    const b = mime.split("\r\n\r\n")[1].replace(/\r\n/g, "");
    return new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0)));
  };

  it("a quién va: Reply-To o remitente; a todos agrega Para y Cc; nunca a la propia cuenta", () => {
    const yo = "yo@ejemplo.com";
    const original = cabeceras({ from: '"Ana" <Ana@x.com>', to: "Yo <yo@ejemplo.com>, Beto <beto@x.com>", cc: "carla@y.com, ana@x.com" });
    expect(destinatarios(original, yo, false)).toEqual({ para: ["ana@x.com"], cc: [] });
    expect(destinatarios(original, yo, true)).toEqual({ para: ["ana@x.com"], cc: ["beto@x.com", "carla@y.com"] });
    expect(destinatarios(cabeceras({ from: "boletin@x.com", "reply-to": "respuestas@x.com" }), yo, false).para).toEqual(["respuestas@x.com"]);
    expect(destinatarios(cabeceras({ from: "boletin@x.com", "reply-to": "respuestas@x.com", to: "yo@ejemplo.com" }), yo, true).cc).toEqual([]);
    // Lo mandó Alejandro: a todos agrega a los demás, no a sí mismo.
    expect(destinatarios(cabeceras({ from: "yo@ejemplo.com", to: "beto@x.com, carla@y.com" }), yo, true)).toEqual({ para: ["beto@x.com", "carla@y.com"], cc: [] });
    // Un correo que mandó Alejandro: la respuesta va a los de Para.
    expect(destinatarios(cabeceras({ from: "yo@ejemplo.com", to: "beto@x.com" }), yo, false).para).toEqual(["beto@x.com"]);
    expect(direcciones('"Pérez, Juan" <juan@x.com>, otro@y.mx')).toEqual(["juan@x.com", "otro@y.mx"]);
  });

  it("asunto Re: sin repetir ni saltos de línea; MIME con acentos, conversación y sin inyección de encabezados", () => {
    expect(asuntoRespuesta("Pedido")).toBe("Re: Pedido");
    expect(asuntoRespuesta("RE: Pedido")).toBe("RE: Pedido");
    expect(asuntoRespuesta("Hola\r\nBcc: malo@x.com")).toBe("Re: Hola Bcc: malo@x.com");
    const mime = decodificar(mimeRespuesta({
      de: "yo@ejemplo.com", para: ["ana@x.com"], cc: ["beto@x.com"], asunto: "Re: Depósitos",
      enRespuestaA: "<abc@x.com>", referencias: "<uno@x.com> basura", texto: "Hola Ana:\nRecibido, gracias.\n— Alejandro",
    }));
    expect(mime).toContain("From: yo@ejemplo.com\r\nTo: ana@x.com\r\nCc: beto@x.com\r\n");
    expect(mime).toContain("Subject: =?UTF-8?B?");
    expect(mime).toContain("In-Reply-To: <abc@x.com>\r\nReferences: <uno@x.com> <abc@x.com>\r\n");
    expect(mime).not.toMatch(/^Bcc:/m);
    expect(cuerpoDe(mime)).toBe("Hola Ana:\r\nRecibido, gracias.\r\n— Alejandro");
  });

  it("el detalle dice a quién iría la respuesta", async () => {
    await conectar(SIMULADO);
    const d = (await (await pedirCon(SIMULADO, "/correo/mensajes/s01")).json()) as { respuesta: unknown };
    expect(d.respuesta).toEqual({ asunto: "Re: Estado de cuenta de noviembre", para: ["avisos@hycite.com"], cc_todos: ["contabilidad@ejemplo.com"] });
    const promo = (await (await pedirCon(SIMULADO, "/correo/mensajes/s05")).json()) as { respuesta: { para: string[] } };
    expect(promo.respuesta.para).toEqual(["respuestas@tienda.ejemplo"]);
  });

  const enviar = (cuerpo: unknown) =>
    pedirCon(SIMULADO, "/correo/responder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) });

  it("envía en la conversación solo a los destinatarios que se vieron", async () => {
    await conectar(SIMULADO);
    const r = await enviar({ id: "s01", texto: "Recibido, gracias.", todos: true, para: ["avisos@hycite.com"], cc: ["contabilidad@ejemplo.com"] });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, para: ["avisos@hycite.com"], cc: ["contabilidad@ejemplo.com"], asunto: "Re: Estado de cuenta de noviembre", leido: true });
    expect(enviadosSimulados()).toHaveLength(1);
    const { raw, threadId } = enviadosSimulados()[0];
    expect(threadId).toBe("h-s01");
    const mime = decodificar(raw);
    expect(mime).toContain("From: alejandro@ejemplo.com\r\nTo: avisos@hycite.com\r\nCc: contabilidad@ejemplo.com\r\n");
    expect(mime).toContain("In-Reply-To: <s01@simulado.ejemplo>");
    expect(cuerpoDe(mime)).toBe("Recibido, gracias.");
  });

  it("al responder, la conversación queda leída en Gmail", async () => {
    await conectar(SIMULADO);
    const antes = (await (await pedirCon(SIMULADO, "/correo/mensajes/s01")).json()) as { no_leido: boolean };
    expect(antes.no_leido).toBe(true);
    const r = await enviar({ id: "s01", texto: "Recibido.", para: ["avisos@hycite.com"], cc: [] });
    expect(((await r.json()) as { leido: boolean }).leido).toBe(true);
    const despues = (await (await pedirCon(SIMULADO, "/correo/mensajes/s01")).json()) as { no_leido: boolean };
    expect(despues.no_leido).toBe(false);
  });

  it("no envía si los destinatarios no son los que se vieron, ni sin texto, ni sin sesión o sin Gmail", async () => {
    expect((await enviar({ id: "s01", texto: "Hola", para: ["avisos@hycite.com"] })).status).toBe(409); // sin Gmail
    await conectar(SIMULADO);
    expect((await enviar({ id: "s01", texto: "Hola", para: ["otro@x.com"] })).status).toBe(409);
    expect((await enviar({ id: "s01", texto: "Hola", todos: false, para: ["avisos@hycite.com"], cc: ["contabilidad@ejemplo.com"] })).status).toBe(409);
    for (const malo of [{ id: "s01", texto: "  ", para: ["avisos@hycite.com"] }, { id: "s01", texto: "x".repeat(20_001), para: ["avisos@hycite.com"] },
      { id: "a b", texto: "Hola", para: [] }, { id: "s01", texto: "Hola", para: "avisos@hycite.com" }, { id: "s01", texto: "Hola", todos: "sí", para: [] }]) {
      expect((await enviar(malo)).status).toBe(400);
    }
    expect((await enviar({ id: "zzz", texto: "Hola", para: ["a@x.com"] })).status).toBe(404);
    auth = {};
    expect((await enviar({ id: "s01", texto: "Hola", para: ["avisos@hycite.com"] })).status).toBe(401);
    expect(enviadosSimulados()).toHaveLength(0);
  });
});
