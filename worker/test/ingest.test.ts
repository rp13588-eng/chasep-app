import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { conToken, ingestar, pedir, sesionDePrueba, subirArchivo } from "./ayudas";
import type { ArchivoIngest, EntradaIngest } from "../src/tipos";

type FilaCard = {
  id: string;
  tipo: string;
  titulo: string;
  fecha: string;
  generado: string;
  pie: string;
  pie_editado: number;
  texto_extra: string | null;
  link: string | null;
  kpi: string | null;
  confirmacion: number;
  estado: string;
  en_bandeja: number;
  visto_en: string | null;
  version_archivos: number;
  cambio_tras_reenvio: string | null;
  miniatura_sha: string | null;
  miniatura_token: string | null;
  importado: number;
  busqueda: string;
  creado: string;
  actualizado: string;
};
type FilaDestino = { destino: string; marcado_en: string | null; marcado_por: string | null };
type FilaArchivo = {
  nombre: string;
  sha256: string;
  mime: string;
  bytes: number;
  r2_key: string;
  token_url: string;
  orden: number;
};

const MARCA = "2026-12-03T15:00:00.000Z";

/** Sube un archivo de texto y devuelve su entrada para el payload. */
async function archivo(nombre: string, contenido: string, mime = "application/pdf"): Promise<ArchivoIngest> {
  const sha256 = await subirArchivo(contenido, mime);
  return { nombre, sha256, mime, bytes: new TextEncoder().encode(contenido).byteLength };
}

function card(id: string): Promise<FilaCard | null> {
  return env.DB.prepare("SELECT * FROM cards WHERE id = ?").bind(id).first<FilaCard>();
}

async function destinos(id: string): Promise<FilaDestino[]> {
  const r = await env.DB.prepare(
    "SELECT destino, marcado_en, marcado_por FROM card_destinos WHERE card_id = ? ORDER BY orden",
  )
    .bind(id)
    .all<FilaDestino>();
  return r.results;
}

async function archivos(id: string): Promise<FilaArchivo[]> {
  const r = await env.DB.prepare(
    "SELECT nombre, sha256, mime, bytes, r2_key, token_url, orden FROM card_archivos WHERE card_id = ? ORDER BY orden",
  )
    .bind(id)
    .all<FilaArchivo>();
  return r.results;
}

async function contar(tabla: "cards" | "card_archivos" | "card_destinos", id: string): Promise<number> {
  const columna = tabla === "cards" ? "id" : "card_id";
  const r = await env.DB.prepare(`SELECT count(*) AS n FROM ${tabla} WHERE ${columna} = ?`).bind(id).first<{ n: number }>();
  return r!.n;
}

describe("POST /ingest", () => {
  it("crea la tarjeta con destinos y pie de la config", async () => {
    const pdf = await archivo("Compras_HyCite_2026-12-02.pdf", "hycite del 2 de diciembre");
    const r = await ingestar({
      id: "hycite-2026-12-02",
      tipo: "hycite",
      titulo: "Reporte HyCite",
      archivos: [pdf],
      variables: { fecha: "2 dic 2026", link: "https://ejemplo.test/hycite" },
    });
    expect(r.status).toBe(201);
    expect(await r.json()).toEqual({ id: "hycite-2026-12-02", creada: true });

    const c = await card("hycite-2026-12-02");
    expect(c).toMatchObject({
      tipo: "hycite",
      estado: "por_reenviar",
      pie: "📄 *Reporte HyCite · Compras por año* · corte 2 dic 2026\n🔎 Dashboard: https://ejemplo.test/hycite",
      pie_editado: 0,
      en_bandeja: 1,
      visto_en: null,
      importado: 0,
    });
    expect(c!.creado).toBe(c!.actualizado);
    expect(await destinos("hycite-2026-12-02")).toEqual([
      { destino: "Reporte HyCite", marcado_en: null, marcado_por: null },
    ]);

    const [fila] = await archivos("hycite-2026-12-02");
    expect(fila).toMatchObject({
      nombre: "Compras_HyCite_2026-12-02.pdf",
      sha256: pdf.sha256,
      mime: "application/pdf",
      bytes: 25,
      r2_key: `archivos/${pdf.sha256}`,
      orden: 0,
    });
    expect(fila.token_url).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("busqueda lleva título, tipo, destinos, pie, texto aparte, KPI y nombres de archivo, plegados", async () => {
    const pdf = await archivo("Ópalo.pdf", "archivo para buscar");
    await ingestar({
      id: "buscable",
      tipo: "hycite",
      titulo: "Título Índigo",
      destinos: ["Grupo Ñandú"],
      pie: "Pie Ébano",
      texto_extra: "Texto Áspero",
      kpi: "KPI Único",
      archivos: [pdf],
    });
    const { busqueda } = (await card("buscable"))!;
    for (const parte of ["titulo indigo", "reporte hycite", "grupo nandu", "pie ebano", "texto aspero", "kpi unico", "opalo.pdf"]) {
      expect(busqueda).toContain(parte);
    }
  });

  it("el mismo POST dos veces deja una sola tarjeta", async () => {
    const pdf = await archivo("doble.pdf", "el mismo envío dos veces");
    const entrada = { id: "doble", tipo: "hycite", archivos: [pdf] };
    expect((await ingestar(entrada)).status).toBe(201);
    const antes = await archivos("doble");

    const r = await ingestar(entrada);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ id: "doble", creada: false });
    expect(await contar("cards", "doble")).toBe(1);
    expect(await contar("card_destinos", "doble")).toBe(1);
    expect(await archivos("doble")).toEqual(antes);
  });

  it("archivo reescrito: token nuevo, visto_en null y, al ser un par nuevo, quita las marcas (cambió después de reenviar)", async () => {
    const fijo = await archivo("portada.png", "portada sin cambios", "image/png");
    const v1 = await archivo("reporte.pdf", "reporte versión 1");
    await ingestar({ id: "reescrito", tipo: "hycite", archivos: [fijo, v1] });
    const antes = await archivos("reescrito");
    await env.DB.batch([
      env.DB.prepare("UPDATE cards SET visto_en = ? WHERE id = 'reescrito'").bind(MARCA),
      env.DB.prepare("UPDATE card_destinos SET marcado_en = ?, marcado_por = 'app' WHERE card_id = 'reescrito'").bind(MARCA),
    ]);

    // Con los mismos SHA, visto_en se conserva.
    await ingestar({ id: "reescrito", tipo: "hycite", archivos: [fijo, v1] });
    expect((await card("reescrito"))!.visto_en).toBe(MARCA);

    const v2 = await archivo("reporte.pdf", "reporte versión 2");
    expect((await ingestar({ id: "reescrito", tipo: "hycite", archivos: [fijo, v2] })).status).toBe(200);
    const despues = await archivos("reescrito");
    expect(despues.map((a) => a.sha256)).toEqual([fijo.sha256, v2.sha256]);
    expect(despues[0].token_url).toBe(antes[0].token_url);
    expect(despues[1].token_url).not.toBe(antes[1].token_url);
    expect(await card("reescrito")).toMatchObject({ visto_en: null, estado: "por_reenviar", version_archivos: 2 });
    expect(await destinos("reescrito")).toEqual([{ destino: "Reporte HyCite", marcado_en: null, marcado_por: null }]);
  });

  it("no pisa el pie editado (pie_editado=1)", async () => {
    await ingestar({ id: "pie-editado", pie: "Pie del watcher" });
    await env.DB.prepare("UPDATE cards SET pie = 'Pie escrito a mano', pie_editado = 1 WHERE id = 'pie-editado'").run();
    expect((await ingestar({ id: "pie-editado", pie: "Pie nuevo del watcher" })).status).toBe(200);
    const c = await card("pie-editado");
    expect(c!.pie).toBe("Pie escrito a mano");
    expect(c!.busqueda).toContain("pie escrito a mano");

    // Sin editar, el pie del payload sí lo cambia; si el payload no trae pie, se queda.
    await ingestar({ id: "pie-libre", pie: "Pie 1" });
    await ingestar({ id: "pie-libre", pie: "Pie 2" });
    expect((await card("pie-libre"))!.pie).toBe("Pie 2");
    await ingestar({ id: "pie-libre", pie: null });
    expect((await card("pie-libre"))!.pie).toBe("Pie 2");
  });

  it("responde 409 con los sha que no están en objetos", async () => {
    const subido = await archivo("subido.pdf", "este sí se subió");
    const falta = "0".repeat(63) + "1";
    const faltaMiniatura = "0".repeat(63) + "2";
    const r = await ingestar({
      id: "con-faltantes",
      archivos: [subido, { nombre: "no-subido.pdf", sha256: falta, mime: "application/pdf", bytes: 10 }],
      miniatura: { sha256: faltaMiniatura },
    });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: expect.any(String), faltan: [falta, faltaMiniatura] });
    expect(await contar("cards", "con-faltantes")).toBe(0);
  });

  it("importado con estado_inicial reenviada marca todo con marcado_por importacion y visto_en", async () => {
    const r = await ingestar({ id: "importada", tipo: "bootcamp_corte", importado: true, estado_inicial: "reenviada" });
    expect(r.status).toBe(201);
    const c = await card("importada");
    expect(c).toMatchObject({ estado: "reenviada", importado: 1 });
    expect(c!.visto_en).not.toBeNull();
    const d = await destinos("importada");
    expect(d).toHaveLength(3);
    for (const x of d) {
      expect(x.marcado_por).toBe("importacion");
      expect(x.marcado_en).not.toBeNull();
    }
  });

  it("importado con estado_inicial reenviada marca cada destino con generado, no con la hora de la petición", async () => {
    await ingestar({
      id: "importada-fecha", tipo: "bootcamp_corte", importado: true, estado_inicial: "reenviada",
      generado: "2026-11-10T09:30:00-06:00",
    });
    const d = await destinos("importada-fecha");
    expect(d).toHaveLength(3);
    for (const x of d) {
      expect(x.marcado_por).toBe("importacion");
      expect(x.marcado_en).toBe("2026-11-10T15:30:00.000Z");
    }
  });

  it("reenviada sin importado conserva la hora de la petición", async () => {
    const antes = Date.now();
    await ingestar({ id: "reenviada-hoy", tipo: "bootcamp_corte", estado_inicial: "reenviada", generado: "2026-11-10T09:30:00-06:00" });
    for (const x of await destinos("reenviada-hoy")) {
      expect(x.marcado_en).not.toBe("2026-11-10T15:30:00.000Z");
      expect(new Date(x.marcado_en!).getTime()).toBeGreaterThanOrEqual(antes - 1000);
    }
  });

  it("una segunda ingesta de una importada no toca las marcas", async () => {
    const base = { id: "importada-doble", tipo: "bootcamp_corte", importado: true, estado_inicial: "reenviada" as const };
    await ingestar({ ...base, generado: "2026-11-10T09:30:00-06:00" });
    const antes = await destinos("importada-doble");
    await ingestar({ ...base, generado: "2026-11-12T09:30:00-06:00" });
    expect(await destinos("importada-doble")).toEqual(antes);
  });

  it("tipo desconocido se guarda como otros", async () => {
    await ingestar({ id: "desconocido", tipo: "no_existe", variables: { nombre: "nota suelta.pdf" } });
    expect(await card("desconocido")).toMatchObject({ tipo: "otros", pie: "nota suelta.pdf", estado: "por_reenviar" });
  });

  it("tipo avisos queda con estado aviso y sin destinos", async () => {
    await ingestar({ id: "aviso", tipo: "avisos" });
    expect((await card("aviso"))!.estado).toBe("aviso");
    expect(await contar("card_destinos", "aviso")).toBe(0);
  });

  it("Mis bonos y fondo NL es privado: aviso y sin destinos, aunque el meta traiga uno", async () => {
    await ingestar({ id: "bonos-1", tipo: "bonos", destinos: ["CHASEP interno"] });
    expect(await card("bonos-1")).toMatchObject({ tipo: "bonos", estado: "aviso" });
    expect(await contar("card_destinos", "bonos-1")).toBe(0);
    await ingestar({ id: "bonos-1", tipo: "bonos", destinos: ["CHASEP interno"], titulo: "otra versión" });
    expect(await contar("card_destinos", "bonos-1")).toBe(0);
  });

  describe("Acciones Plaud", () => {
    const accion = { texto: "Lista de ingreso por apellido", pidio: "Persona Uno", para: "2026-12-18", estado: "listo", entregables: ["Lista_ingreso.pdf"] };

    it("guarda las acciones, sin destinos, y el detalle las trae", async () => {
      const pdf = await archivo("Lista_ingreso.pdf", "lista");
      const faltante = { texto: "Confirmar el salón", estado: "falta", falta: "No hay datos del salón en los reportes" };
      const r = await ingestar({ id: "plaud-1", tipo: "plaud", archivos: [pdf], acciones: [accion, faltante] as never });
      expect(r.status).toBe(201);
      expect(await card("plaud-1")).toMatchObject({ tipo: "plaud", estado: "aviso" });
      expect(await contar("card_destinos", "plaud-1")).toBe(0);
      const token = await sesionDePrueba();
      const d = await (await pedir("/cards/plaud-1", { headers: { Authorization: `Bearer ${token}` } })).json<{ acciones: unknown[] }>();
      expect(d.acciones).toEqual([
        { ...accion, borrador: null, falta: null, origen: "pedido", por_que: null, hecho: false },
        { texto: "Confirmar el salón", pidio: null, para: null, estado: "falta", entregables: [], borrador: null, falta: "No hay datos del salón en los reportes", origen: "pedido", por_que: null, hecho: false },
      ]);
    });

    it("una acción prevista guarda su origen y por qué", async () => {
      const prevista = { texto: "Recordatorio a los VIP el jueves", estado: "listo", origen: "prevista", por_que: "El brindis es el viernes", borrador: "Te esperamos mañana" };
      expect((await ingestar({ id: "plaud-3", tipo: "plaud", acciones: [prevista] as never })).status).toBe(201);
      const guardada = JSON.parse((await card("plaud-3") as unknown as { acciones: string }).acciones)[0];
      expect(guardada).toMatchObject({ origen: "prevista", por_que: "El brindis es el viernes" });
    });

    it("rechaza una acción mal formada o que apunta a un archivo que no viene", async () => {
      for (const malas of [[{ ...accion, estado: "quizá" }], [{ ...accion, texto: "" }], [accion], [{ ...accion, entregables: [], origen: "otra" }]]) {
        const r = await ingestar({ id: "plaud-mal", tipo: "plaud", acciones: malas as never });
        expect(r.status).toBe(400);
        expect(await r.json()).toMatchObject({ campo: "acciones" });
      }
    });

    it("sin el campo, una actualización conserva las acciones de antes", async () => {
      const pdf = await archivo("Lista_ingreso.pdf", "lista");
      await ingestar({ id: "plaud-2", tipo: "plaud", archivos: [pdf], acciones: [accion] as never });
      await ingestar({ id: "plaud-2", tipo: "plaud", archivos: [pdf], titulo: "otra" });
      expect(JSON.parse((await card("plaud-2") as unknown as { acciones: string }).acciones)).toHaveLength(1);
    });
  });

  it("tipo sin destinos ni solo lectura guarda el destino 'Elegir al reenviar'", async () => {
    await ingestar({ id: "ponentes", tipo: "tmr_ponentes" });
    expect(await destinos("ponentes")).toEqual([{ destino: "Elegir al reenviar", marcado_en: null, marcado_por: null }]);
    expect((await card("ponentes"))!.estado).toBe("por_reenviar");
  });

  it("destinos del payload (invitaciones) se usan al crear", async () => {
    await ingestar({ id: "invitacion", tipo: "invitaciones", destinos: ["Mariana Ficticia"] });
    expect((await destinos("invitacion")).map((d) => d.destino)).toEqual(["Mariana Ficticia"]);
  });

  it("reemplaza borra la tarjeta automática anterior y sus filas", async () => {
    const pdf = await archivo("automatica.pdf", "tarjeta automática");
    await ingestar({ id: "auto-anterior", tipo: "hycite", archivos: [pdf] });
    const r = await ingestar({ id: "del-meta", tipo: "hycite", archivos: [pdf], reemplaza: ["auto-anterior"] });
    expect(r.status).toBe(201);
    expect(await contar("cards", "auto-anterior")).toBe(0);
    // ON DELETE CASCADE: D1 aplica las llaves foráneas.
    expect(await contar("card_archivos", "auto-anterior")).toBe(0);
    expect(await contar("card_destinos", "auto-anterior")).toBe(0);
    expect(await contar("card_archivos", "del-meta")).toBe(1);
    // R2 nunca se borra.
    expect(await env.ARCHIVOS.head(`archivos/${pdf.sha256}`)).not.toBeNull();
  });

  it("reemplaza nunca borra la tarjeta de su propio id", async () => {
    expect((await ingestar({ id: "se-reemplaza", reemplaza: ["se-reemplaza"] })).status).toBe(201);
    expect(await contar("cards", "se-reemplaza")).toBe(1);
    expect((await ingestar({ id: "se-reemplaza", reemplaza: ["se-reemplaza"] })).status).toBe(200);
    expect(await contar("cards", "se-reemplaza")).toBe(1);
  });

  it("nombres NFD se guardan en NFC", async () => {
    const a = await archivo("Radiografía.pdf", "radiografía con nombre en NFD");
    await ingestar({ id: "nfd", archivos: [a] });
    expect((await archivos("nfd"))[0].nombre).toBe("Radiografía.pdf");
  });

  it("fecha con -06:00 se guarda en UTC", async () => {
    await ingestar({ id: "utc", fecha: "2026-12-02T17:05:00-06:00", generado: "2026-12-02T16:58:00-06:00" });
    expect(await card("utc")).toMatchObject({ fecha: "2026-12-02T23:05:00.000Z", generado: "2026-12-02T22:58:00.000Z" });
  });

  it("en_bandeja false se respeta al crear", async () => {
    await ingestar({ id: "historial", en_bandeja: false });
    expect((await card("historial"))!.en_bandeja).toBe(0);
    // Solo cuenta al crear.
    await ingestar({ id: "historial", en_bandeja: true });
    expect((await card("historial"))!.en_bandeja).toBe(0);
  });

  it("sin token responde 401 y con id inválido 400", async () => {
    const cuerpo = JSON.stringify({
      id: "sin-token",
      tipo: "otros",
      titulo: "Sin token",
      fecha: "2026-12-02T17:05:00-06:00",
      generado: "2026-12-02T17:05:00-06:00",
      archivos: [],
    });
    const sinTokenValido: Record<string, string>[] = [{}, { Authorization: "Bearer otro" }];
    for (const headers of sinTokenValido) {
      const r = await pedir("/ingest", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: cuerpo });
      expect(r.status).toBe(401);
    }
    expect(await contar("cards", "sin-token")).toBe(0);

    const r = await ingestar({ id: "-no-empieza-con-letra" });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String), campo: "id" });
  });

  it("valida el cuerpo y responde 400 con el campo que no cuadra", async () => {
    const pdf = (nombre: string, sha256 = "a".repeat(64)) => ({ nombre, sha256, mime: "application/pdf", bytes: 1 });
    const casos: [Record<string, unknown>, string][] = [
      [{ titulo: "" }, "titulo"],
      [{ titulo: "x".repeat(201) }, "titulo"],
      [{ fecha: "2026-12-02T17:05:00" }, "fecha"], // sin zona
      [{ generado: "ayer" }, "generado"],
      [{ archivos: [pdf("a.pdf", "xyz")] }, "archivos"],
      [{ archivos: Array.from({ length: 61 }, (_, i) => pdf(`${i}.pdf`)) }, "archivos"],
      [{ archivos: [pdf("Radiografía.pdf"), pdf("Radiografía.pdf")] }, "archivos"], // repetido tras NFC
      [{ miniatura: { sha256: "no-es-sha" } }, "miniatura"],
      [{ destinos: [""] }, "destinos"],
      [{ estado_inicial: "enviada" }, "estado_inicial"],
      [{ en_bandeja: "no" }, "en_bandeja"],
      [{ reemplaza: ["con espacio"] }, "reemplaza"],
    ];
    for (const [cambio, campo] of casos) {
      const r = await ingestar(cambio as Partial<EntradaIngest>);
      expect(r.status, campo).toBe(400);
      expect(await r.json()).toEqual({ error: expect.any(String), campo });
    }

    const r = await pedir("/ingest", {
      method: "POST",
      headers: conToken({ "Content-Type": "application/json" }),
      body: "{esto no es JSON",
    });
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: expect.any(String), campo: "cuerpo" });
  });

  it("un cuerpo que no es objeto responde 400 con campo cuerpo", async () => {
    for (const cuerpo of ["[]", '"x"']) {
      const r = await pedir("/ingest", { method: "POST", headers: conToken({ "Content-Type": "application/json" }), body: cuerpo });
      expect(r.status, cuerpo).toBe(400);
      expect(await r.json()).toEqual({ error: expect.any(String), campo: "cuerpo" });
    }
  });

  it("id de 129 caracteres y tipo que no es texto responden 400 con su campo", async () => {
    const largo = await ingestar({ id: "a".repeat(129) });
    expect(largo.status).toBe(400);
    expect(await largo.json()).toEqual({ error: expect.any(String), campo: "id" });
    const noTexto = await ingestar({ tipo: 5 } as unknown as Partial<EntradaIngest>);
    expect(noTexto.status).toBe(400);
    expect(await noTexto.json()).toEqual({ error: expect.any(String), campo: "tipo" });
  });

  it("todos los opcionales en null equivalen a ausentes", async () => {
    const r = await ingestar({
      id: "todo-null",
      tipo: "hycite",
      destinos: null,
      variables: null,
      reemplaza: null,
      en_bandeja: null,
      estado_inicial: null,
      confirmacion: null,
      importado: null,
      link: null,
      pie: null,
      kpi: null,
      texto_extra: null,
      miniatura: null,
    } as unknown as Partial<EntradaIngest>);
    expect(r.status).toBe(201);
    expect(await card("todo-null")).toMatchObject({
      tipo: "hycite",
      en_bandeja: 1,
      confirmacion: 0,
      importado: 0,
      estado: "por_reenviar",
      link: null,
      kpi: null,
      texto_extra: null,
      miniatura_sha: null,
    });
    expect(await destinos("todo-null")).toEqual([{ destino: "Reporte HyCite", marcado_en: null, marcado_por: null }]);
  });

  it("destinos repetidos quedan una vez, en el orden de su primera aparición", async () => {
    await ingestar({ id: "repetidos", tipo: "invitaciones", destinos: ["Alfa", "Beta", "Alfa"] });
    expect(await destinos("repetidos")).toEqual([
      { destino: "Alfa", marcado_en: null, marcado_por: null },
      { destino: "Beta", marcado_en: null, marcado_por: null },
    ]);
  });

  it("al actualizar, card_archivos queda como la lista del payload", async () => {
    const a = await archivo("a.png", "imagen a", "image/png");
    const b = await archivo("b.png", "imagen b", "image/png");
    const c = await archivo("c.pdf", "documento c");
    await ingestar({ id: "lista", archivos: [a, b, c] });
    const antes = await archivos("lista");

    await ingestar({ id: "lista", archivos: [c, a] });
    const despues = await archivos("lista");
    expect(despues.map((f) => [f.nombre, f.orden])).toEqual([
      ["c.pdf", 0],
      ["a.png", 1],
    ]);
    expect(despues.map((f) => f.token_url)).toEqual([antes[2].token_url, antes[0].token_url]);
  });

  it("al actualizar, los destinos del payload agregan, quitan y conservan marcas", async () => {
    await ingestar({ id: "fusion", tipo: "invitaciones", destinos: ["Ana Ficticia", "Beto Ficticio"] });
    await env.DB.prepare(
      "UPDATE card_destinos SET marcado_en = ?, marcado_por = 'app' WHERE card_id = 'fusion' AND destino = 'Ana Ficticia'",
    )
      .bind(MARCA)
      .run();

    await ingestar({ id: "fusion", tipo: "invitaciones", destinos: ["Carla Ficticia", "Ana Ficticia"] });
    const esperado = [
      { destino: "Carla Ficticia", marcado_en: null, marcado_por: null },
      { destino: "Ana Ficticia", marcado_en: MARCA, marcado_por: "app" },
    ];
    expect(await destinos("fusion")).toEqual(esperado);
    expect((await card("fusion"))!.estado).toBe("por_reenviar");

    // Si el payload no trae destinos, no cambian.
    await ingestar({ id: "fusion", tipo: "invitaciones" });
    expect(await destinos("fusion")).toEqual(esperado);
  });

  it("lo que se escribe entre las lecturas y el batch no se pierde", async () => {
    const pdf = await archivo("informe.pdf", "informe que no cambia");
    await ingestar({ id: "carrera", tipo: "hycite", archivos: [pdf], pie: "Pie del watcher" });
    const real = env.DB.batch.bind(env.DB);
    // Justo antes del lote: un PATCH de la app (pie editado y ✓) y un cambio en la fila del archivo que sigue.
    const espia = vi.spyOn(env.DB, "batch").mockImplementationOnce(async (sentencias: D1PreparedStatement[]) => {
      await real([
        env.DB.prepare("UPDATE cards SET pie = 'Pie del usuario', pie_editado = 1 WHERE id = 'carrera'"),
        env.DB.prepare("UPDATE card_destinos SET marcado_en = ?, marcado_por = 'app' WHERE card_id = 'carrera'").bind(MARCA),
        env.DB.prepare("UPDATE card_archivos SET token_url = 'token-escrito-en-medio' WHERE card_id = 'carrera'"),
      ]);
      return real(sentencias);
    });
    try {
      const entrada = { id: "carrera", tipo: "hycite", archivos: [pdf], pie: "Pie nuevo del watcher", destinos: ["Reporte HyCite"] };
      expect((await ingestar(entrada)).status).toBe(200);
    } finally {
      espia.mockRestore();
    }
    expect.soft(await card("carrera")).toMatchObject({ pie: "Pie del usuario", pie_editado: 1, estado: "reenviada" });
    expect.soft(await destinos("carrera")).toEqual([{ destino: "Reporte HyCite", marcado_en: MARCA, marcado_por: "app" }]);
    expect.soft((await archivos("carrera"))[0].token_url).toBe("token-escrito-en-medio");
  });

  it("al actualizar se reemplazan los campos del envío, salvo un texto aparte null", async () => {
    const mini1 = await subirArchivo("miniatura 1", "image/png");
    const mini2 = await subirArchivo("miniatura 2", "image/png");
    await ingestar({
      id: "campos",
      titulo: "Antes",
      kpi: "KPI 1",
      link: "https://ejemplo.test/1",
      texto_extra: "Texto aparte",
      confirmacion: true,
      miniatura: { sha256: mini1 },
    });
    const antes = await card("campos");
    expect(antes!.miniatura_token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    await ingestar({
      id: "campos",
      titulo: "Después",
      fecha: "2026-12-03T09:00:00-06:00",
      kpi: null,
      link: "https://ejemplo.test/2",
      texto_extra: null,
      confirmacion: false,
      miniatura: { sha256: mini1 },
    });
    expect(await card("campos")).toMatchObject({
      titulo: "Después",
      fecha: "2026-12-03T15:00:00.000Z",
      kpi: null,
      link: "https://ejemplo.test/2",
      texto_extra: "Texto aparte",
      confirmacion: 0,
      miniatura_sha: mini1,
      miniatura_token: antes!.miniatura_token,
      creado: antes!.creado,
    });

    // Otra miniatura lleva token nuevo; sin miniatura se quitan las dos columnas.
    await ingestar({ id: "campos", titulo: "Después", miniatura: { sha256: mini2 } });
    const otra = await card("campos");
    expect(otra!.miniatura_sha).toBe(mini2);
    expect(otra!.miniatura_token).not.toBe(antes!.miniatura_token);
    await ingestar({ id: "campos", titulo: "Después", miniatura: null });
    expect(await card("campos")).toMatchObject({ miniatura_sha: null, miniatura_token: null });
  });

  it("60 archivos: cada POST escribe en un solo batch de 10 sentencias o menos", async () => {
    const lista: ArchivoIngest[] = [];
    for (let i = 1; i <= 60; i++) {
      lista.push(await archivo(`pagina-${String(i).padStart(2, "0")}.png`, `página ${i}`, "image/png"));
    }
    await ingestar({ id: "sesenta-anterior" });
    const entrada: Partial<EntradaIngest> = {
      id: "sesenta",
      tipo: "invitaciones",
      archivos: lista,
      miniatura: { sha256: lista[0].sha256 },
      destinos: ["Ana Ficticia", "Beto Ficticio"],
      reemplaza: ["sesenta-anterior"],
    };

    const espia = vi.spyOn(env.DB, "batch");
    try {
      expect((await ingestar(entrada)).status).toBe(201);
      expect((await ingestar({ ...entrada, archivos: lista.slice(1), destinos: ["Ana Ficticia"] })).status).toBe(200);
      expect(espia).toHaveBeenCalledTimes(2);
      for (const [sentencias] of espia.mock.calls) expect(sentencias.length).toBeLessThanOrEqual(10);
    } finally {
      espia.mockRestore();
    }
    expect(await contar("card_archivos", "sesenta")).toBe(59);
    expect(await contar("card_destinos", "sesenta")).toBe(1);
    expect(await contar("cards", "sesenta-anterior")).toBe(0);
  });
});
