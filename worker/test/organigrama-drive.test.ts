// Organigrama desde el archivo de Drive de distribuidores (20-dic-2026). Datos inventados.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/index";
import { actualizarOrganigrama, armarArbol, leerOrganigramaDrive, miembrosDeHoja, nombrePropio, revisarOrganigramaLunes, textoOrganigrama } from "../src/organigrama-drive";
import { armarContexto } from "../src/pregunta";
import { sesionDePrueba } from "./ayudas";

const CAB = ["ID_Distribuidor", "Nombre ", "COMPAÑÍA", "Subterritorio", "PREMIER", "NIVEL", "SPONSOR", "SUCURSAL"];
const f = (id: string, nombre: string, sub: string, nivel: string, sponsor: string) => [id, nombre, "", sub, "", nivel, sponsor, "CENTRO"];
// NORTE arriba; SALUD cuelga de NORTE; ALFA de SALUD; BETA y GAMA de ALFA; SUR (otra pestaña) de NORTE y DELTA de SUR.
const PESTANA_CHASEP = [
  CAB,
  f("100", "ANA PRIMERA & LUIS DE LA ROSA", "Norte", "PNL", ""),
  f("101", "BETO NORTE", "NORTE", "N3", "100"),
  f("200", "CARLA SALUD", "SALUD", "ROYAL", "100"),
  f("201", "DIEGO SALUD", "SALUD", "DJ", "888"), // su patrocinador no está en el archivo: no cuenta como líder
  f("300", "ELENA ALFA", "ALFA", "ROYAL", "200"),
  f("301", "FABIAN ALFA", "ALFA", "DJ", "300"),
  f("400", "GINA BETA", "BETA", "BLUE", "300"),
  f("401", "HUGO BETA", "BETA", "N1", "777"),
  f("500", "IVAN GAMA", "GAMA", "BLUE", "301"),
  ["", "sin id", "", "NORTE", "", "", "", ""],
];
const PESTANA_MEJAB = [CAB, f("600", "JUANA SUR", "SUR", "PNL", "100"), f("601", "KARL SUR", "SUR", "N2", "600"), f("700", "LUZ DELTA", "DELTA", "BLUE", "601")];
const miembros = () => [...miembrosDeHoja(PESTANA_CHASEP, "CHASEP"), ...miembrosDeHoja(PESTANA_MEJAB, "MEJAB")];

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM config WHERE clave IN ('organigrama', 'organigrama_drive')").run();
  await env.DB.prepare("DELETE FROM oficina_config WHERE clave = 'padron_archivo'").run();
});

describe("árbol de subterritorios", () => {
  it("lee las columnas por encabezado y salta filas sin id o sin subterritorio", () => {
    const m = miembrosDeHoja(PESTANA_CHASEP, "CHASEP");
    expect(m).toHaveLength(9);
    expect(m[0]).toEqual({ numero: "100", nombre: "ANA PRIMERA & LUIS DE LA ROSA", sub: "NORTE", sponsor: "", nivel: "PNL", red: "CHASEP" });
    expect(miembrosDeHoja([["Nombre", "NIVEL"], ["x", "DJ"]], "CHASEP")).toEqual([]);
  });

  it("cada subterritorio con su líder, de quién depende y toda su línea hacia abajo", () => {
    const a = armarArbol(miembros());
    expect(a.map((s) => s.sub)).toEqual(["NORTE", "SALUD", "ALFA", "BETA", "GAMA", "SUR", "DELTA"]);
    const de = (sub: string) => a.find((s) => s.sub === sub)!;
    expect(de("NORTE")).toEqual({ sub: "NORTE", red: "CHASEP", lider: "Ana Primera & Luis de la Rosa", padre: null, linea: ["NORTE", "SALUD", "ALFA", "BETA", "GAMA", "SUR", "DELTA"] });
    expect(de("SALUD")).toMatchObject({ lider: "Carla Salud", padre: "NORTE", linea: ["SALUD", "ALFA", "BETA", "GAMA"] });
    expect(de("ALFA")).toMatchObject({ lider: "Elena Alfa", padre: "SALUD", linea: ["ALFA", "BETA", "GAMA"] });
    expect(de("GAMA")).toMatchObject({ padre: "ALFA", linea: ["GAMA"] }); // su patrocinador es un miembro de ALFA, no su líder
    expect(de("BETA")).toMatchObject({ lider: "Gina Beta", padre: "ALFA" });
    expect(de("SUR")).toMatchObject({ red: "MEJAB", padre: "NORTE", linea: ["SUR", "DELTA"] });
  });

  it("con dos posibles líderes gana el de nivel más alto; un ciclo no se cuelga", () => {
    const dos = armarArbol([
      { numero: "1", nombre: "RAIZ", sub: "R", sponsor: "", nivel: "PNL", red: "CHASEP" },
      { numero: "2", nombre: "CHICO", sub: "X", sponsor: "1", nivel: "N1", red: "CHASEP" },
      { numero: "3", nombre: "GRANDE", sub: "X", sponsor: "1", nivel: "ROYAL", red: "CHASEP" },
    ]);
    expect(dos.find((s) => s.sub === "X")!.lider).toBe("Grande");
    const ciclo = armarArbol([
      { numero: "1", nombre: "UNO", sub: "A", sponsor: "2", nivel: "BLUE", red: "CHASEP" },
      { numero: "2", nombre: "DOS", sub: "B", sponsor: "1", nivel: "BLUE", red: "CHASEP" },
    ]);
    expect(ciclo.map((s) => s.sub).sort()).toEqual(["A", "B"]);
    expect(ciclo.filter((s) => s.padre === null)).toHaveLength(1);
  });

  it("el texto para Claude: un renglón por subterritorio, las redes y cómo usar la línea", () => {
    const t = textoOrganigrama(armarArbol(miembros()));
    expect(t).toContain("- SALUD: líder Carla Salud. Depende de NORTE. Su línea (este subterritorio y los que cuelgan de él): SALUD, ALFA, BETA, GAMA.");
    expect(t).toContain("- GAMA: líder Ivan Gama. Depende de ALFA. Sin subterritorios debajo.");
    expect(t).toContain("Redes (por pestaña del archivo): CHASEP = NORTE, SALUD, ALFA, BETA, GAMA; MEJAB = SUR, DELTA. CHASEP Global = todas juntas.");
    expect(t).toContain('"con sus subterritorios"');
    expect(nombrePropio("MARIA DE LOS ANGELES Y PEDRO")).toBe("Maria de los Angeles y Pedro");
  });
});

describe("guardar, cada lunes y en Pregúntale", () => {
  const archivo = () => env.DB.prepare("INSERT INTO oficina_config (clave, valor) VALUES ('padron_archivo', 'AbCdEfGhIjKlMnOpQrStUvWxYz012345') ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor").run();
  const lunes705 = Date.parse("2026-12-21T13:05:00Z"); // lunes 21 a las 7:05 de la CDMX

  it("guarda lo leído; si después falla, se queda el último bueno con el error", async () => {
    await archivo();
    const ok = await actualizarOrganigrama(env, lunes705, async () => Response.json({ valueRanges: [{ values: PESTANA_CHASEP }, { values: PESTANA_MEJAB }] }));
    expect(ok).toMatchObject({ subs: 7, error: null, dia: "2026-12-21", intentos: 1, fecha: new Date(lunes705).toISOString() });
    expect(ok.texto).toContain("- NORTE: líder Ana Primera");
    const mal = await actualizarOrganigrama(env, lunes705 + 3_600_000, async () => new Response("{}", { status: 403 }));
    expect(mal).toMatchObject({ error: "sin_permiso", subs: 7, intentos: 2, fecha: ok.fecha, texto: ok.texto });
    expect(await leerOrganigramaDrive(env.DB)).toEqual(mal);
    const vacio = await actualizarOrganigrama(env, lunes705 + 7_200_000, async () => Response.json({ valueRanges: [{ values: [CAB] }, {}] }));
    expect(vacio).toMatchObject({ error: "sin_filas", texto: ok.texto });
  });

  it("solo los lunes de 7:00 a 9:59, en el disparo del minuto 5; reintenta hasta 3 veces si falla", async () => {
    expect(await revisarOrganigramaLunes(env, lunes705 - 86_400_000)).toBe(false); // domingo
    expect(await revisarOrganigramaLunes(env, lunes705 - 3_600_000)).toBe(false); // 6:05
    expect(await revisarOrganigramaLunes(env, lunes705 + 600_000)).toBe(false); // 7:15
    // Sin archivo falla: lo intenta a las 7:05, 8:05 y 9:05, y ya no.
    expect(await revisarOrganigramaLunes(env, lunes705)).toBe(true);
    expect(await revisarOrganigramaLunes(env, lunes705 + 3_600_000)).toBe(true);
    expect(await revisarOrganigramaLunes(env, lunes705 + 7_200_000)).toBe(true);
    expect((await leerOrganigramaDrive(env.DB))).toMatchObject({ error: "sin_archivo", intentos: 3 });
    expect(await revisarOrganigramaLunes(env, lunes705 + 7_200_000)).toBe(false);
    expect(await revisarOrganigramaLunes(env, lunes705 + 7 * 86_400_000)).toBe(true); // el lunes siguiente, otra vez
  });

  it("un lunes que ya leyó bien no vuelve a leer", async () => {
    await archivo();
    await actualizarOrganigrama(env, lunes705, async () => Response.json({ valueRanges: [{ values: PESTANA_CHASEP }, { values: PESTANA_MEJAB }] }));
    expect(await revisarOrganigramaLunes(env, lunes705 + 3_600_000)).toBe(false);
  });

  it("Ajustes ve el del Drive y sus notas; Pregúntale lee los dos, y sus notas mandan", async () => {
    const auth = { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" };
    const pedir = (ruta: string, init: RequestInit = {}) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, { ...init, headers: auth }, env));
    expect(await (await pedir("/organigrama")).json()).toEqual({ texto: "", drive: null });
    // Actualizar ahora, sin archivo: responde el error y no rompe nada.
    expect(await (await pedir("/organigrama/actualizar", { method: "POST" })).json()).toMatchObject({ error: "sin_archivo", texto: "", fecha: null });
    expect((await armarContexto(env, Date.now())).texto).toContain("ORGANIGRAMA (lo escribió Alejandro):\n(Alejandro no ha cargado su organigrama)");

    await archivo();
    await actualizarOrganigrama(env, lunes705, async () => Response.json({ valueRanges: [{ values: PESTANA_CHASEP }, { values: PESTANA_MEJAB }] }));
    await pedir("/organigrama", { method: "PUT", body: JSON.stringify({ texto: "SUR también se llama Sureste." }) });
    const g = (await (await pedir("/organigrama")).json()) as { texto: string; drive: { subs: number } };
    expect(g.texto).toBe("SUR también se llama Sureste.");
    expect(g.drive.subs).toBe(7);
    const ctx = (await armarContexto(env, Date.now())).texto;
    expect(ctx).toContain("ORGANIGRAMA (del archivo de distribuidores de Drive, leído el lunes 21 de diciembre de 2026, 7:05):\nPor quién patrocinó");
    expect(ctx).toContain("NOTAS DE ALEJANDRO SOBRE SU ORGANIGRAMA (si chocan con el archivo, mandan sus notas):\nSUR también se llama Sureste.");
    expect((await app.request("https://worker.prueba/organigrama/actualizar", { method: "POST" }, env)).status).toBe(401);
  });
});
