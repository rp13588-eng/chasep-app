import { describe, expect, it } from "vitest";
import { renderizarPie, resumenAviso } from "../src/pie";

describe("renderizarPie", () => {
  it("reemplaza las variables y quita las líneas que quedan con una variable sin valor", () => {
    expect(renderizarPie("📄 *Reporte* · corte <fecha>\n🔎 Dashboard: <link>", { fecha: "1 dic 2026" })).toBe(
      "📄 *Reporte* · corte 1 dic 2026",
    );
  });

  it("una plantilla de una sola variable", () => {
    expect(renderizarPie("<nombre>", { nombre: "a.pdf" })).toBe("a.pdf");
  });

  it("un valor que trae <...> no borra su línea", () => {
    expect(renderizarPie("<nombre>", { nombre: "Corte <final>.pdf" })).toBe("Corte <final>.pdf");
  });

  it("una sola pasada: un valor que trae otra <clave> no se vuelve a sustituir", () => {
    expect(renderizarPie("<nombre> · <fecha>", { nombre: "Corte <fecha>.pdf", fecha: "1 dic 2026" })).toBe(
      "Corte <fecha>.pdf · 1 dic 2026",
    );
  });

  it("un valor vacío o de solo espacios cuenta como faltante", () => {
    expect(renderizarPie("📄 *Reporte* · corte <fecha>\n🔎 Dashboard: <link>", { fecha: "1 dic 2026", link: "" })).toBe(
      "📄 *Reporte* · corte 1 dic 2026",
    );
    expect(renderizarPie("<nombre>", { nombre: "  " })).toBe("");
  });
});

describe("resumenAviso", () => {
  const PLAUD = "🎙️ *Nueva nota:* Planeación brindis: ceremonia, premiaciones y coordinación\n5 acciones listas para revisar\n👉 https://claude.ai/artifact/abc123";

  it("da las líneas del pie sin las marcas de WhatsApp y sin la línea que es solo un link", () => {
    expect(resumenAviso(PLAUD)).toBe("🎙️ Nueva nota: Planeación brindis: ceremonia, premiaciones y coordinación\n5 acciones listas para revisar");
  });

  it("quita negritas, cursivas y tachado, pero no toca un nombre con guiones bajos ni una cuenta", () => {
    expect(resumenAviso("⚠️ *Reporte de compras no salió completo*: _falló_ ~el push~")).toBe("⚠️ Reporte de compras no salió completo: falló el push");
    expect(resumenAviso("Revisa chasep_interno y otra_cosa: 5*3*2")).toBe("Revisa chasep_interno y otra_cosa: 5*3*2");
  });

  it("se queda con tres líneas, salta las vacías y conserva un link que va dentro de una frase", () => {
    expect(resumenAviso("uno\n\n  dos  \ntres\ncuatro")).toBe("uno\ndos\ntres");
    expect(resumenAviso("Mira https://ejemplo.com/a y dime")).toBe("Mira https://ejemplo.com/a y dime");
  });

  it("corta un texto largo con puntos suspensivos", () => {
    const r = resumenAviso("a".repeat(500))!;
    expect(r).toHaveLength(240);
    expect(r.endsWith("…")).toBe(true);
  });

  it("sin texto que mostrar da null", () => {
    expect(resumenAviso(null)).toBeNull();
    expect(resumenAviso("")).toBeNull();
    expect(resumenAviso("👉 https://claude.ai/artifact/abc123\n   ")).toBeNull();
  });
});
