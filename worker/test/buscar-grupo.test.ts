// La búsqueda de grupos de Pregúntale (budget, compras y ventas, Oficina) aguanta nombres dictados o mal escritos.
import { describe, expect, it } from "vitest";
import { buscarGrupo, clave, claveSonido, distancia } from "../src/historico";

const grupos = ["ZETA NORTE", "HL AVANTRA", "BOULEVARES", "CARLA GOMEZ RUIZ", "OMEGA SUR", "OMEGA SUR B"];
const buscar = (pedido: string, gs = grupos) => buscarGrupo(clave(pedido), gs);

describe("claveSonido", () => {
  it("junta lo que suena igual: PH/F, QU/K/C, Y/I, V/B, Z/S, H muda, letras dobles, acentos y espacios", () => {
    expect(claveSonido("Raphael Quintana")).toBe(claveSonido("RAFAEL KINTANA"));
    expect(claveSonido("Bulevares")).toBe(claveSonido("BOULEVARES"));
    expect(claveSonido("Ciclico")).toBe(claveSonido("CYCLICCO"));
    expect(claveSonido("José Hernández")).toBe(claveSonido("JOSE ERNANDES"));
  });
  it("distancia cuenta letras distintas", () => {
    expect(distancia("ABCDE", "ABXDE")).toBe(1);
    expect(distancia("ABCDE", "ABDE")).toBe(1);
    expect(distancia("ABC", "XYZ")).toBe(3);
  });
});

describe("buscarGrupo", () => {
  it("igual o contenido, como antes", () => {
    expect(buscar("zeta norte")).toBe("ZETA NORTE");
    expect(buscar("avantra")).toBe("HL AVANTRA");
  });
  it("el otro nombre del mismo subterritorio (budget ↔ portal)", () => {
    expect(buscarGrupo(clave("HL AVANTRA"), ["AVANTRA", "ZETA NORTE"])).toBe("AVANTRA");
    expect(buscarGrupo(clave("AVANTRA"), ["HL AVANTRA"])).toBe("HL AVANTRA");
  });
  it("lo dictado: mismo sonido, parte del nombre con otra ortografía, o a una letra", () => {
    expect(buscar("Bulevares")).toBe("BOULEVARES");
    expect(buscar("Carla Gomes")).toBe("CARLA GOMEZ RUIZ");
    expect(buscar("Seta Norrte")).toBe("ZETA NORTE");
    expect(buscar("Zeta Nolte")).toBe("ZETA NORTE");
  });
  it("con dos parecidos no adivina, y lo muy corto no se busca por sonido", () => {
    expect(buscarGrupo(clave("omega sur"), ["OMEGA SSUR", "OMEGA ZUR"])).toBeUndefined();
    expect(buscar("Omega Zur B")).toBe("OMEGA SUR B");
    expect(buscar("ZZ")).toBeUndefined();
    expect(buscar("Gamma Este")).toBeUndefined();
  });
});
