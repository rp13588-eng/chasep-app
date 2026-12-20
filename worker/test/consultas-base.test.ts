import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { indiceGuardado } from "../src/consultas/indice";
import { conPresupuesto, SinMargen, tablaVacia, textoTabla, type TablaConsulta } from "../src/consultas/tabla";
import { contarConsultas } from "./ayudas";

describe("conPresupuesto", () => {
  it("deja pasar hasta el límite y lanza SinMargen en la siguiente; un batch cuenta 1", async () => {
    const p = conPresupuesto(env, 3);
    await p.env.DB.prepare("SELECT 1").first();
    await p.env.DB.prepare("SELECT 2").all();
    await p.env.DB.batch([p.env.DB.prepare("SELECT 3"), p.env.DB.prepare("SELECT 4")]);
    expect(p.usadas()).toBe(3);
    await expect(p.env.DB.prepare("SELECT 5").first()).rejects.toBeInstanceOf(SinMargen);
    await expect(p.env.DB.batch([p.env.DB.prepare("SELECT 6")])).rejects.toBeInstanceOf(SinMargen);
    expect(p.usadas()).toBe(3);
  });
});

describe("textoTabla", () => {
  it("pone título con id, fuente y corte, filas, nota y faltantes", () => {
    const t: TablaConsulta = {
      id: "t1", fuente: "Budget", corte: "D13", ruta: null,
      titulo: "Compras por subterritorio", columnas: ["Grupo", "Compras"],
      filas: [{ grupo: "ALFA", celdas: ["$4,000"], barra: null }, { grupo: "BETA", celdas: ["$1,500"], barra: null }],
      nota: "Mes parcial", faltan: ["No hay datos de 2024."], resumen: "",
    };
    const l = textoTabla(t).split("\n");
    expect(l[0]).toBe("t1 · Compras por subterritorio · Budget · corte D13");
    expect(l[1]).toBe("Grupo | Compras");
    expect(l[2]).toBe("ALFA | $4,000");
    expect(l[3]).toBe("BETA | $1,500");
    expect(l).toContain("Mes parcial");
    expect(l).toContain("Falta: No hay datos de 2024.");
  });

  it("tablaVacia deja id vacío y los faltantes", () => {
    const t = tablaVacia("Algo", "Fuente", ["No encontré ZETA."]);
    expect(t.id).toBe("");
    expect(t.filas).toEqual([]);
    expect(textoTabla(t)).toContain("Falta: No encontré ZETA.");
  });
});

describe("indiceGuardado", () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM config WHERE clave = 'pregunta_indice'"),
      env.DB.prepare("DELETE FROM hist_carga"),
      env.DB.prepare("DELETE FROM oficina_quincenas"),
      env.DB.prepare("DELETE FROM fin_territorio"),
      env.DB.prepare("DELETE FROM oficina_ajustes"),
      env.DB.prepare("INSERT INTO oficina_ajustes (id, nombre, ensayo) VALUES (1, 'Sucursal ALFA', 0), (2, 'Sucursal BETA', 1)"),
    ]);
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify({ current: 2026, years: { "2025": {}, "2026": {} } }));
    await env.ARCHIVOS.put("historico/icebreakers.json", JSON.stringify({ cum: { "2026": { "9": {}, "10": {}, "11": {} } } }));
  });

  it("lo arma la primera vez, lo guarda, lo lee en 2 consultas y lo rehace si cambia hist_carga", async () => {
    await env.DB.prepare("INSERT INTO hist_carga (fuente, actualizado, resumen) VALUES ('hycite', '2026-12-01T00:00:00Z', 'x')").run();
    const texto = await indiceGuardado(env);
    expect(texto).toContain("HYCITE MÉXICO");
    expect(texto).toContain("2025, 2026");
    expect(texto).toContain("2026-09, 2026-10, 2026-11");
    const guardado = await env.DB.prepare("SELECT valor FROM config WHERE clave = 'pregunta_indice'").first<{ valor: string }>();
    expect(JSON.parse(guardado!.valor).texto).toBe(texto);

    const c = contarConsultas(env.DB);
    expect(await indiceGuardado({ ...env, DB: c.db })).toBe(texto);
    expect(c.n()).toBeLessThanOrEqual(2);

    await env.DB.prepare("UPDATE hist_carga SET actualizado = '2026-12-02T00:00:00Z'").run();
    await env.ARCHIVOS.put("historico/icebreakers.json", JSON.stringify({ cum: { "2026": { "9": {}, "10": {}, "11": {}, "12": {} } } }));
    expect(await indiceGuardado(env)).toContain("2026-09, 2026-10, 2026-11, 2026-12");
  });

  it("rehace el índice cuando entra un periodo nuevo en fin_territorio", async () => {
    await env.DB.prepare("INSERT INTO hist_carga (fuente, actualizado, resumen) VALUES ('hycite', '2026-12-01T00:00:00Z', 'x')").run();
    const ins = (p: string) => env.DB.prepare("INSERT INTO fin_territorio (red, periodo, fuente) VALUES ('13588', ?, 'excel')").bind(p).run();
    await ins("2026-10");
    const a = await indiceGuardado(env);
    expect(a).toContain("2026-10 a 2026-10");
    await ins("2026-11");
    expect(await indiceGuardado(env)).toContain("2026-10 a 2026-11");
  });

  it("lista los directores de HyCite del año más reciente (sin Otros, CHASEP y MEJAB marcados) y se rehace al subir otro crecimiento.json", async () => {
    await env.DB.prepare("INSERT INTO hist_carga (fuente, actualizado, resumen) VALUES ('hycite', '2026-12-01T00:00:00Z', 'x')").run();
    const anio = (T: object[]) => ({ cur: 2, T });
    const crec = (T: object[]) => ({ current: 2026, years: { "2025": anio([{ id: "9", n: "DIRECTOR VIEJO" }]), "2026": anio(T) } });
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify(crec([
      { id: "OTROS", n: "Otros (sin director asignado)" },
      { id: "13588", n: "DIRECTOR  ALFA" },
      { id: "29365", n: "DIRECTOR BETA" },
      { id: "7", n: "DIRECTORA GAMA <x>" },
    ])));
    const a = await indiceGuardado(env);
    expect(a).toContain("Directores (2026): DIRECTOR ALFA (CHASEP); DIRECTOR BETA (MEJAB); DIRECTORA GAMA x.");
    expect(a).not.toContain("Otros");
    expect(a).not.toContain("DIRECTOR VIEJO");
    await env.ARCHIVOS.put("historico/crecimiento.json", JSON.stringify(crec([{ id: "8", n: "DIRECTOR NUEVO" }])));
    expect(await indiceGuardado(env)).toContain("Directores (2026): DIRECTOR NUEVO.");
  });

  it("cuenta quincenas sin ensayo en la huella", async () => {
    await env.DB.prepare("INSERT INTO hist_carga (fuente, actualizado, resumen) VALUES ('hycite', '2026-12-01T00:00:00Z', 'x')").run();
    const a = await indiceGuardado(env);
    await env.DB.prepare("INSERT INTO oficina_quincenas (sucursal, id, inicio, fin, pago, limite, aviso, ensayo) VALUES (1, '2026-11-1', '2026-11-01', '2026-11-15', '2026-11-15', '2026-11-12', '2026-11-10', 0)").run();
    const b = await indiceGuardado(env);
    expect(b).not.toBe(a);
    expect(b).toContain("Sucursal ALFA (1 quincenas)");
    expect(b).not.toContain("Sucursal BETA");
  });
});
