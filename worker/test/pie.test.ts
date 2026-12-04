import { describe, expect, it } from "vitest";
import { renderizarPie } from "../src/pie";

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
