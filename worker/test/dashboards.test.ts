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
});
