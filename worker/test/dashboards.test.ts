import { beforeAll, describe, expect, it } from "vitest";
import { ingestar, pedir, sesionDePrueba } from "./ayudas";
import { LINEA_DASHBOARD, LINKS, linkDe, pieConDashboard } from "../src/dashboards";
import type { DetalleCard } from "../src/tipos";

const BASE = "https://rp13588-eng.github.io/";
const COMPRAS = `${BASE}reportes-chasep/`;
const linea = (link: string) => `${LINEA_DASHBOARD}${link}`;

describe("pieConDashboard", () => {
  it("agrega la línea al final, tras una línea en blanco", () => {
    expect(pieConDashboard("📊 Corte de compras", COMPRAS)).toBe(`📊 Corte de compras\n\n${linea(COMPRAS)}`);
  });

  it("un pie vacío queda solo con la línea", () => {
    expect(pieConDashboard("", COMPRAS)).toBe(linea(COMPRAS));
  });

  it("no la repite si el pie ya la trae", () => {
    const pie = `Corte\n\n${linea(COMPRAS)}`;
    expect(pieConDashboard(pie, COMPRAS)).toBe(pie);
  });

  it("cambia la línea vieja con el mismo link, aunque cambie la / final o lleve puntuación", () => {
    expect(pieConDashboard(`Corte\n🔎 Dashboard: ${COMPRAS}`, COMPRAS)).toBe(`Corte\n\n${linea(COMPRAS)}`);
    expect(pieConDashboard(`Corte\nVer: ${COMPRAS.slice(0, -1)}.`, COMPRAS)).toBe(`Corte\n\n${linea(COMPRAS)}`);
  });

  it("no quita un link distinto que empiece igual", () => {
    const otro = `${COMPRAS}p/smartick/`;
    expect(pieConDashboard(`Ver ${otro}`, COMPRAS)).toBe(`Ver ${otro}\n\n${linea(COMPRAS)}`);
  });

  it("sin link deja el pie igual", () => {
    expect(pieConDashboard("Corte", null)).toBe("Corte");
  });
});

describe("linkDe", () => {
  it("el link de la tarjeta manda", () => {
    expect(linkDe("compras", "https://ejemplo.test/x")).toEqual({ link: "https://ejemplo.test/x", enPie: true });
  });

  it("sin link, el del tipo", () => {
    expect(linkDe("compras", null)).toEqual({ link: COMPRAS, enPie: true });
    expect(linkDe("smartick", null)).toEqual({ link: `${BASE}reportes-chasep/p/smartick/`, enPie: true });
  });

  it("TMR lleva el botón pero no la línea", () => {
    for (const t of ["tmr_flyer", "tmr_recordatorio", "tmr_resumen", "tmr_ponentes"]) {
      expect(linkDe(t, null)).toEqual({ link: `${BASE}reportes-chasep/p/mentors-room/`, enPie: false });
    }
  });

  it("un link con la vista después del # (un corte de Compras que no es el que abre) se conserva tal cual", () => {
    const corte = `${COMPRAS}#per=data%2Fcompras%2F2026-12.json`;
    expect(linkDe("compras", corte)).toEqual({ link: corte, enPie: true });
    expect(pieConDashboard("📊 Corte de compras\n📄 PDF del corte", corte)).toBe(`📊 Corte de compras\n📄 PDF del corte\n\n${linea(corte)}`);
    // El link general escrito en el pie no es el mismo que el del corte: no se quita.
    expect(pieConDashboard(`Ver ${COMPRAS}`, corte)).toBe(`Ver ${COMPRAS}\n\n${linea(corte)}`);
  });

  it("budget, quincena, kof y los demás van sin link", () => {
    for (const t of ["budget", "quincena", "kof", "avisos", "otros", "invitaciones", "no-existe"]) {
      expect(linkDe(t, null)).toEqual({ link: null, enPie: false });
    }
  });

  it("todos los links son de la base y terminan en /", () => {
    for (const { link } of Object.values(LINKS)) expect(link).toMatch(/^https:\/\/rp13588-eng\.github\.io\/.+\/$/);
  });
});

describe("GET /cards/:id con dashboard", () => {
  let token: string;
  beforeAll(async () => {
    token = await sesionDePrueba();
  });
  const detalle = async (id: string) =>
    (await (await pedir(`/cards/${id}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as DetalleCard;
  const nueva = async (e: Parameters<typeof ingestar>[0]) => {
    const id = `dash-${crypto.randomUUID()}`;
    expect((await ingestar({ id, ...e })).status).toBe(201);
    return id;
  };

  it("una tarjeta de compras sin link toma la del tipo y la agrega al pie", async () => {
    const d = await detalle(await nueva({ tipo: "compras", pie: "📊 Corte de compras" }));
    expect(d.link).toBe(COMPRAS);
    expect(d.pie).toBe(`📊 Corte de compras\n\n${linea(COMPRAS)}`);
  });

  it("un link propio manda", async () => {
    const propio = `${COMPRAS}?corte=2026-12-07`;
    const d = await detalle(await nueva({ tipo: "compras", pie: "Corte", link: propio }));
    expect(d.link).toBe(propio);
    expect(d.pie).toBe(`Corte\n\n${linea(propio)}`);
  });

  it("un pie editado no se toca", async () => {
    const id = await nueva({ tipo: "compras", pie: "Corte" });
    const r = await pedir(`/cards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ pie: "Mi pie" }),
    });
    expect(r.status).toBe(200);
    const d = await detalle(id);
    expect(d.pie).toBe("Mi pie");
    expect(d.link).toBe(COMPRAS);
  });

  it("TMR trae el link sin la línea en el pie", async () => {
    const d = await detalle(await nueva({ tipo: "tmr_recordatorio", pie: "Recordatorio" }));
    expect(d.link).toBe(`${BASE}reportes-chasep/p/mentors-room/`);
    expect(d.pie).toBe("Recordatorio");
  });

  it("budget va sin link", async () => {
    const d = await detalle(await nueva({ tipo: "budget", pie: "📊 Corte" }));
    expect(d.link).toBeNull();
    expect(d.pie).toBe("📊 Corte");
  });
  it("sin link_boton el botón es el de siempre (null)", async () => {
    const d = await detalle(await nueva({ tipo: "compras", pie: "Corte" }));
    expect(d.link_boton).toBeNull();
  });
});

describe("link_boton (grabaciones de Zoom)", () => {
  let token: string;
  beforeAll(async () => {
    token = await sesionDePrueba();
  });
  const detalle = async (id: string) =>
    (await (await pedir(`/cards/${id}`, { headers: { Authorization: `Bearer ${token}` } })).json()) as DetalleCard;
  const GRABACION = "https://zoom.example/rec/share/abc";
  const PIE = `Conexión TMR · 08-dic\nGrabación: ${GRABACION}`;

  it("el tipo zoom no tiene destinos: queda \"Elegir al reenviar\", por reenviar", async () => {
    const id = `zoom-${crypto.randomUUID()}`;
    expect((await ingestar({ id, tipo: "zoom", destinos: [], pie: PIE, link: GRABACION, link_boton: "Ver grabación" })).status).toBe(201);
    const d = await detalle(id);
    expect(d.tipo).toBe("zoom");
    expect(d.estado).toBe("por_reenviar");
    expect(d.destinos.map((x) => x.destino)).toEqual(["Elegir al reenviar"]);
  });

  it("con link_boton: el texto llega al detalle y el pie no lleva la línea del dashboard", async () => {
    const id = `zoom-${crypto.randomUUID()}`;
    expect((await ingestar({ id, tipo: "zoom", pie: PIE, link: GRABACION, link_boton: "  Ver grabación " })).status).toBe(201);
    const d = await detalle(id);
    expect(d.link).toBe(GRABACION);
    expect(d.link_boton).toBe("Ver grabación");
    expect(d.pie).toBe(PIE);
  });

  it("sin link_boton, el mismo link sí lleva la línea del dashboard", async () => {
    const id = `zoom-${crypto.randomUUID()}`;
    expect((await ingestar({ id, tipo: "zoom", pie: "Conexión TMR", link: GRABACION })).status).toBe(201);
    const d = await detalle(id);
    expect(d.link_boton).toBeNull();
    expect(d.pie).toBe(`Conexión TMR\n\n${linea(GRABACION)}`);
  });

  it("un link_boton en blanco cuenta como que no viene", async () => {
    const id = `zoom-${crypto.randomUUID()}`;
    expect((await ingestar({ id, tipo: "zoom", pie: "Conexión TMR", link: GRABACION, link_boton: "   " })).status).toBe(201);
    expect((await detalle(id)).link_boton).toBeNull();
  });

  it("sin link no hay botón: link_boton sale null", async () => {
    const id = `zoom-${crypto.randomUUID()}`;
    expect((await ingestar({ id, tipo: "zoom", pie: "Conexión TMR", link_boton: "Ver grabación" })).status).toBe(201);
    const d = await detalle(id);
    expect(d.link).toBeNull();
    expect(d.link_boton).toBeNull();
  });

  it("al actualizar la tarjeta, el link_boton nuevo manda (y si ya no viene, se quita)", async () => {
    const id = `zoom-${crypto.randomUUID()}`;
    expect((await ingestar({ id, tipo: "zoom", pie: "Conexión TMR", link: GRABACION, link_boton: "Ver grabación" })).status).toBe(201);
    expect((await ingestar({ id, tipo: "zoom", pie: "Conexión TMR", link: GRABACION, link_boton: "Ver la sesión" })).status).toBe(200);
    expect((await detalle(id)).link_boton).toBe("Ver la sesión");
    expect((await ingestar({ id, tipo: "zoom", pie: "Conexión TMR", link: GRABACION })).status).toBe(200);
    expect((await detalle(id)).link_boton).toBeNull();
  });

  it("rechaza un link_boton que no es texto o pasa de 40 caracteres", async () => {
    for (const malo of [7, true, ["Ver"], "x".repeat(41)]) {
      const r = await ingestar({ id: `zoom-${crypto.randomUUID()}`, tipo: "zoom", link_boton: malo as unknown as string });
      expect(r.status).toBe(400);
      expect(((await r.json()) as { campo: string }).campo).toBe("link_boton");
    }
  });
});
