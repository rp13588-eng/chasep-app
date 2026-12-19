import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { cliente } from "../src/importantes";
import { encolarClaude, peticionesClaude, reiniciarClaudeSimulado } from "../src/claude-simulado";
import { conPresupuesto } from "../src/consultas/tabla";
import { ESQUEMAS_ENTRADA, ejecutarHerramienta, HERRAMIENTAS, type CtxConsulta } from "../src/consultas";

const ctx = (limite = 42): CtxConsulta => {
  let n = 0;
  return { presupuesto: conPresupuesto(env, limite), cache: new Map(), siguiente: () => `T${++n}` };
};
const SIM = { ...env, CLAUDE_SIMULADO: "1" } as Cloudflare.Env;

describe("registro de herramientas", () => {
  it("las 7 son estrictas, con nombres únicos y en orden fijo", () => {
    expect(HERRAMIENTAS.map((h) => h.name)).toEqual(["compras_ventas", "budget", "hycite_mexico", "icebreakers", "radiografia", "financiamiento", "oficina"]);
    expect(HERRAMIENTAS.every((h) => h.strict === true)).toBe(true);
    expect(new Set(HERRAMIENTAS.map((h) => h.name)).size).toBe(7);
  });

  it("el esquema zod de cada una coincide con su input_schema", () => {
    for (const h of HERRAMIENTAS) {
      const j = z.toJSONSchema(ESQUEMAS_ENTRADA[h.name]) as { properties: Record<string, any>; required: string[]; additionalProperties: boolean };
      const s = h.input_schema as any;
      expect(Object.keys(j.properties).sort(), h.name).toEqual(Object.keys(s.properties).sort());
      expect([...(j.required ?? [])].sort(), h.name).toEqual([...s.required].sort());
      expect(j.additionalProperties, h.name).toBe(false);
      for (const [k, v] of Object.entries<any>(s.properties)) {
        expect(j.properties[k].type, `${h.name}.${k}`).toBe(v.type);
        if (v.enum) expect(j.properties[k].enum, `${h.name}.${k}`).toEqual(v.enum);
      }
    }
  });
});

describe("ejecutarHerramienta", () => {
  it("entrada inválida: error con el motivo y sin consultar D1", async () => {
    const c = ctx();
    const r = await ejecutarHerramienta(c, "compras_ventas", { fuente: "otra", por: "red" });
    expect(r.error).toBe(true);
    expect(r.tabla).toBeNull();
    expect(r.texto).toMatch(/compras_ventas/);
    expect(c.presupuesto.usadas()).toBe(0);
  });

  it("nombre desconocido: error", async () => {
    const r = await ejecutarHerramienta(ctx(), "borrar_todo", {});
    expect(r).toMatchObject({ error: true, tabla: null });
    expect(r.texto).toMatch(/borrar_todo/);
  });

  it("sin margen de D1: texto fijo", async () => {
    const r = await ejecutarHerramienta(ctx(0), "oficina", { sucursal: "", quincenas: 2, detalle: "totales" });
    expect(r).toEqual({ texto: "Sin margen para más consultas en esta pregunta: contesta con lo que ya tienes.", tabla: null, error: true });
  });

  it("con éxito pone ids T1, T2 y devuelve la tabla en texto", async () => {
    const c = ctx();
    const entrada = { red: "chasep", periodos: [], por: "red", riesgo: false };
    const a = await ejecutarHerramienta(c, "financiamiento", entrada);
    const b = await ejecutarHerramienta(c, "financiamiento", entrada);
    expect(a.error).toBe(false);
    expect(a.tabla?.id).toBe("T1");
    expect(b.tabla?.id).toBe("T2");
    expect(a.texto.startsWith("T1 · ")).toBe(true);
  });
});

describe("Claude simulado con herramientas y streaming", () => {
  beforeEach(() => reiniciarClaudeSimulado());

  it("el SDK recibe por streaming thinking + tool_use y luego texto, con usage", async () => {
    encolarClaude(
      {
        content: [
          { type: "thinking", thinking: "Necesito las compras.", signature: "firma-1" },
          { type: "text", text: "Voy a consultar." },
          { type: "tool_use", id: "toolu_1", name: "compras_ventas", input: { fuente: "compras", por: "red" } },
        ],
        stop_reason: "tool_use",
        usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 500, cache_creation_input_tokens: 300 },
      },
      { content: [{ type: "text", text: "Listo: ALFA compró 10." }], stop_reason: "end_turn", usage: { input_tokens: 1500, output_tokens: 20 } },
    );
    const c = cliente(SIM);
    const a = await c.beta.messages.stream({ model: "claude-opus-5-5", max_tokens: 1000, messages: [{ role: "user", content: "hola" }] }).finalMessage();
    expect(a.stop_reason).toBe("tool_use");
    expect(a.content).toEqual([
      { type: "thinking", thinking: "Necesito las compras.", signature: "firma-1" },
      { type: "text", text: "Voy a consultar." },
      { type: "tool_use", id: "toolu_1", name: "compras_ventas", input: { fuente: "compras", por: "red" } },
    ].map((b) => expect.objectContaining(b)));
    expect(a.usage).toMatchObject({ input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 500, cache_creation_input_tokens: 300 });
    const b = await c.beta.messages.stream({ model: "claude-opus-5-5", max_tokens: 1000, messages: [{ role: "user", content: "hola" }] }).finalMessage();
    expect(b.stop_reason).toBe("end_turn");
    expect(b.content).toEqual([expect.objectContaining({ type: "text", text: "Listo: ALFA compró 10." })]);
    expect(b.usage).toMatchObject({ input_tokens: 1500, output_tokens: 20 });
    expect(peticionesClaude()).toHaveLength(2);
    expect(peticionesClaude()[0].stream).toBe(true);
  });

  it("sin cola y sin stream, contesta como siempre", async () => {
    const r = await cliente(SIM).messages.create({ model: "claude-haiku-5-5", max_tokens: 100, messages: [{ role: "user", content: "<correo>un cargo</correo>" }] });
    expect(JSON.parse((r.content[0] as { text: string }).text).importante).toBe(true);
  });
});
