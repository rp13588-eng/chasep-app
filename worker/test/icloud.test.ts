// Correo › iCloud (13-dic-2026): cliente IMAP y lectura del Recibidos contra el servidor simulado.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ErrorIcloud, NoExisteIcloud, SinIcloud, VALIDEZ_FAMILIA_SIMULADA, VALIDEZ_SIMULADA, buzonesQueSeLeen, correoIcloud,
  icloudConfigurado, leer, listar, marcarLeido, marcasIcloudSimuladas, paginaDe, recientes, reiniciarIcloudSimulado, usarTransporte,
} from "../src/icloud";
import { revisarImportantesIcloud } from "../src/importantes";
import { firmaVer } from "../src/gmail";
import { app } from "../src/index";
import { sesionDePrueba } from "./ayudas";
import { buzonesDeLista, datosDeFetch, entreComillas, fechaImap, isoDeInternal, uidsDeBusqueda, type Transporte } from "../src/imap";

const E = { ...env, ICLOUD_SIMULADO: "1" } as Cloudflare.Env;
const AHORA = Date.parse("2026-12-13T12:00:00Z");
const id = (uid: number) => `ic-${VALIDEZ_SIMULADA}-${uid}`;
// La carpeta "Familia" del servidor simulado: "Familia" en hex.
const FAMILIA = `ic-x${[..."Familia"].map((c) => c.charCodeAt(0).toString(16)).join("")}-${VALIDEZ_FAMILIA_SIMULADA}-7`;

beforeEach(() => reiniciarIcloudSimulado(AHORA));
afterEach(() => usarTransporte(null));

describe("imap", () => {
  it("lee literales, listas y secciones de un FETCH", () => {
    const cab = new TextEncoder().encode("From: A <a@x.example>\r\nSubject: Hola\r\n\r\n");
    const [d] = datosDeFetch([{
      texto: '* 3 FETCH (UID 45 FLAGS (\\Seen \\Flagged) INTERNALDATE "12-Dec-2026 10:05:00 -0600" RFC822.SIZE 99 BODY[HEADER.FIELDS (FROM SUBJECT)] \u00000\u0000)',
      literales: [cab],
    }]);
    expect(d.uid).toBe(45);
    expect(d.flags).toEqual(["\\Seen", "\\Flagged"]);
    expect(d.tamano).toBe(99);
    expect(new TextDecoder().decode(d.cuerpos.get("BODY[HEADER.FIELDS (FROM SUBJECT)]"))).toContain("Subject: Hola");
    expect(isoDeInternal(d.fecha)).toBe("2026-12-12T16:05:00.000Z");
    expect(uidsDeBusqueda([{ texto: "* SEARCH 4 8 15", literales: [] }])).toEqual([4, 8, 15]);
    expect(fechaImap(Date.parse("2026-12-06T23:00:00Z"))).toBe("6-Dec-2026");
    expect(entreComillas('a"b\\c')).toBe('"a\\"b\\\\c"');
    expect(() => entreComillas("a\r\nb")).toThrow();
  });
});

describe("icloud", () => {
  it("sin secretos no está configurado; el correo sale del secreto", () => {
    expect(icloudConfigurado({ ...env } as Cloudflare.Env)).toBe(false);
    expect(icloudConfigurado({ ...env, ICLOUD_USUARIO: "x@icloud.example", ICLOUD_CLAVE_APP: "abcd-efgh" } as Cloudflare.Env)).toBe(true);
    expect(correoIcloud({ ...env, ICLOUD_USUARIO: " x@icloud.example " } as Cloudflare.Env)).toBe("x@icloud.example");
  });

  it("lista del más nuevo al más viejo, con remitente y asunto decodificados", async () => {
    const r = await listar(E, { dias: 7, noLeidos: false, pagina: null, ahoraMs: AHORA });
    // Todas las carpetas menos Enviados y Papelera; 101 es de hace 8 días.
    expect(r.mensajes.map((m) => m.id)).toEqual([id(104), FAMILIA, id(103), id(102)]);
    expect(r.mensajes[1]).toMatchObject({ de: { nombre: "Mamá" }, no_leido: true });
    expect(r.mensajes[3]).toMatchObject({ de: { nombre: "Banco Ejemplo", correo: "alertas@banco.example" }, asunto: "Cargo por autorizar: $4,500", no_leido: true });
    expect(r.mensajes[2].no_leido).toBe(false);
    expect(r.siguiente).toBeNull();
    const noLeidos = await listar(E, { dias: 30, noLeidos: true, pagina: null, ahoraMs: AHORA });
    expect(noLeidos.mensajes.map((m) => m.id)).toEqual([id(104), FAMILIA, id(102)]);
  });

  it("solo lee las carpetas de correo recibido; el cursor sigue con los más viejos", async () => {
    const lista = buzonesDeLista([
      { texto: '* LIST (\\HasNoChildren) "/" "INBOX"', literales: [] },
      { texto: '* LIST (\\HasNoChildren \\Sent) "/" "Sent Messages"', literales: [] },
      { texto: '* LIST (\\HasNoChildren) "/" "Deleted Messages"', literales: [] },
      { texto: '* LIST (\\HasNoChildren \\Junk) "/" Junk', literales: [] },
      { texto: '* LIST (\\HasNoChildren) "/" "Archive"', literales: [] },
      { texto: '* LIST (\\HasNoChildren) "/" "Blocked"', literales: [] },
      { texto: '* LIST (\\Noselect \\HasChildren) "/" "Clientes"', literales: [] },
      { texto: '* LIST (\\HasNoChildren) "/" "Clientes/Norte"', literales: [] },
    ]);
    expect(buzonesQueSeLeen(lista)).toEqual(["INBOX", "Archive", "Clientes/Norte"]);
    const primera = await listar(E, { dias: 7, noLeidos: false, pagina: null, ahoraMs: AHORA });
    const fam = primera.mensajes[1];
    const cursor = `${Date.parse(fam.fecha)}_${fam.id}`;
    const resto = await listar(E, { dias: 7, noLeidos: false, pagina: cursor, ahoraMs: AHORA });
    expect(resto.mensajes.map((m) => m.id)).toEqual([id(103), id(102)]);
  });

  it("un correo de otra carpeta se lee y se marca en su carpeta", async () => {
    const d = await leer(E, FAMILIA);
    expect(d).toMatchObject({ asunto: "¿Vienes a comer el domingo?", en_recibidos: false, no_leido: true });
    expect(await paginaDe(E, FAMILIA)).toContain("vienes a comer");
    await marcarLeido(E, FAMILIA, true);
    expect((await leer(E, FAMILIA)).no_leido).toBe(false);
    await expect(leer(E, `ic-x${"4f747261"}-${VALIDEZ_FAMILIA_SIMULADA}-7`)).rejects.toBeInstanceOf(NoExisteIcloud);
  });

  it("lee un correo sin marcarlo leído, con adjuntos e imágenes remotas", async () => {
    const d = await leer(E, id(103));
    expect(d.adjuntos).toEqual([{ nombre: "foto.jpg", tamano: expect.any(Number) }]);
    expect(d.respuesta.para).toEqual([]);
    const b = await leer(E, id(102));
    expect(b).toMatchObject({ html: true, imagenes_remotas: true, no_leido: true });
    expect(b.message_id).toMatch(/@simulado$/);
    expect((await leer(E, id(104))).baja).toBe(true);
    expect(await paginaDe(E, id(102))).toContain("cargo por autorizar");
    expect((await listar(E, { dias: 7, noLeidos: true, pagina: null, ahoraMs: AHORA })).mensajes.map((m) => m.id)).toContain(id(102));
  });

  it("marca leído y no leído; un id de otro buzón ya no existe", async () => {
    await marcarLeido(E, id(102), true);
    expect((await leer(E, id(102))).no_leido).toBe(false);
    await marcarLeido(E, id(102), false);
    expect((await leer(E, id(102))).no_leido).toBe(true);
    await expect(marcarLeido(E, "ic-1-102", true)).rejects.toBeInstanceOf(NoExisteIcloud);
    await expect(marcarLeido(E, id(999), true)).rejects.toBeInstanceOf(NoExisteIcloud);
    await expect(leer(E, id(999))).rejects.toBeInstanceOf(NoExisteIcloud);
  });

  it("respondido = leído: no sale como no leído y el cron le pone \\Seen en iCloud", async () => {
    marcasIcloudSimuladas("INBOX", 102, "\\Answered"); // Alejandro lo respondió en Mail
    expect((await leer(E, id(102))).no_leido).toBe(false);
    expect((await listar(E, { dias: 30, noLeidos: true, pagina: null, ahoraMs: AHORA })).mensajes.map((m) => m.id)).not.toContain(id(102));
    expect(marcasIcloudSimuladas("INBOX", 102)).not.toContain("\\Seen");
    await recientes(E, async () => new Set(), { ahoraMs: AHORA });
    expect(marcasIcloudSimuladas("INBOX", 102)).toContain("\\Seen");
    expect(marcasIcloudSimuladas("INBOX", 104)).not.toContain("\\Seen"); // sin responder: sigue sin leer
  });

  it("recientes: solo las últimas 24 h que falten, con su texto", async () => {
    const r = await recientes(E, async (ids) => new Set(ids.filter((x) => x !== id(104))), { ahoraMs: AHORA });
    expect(r.map((x) => x.m.id)).toEqual([id(103), FAMILIA]); // 102 es de hace 30 h; 104 ya estaba clasificado
    expect(r[0].texto).toContain("fotos del domingo");
  });

  it("LOGIN rechazado → SinIcloud; conexión cortada → ErrorIcloud", async () => {
    const guion = (respuestas: string[]): Transporte => {
      const salida = respuestas.map((x) => new TextEncoder().encode(x));
      return { leer: async () => salida.shift() ?? null, escribir: async () => {}, cerrar: async () => {} };
    };
    usarTransporte(() => guion(["* OK hola\r\n", "c1 NO [AUTHENTICATIONFAILED] Invalid credentials\r\n"]));
    await expect(listar(E, { dias: 7, noLeidos: false, pagina: null })).rejects.toBeInstanceOf(SinIcloud);
    usarTransporte(() => guion(["* OK hola\r\n"]));
    await expect(listar(E, { dias: 7, noLeidos: false, pagina: null })).rejects.toBeInstanceOf(ErrorIcloud);
    await expect(listar({ ...env } as Cloudflare.Env, { dias: 7, noLeidos: false, pagina: null })).rejects.toBeInstanceOf(SinIcloud);
  });
});

describe("rutas de iCloud", () => {
  const R = { ...env, CORREO_SIMULADO: "1", CLAUDE_SIMULADO: "1" } as Cloudflare.Env;
  let auth: Record<string, string>;
  const pedir = (ruta: string, init: RequestInit = {}) =>
    Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: { ...auth, ...(init.headers ?? {}) } }, R));

  beforeEach(async () => {
    reiniciarIcloudSimulado(Date.now());
    await env.DB.prepare("DELETE FROM correo_importancia").run();
    auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  });

  it("un correo de otra carpeta abre, y el id de una carpeta de nombre largo vale en la página del cuerpo", async () => {
    const r = await pedir(`/correo/icloud/mensajes/${FAMILIA}`);
    expect(r.status).toBe(200);
    expect((await pedir(((await r.json()) as { ver: string }).ver)).status).toBe(200);
    // La carpeta no existe en el simulado: 404 (se buscó en iCloud), no 403 (id rechazado).
    const largo = `ic-x${[..."Recibos y facturas"].map((c) => c.charCodeAt(0).toString(16)).join("")}-1700000009-12345`;
    expect((await pedir(`/correo/ver/${largo}?f=${encodeURIComponent(await firmaVer(R, largo))}`)).status).toBe(404);
    // "¿Es importante?" también lo acepta: 404 porque no está clasificado, no 400.
    expect((await pedir(`/correo/importantes/${largo}`, { method: "PATCH", body: JSON.stringify({ opinion: "no" }) })).status).toBe(404);
  });

  it("estado, lista, lector con su página y marcar leído", async () => {
    expect(await (await pedir("/correo/icloud/estado")).json()).toEqual({ configurado: true, correo: "alejandro@icloud.simulado", desde_mac: false });
    const lista = (await (await pedir("/correo/icloud/mensajes?dias=7")).json()) as { mensajes: { id: string }[] };
    expect(lista.mensajes.map((m) => m.id)).toEqual([id(104), FAMILIA, id(103), id(102)]);
    const d = (await (await pedir(`/correo/icloud/mensajes/${id(102)}`)).json()) as { ver: string; importancia: unknown; no_leido: boolean };
    expect(d.no_leido).toBe(true);
    expect(d.importancia).toBeNull();
    const pagina = await pedir(d.ver);
    expect(pagina.status).toBe(200);
    expect(await pagina.text()).toContain("cargo por autorizar");
    expect((await pedir(`/correo/icloud/mensajes/${id(102)}`, { method: "PATCH", body: JSON.stringify({ leido: true }) })).status).toBe(200);
    expect(((await (await pedir(`/correo/icloud/mensajes/${id(102)}`)).json()) as { no_leido: boolean }).no_leido).toBe(false);
  });

  it("valida, da 404 si ya no existe y 401 sin sesión", async () => {
    expect((await pedir("/correo/icloud/mensajes?dias=3")).status).toBe(400);
    expect((await pedir("/correo/icloud/mensajes?pagina=abc")).status).toBe(400);
    expect((await pedir("/correo/icloud/mensajes/123")).status).toBe(400);
    expect((await pedir(`/correo/icloud/mensajes/${id(102)}`, { method: "PATCH", body: JSON.stringify({ leido: "si" }) })).status).toBe(400);
    expect((await pedir(`/correo/icloud/mensajes/${id(999)}`)).status).toBe(404);
    auth = {};
    expect((await pedir("/correo/icloud/estado")).status).toBe(401);
  });

  it("sin secretos: 409 y estado sin configurar", async () => {
    const sin = (ruta: string) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, { headers: auth }, env));
    expect(await (await sin("/correo/icloud/estado")).json()).toEqual({ configurado: false, correo: null, desde_mac: false });
    expect((await sin("/correo/icloud/mensajes")).status).toBe(409);
  });

  it("Importantes: el cron clasifica iCloud (la primera vuelta no avisa) y la lista separa las cuentas", async () => {
    const ahora = Date.now();
    reiniciarIcloudSimulado(ahora - 3 * 3_600_000 + 29 * 3_600_000); // corre las fechas: 102 queda dentro de las 24 h
    const marcados = await revisarImportantesIcloud(R, ahora);
    expect(marcados).toEqual([id(102)]);
    const filas = (await env.DB.prepare("SELECT mensaje, importante, avisado FROM correo_importancia ORDER BY mensaje").all()).results;
    expect(filas.every((f) => String(f.mensaje).startsWith("ic-") && f.avisado === "inicial")).toBe(true);
    const icl = (await (await pedir("/correo/importantes?dias=7&cuenta=icloud")).json()) as { mensajes: { id: string }[] };
    expect(icl.mensajes.map((m) => m.id)).toEqual([id(102)]);
    const gm = (await (await pedir("/correo/importantes?dias=7")).json()) as { mensajes: unknown[] };
    expect(gm.mensajes).toEqual([]);
    expect((await pedir("/correo/importantes?cuenta=otra")).status).toBe(400);
    // Si sigue sin leer lo dice iCloud en ese momento: bolita y "Solo no leídos".
    const conLeido = (await (await pedir("/correo/importantes?dias=7&cuenta=icloud")).json()) as { leidos_conocidos: boolean; mensajes: { id: string; no_leido: boolean }[] };
    expect(conLeido.leidos_conocidos).toBe(true);
    expect(conLeido.mensajes.every((m) => m.no_leido)).toBe(true);
    await pedir(`/correo/icloud/mensajes/${id(102)}`, { method: "PATCH", body: JSON.stringify({ leido: true }) });
    const ya = (await (await pedir("/correo/importantes?dias=7&cuenta=icloud")).json()) as { mensajes: { id: string; no_leido: boolean }[] };
    expect(ya.mensajes.find((m) => m.id === id(102))?.no_leido).toBe(false);
    const solo = (await (await pedir("/correo/importantes?dias=7&cuenta=icloud&no_leidos=1")).json()) as { mensajes: { id: string }[] };
    expect(solo.mensajes.map((m) => m.id)).not.toContain(id(102));
    expect(await revisarImportantesIcloud(R, ahora)).toEqual([]); // ya estaban
  });
});
