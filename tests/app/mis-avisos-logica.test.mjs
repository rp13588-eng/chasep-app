import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CONCEPTOS, MAX_TEXTO, textoRegla, textoActual, validarCifra, notaAcceso, textoAviso, estadoLibre, ultimoLibre, textoListo, notaVigilancia,
  mensajeLimite, textoErrorEntender, textoErrorGuardar,
} from "../../app/js/mis-avisos-logica.js";

const base = { concepto: "budget", por: "subterritorio", equipo: "ALFA", condicion: "abajo", cifra: 70, activo: true, ultimo_aviso: null, nota: null, actual: { dato: "2026-12-10 X", etiqueta: "corte X10", valor: 64 } };

test("conceptos", () => {
  assert.deepEqual(CONCEPTOS.map((c) => c.id), ["budget", "ritmo", "compras", "financiamiento"]);
});

test("textoRegla", () => {
  assert.equal(textoRegla(base), "ALFA · budget abajo de 70 %");
  assert.equal(textoRegla({ ...base, concepto: "compras", equipo: "MEJAB", condicion: "arriba", cifra: 10.5 }), "MEJAB · compras vs año pasado arriba de 10.5 %");
});

test("textoActual: valor, sin dato, nota y avisado", () => {
  assert.equal(textoActual(base), "Corte X10: 64 %");
  assert.equal(textoActual({ ...base, actual: { dato: null, etiqueta: null, valor: null } }), "Sin dato");
  assert.equal(textoActual({ ...base, actual: { dato: "202611", etiqueta: "nov 2026", valor: null } }), "Nov 2026: sin dato");
  assert.equal(textoActual({ ...base, nota: "No encuentro a ALFA en budget" }), "No encuentro a ALFA en budget");
  assert.equal(textoActual({ ...base, ultimo_aviso: "2026-12-10T18:00:00.000Z" }), "Corte X10: 64 % · avisado 10 dic");
});

test("validarCifra", () => {
  assert.equal(validarCifra("70"), 70);
  assert.equal(validarCifra(" 70 % "), 70);
  assert.equal(validarCifra("70.5"), 70.5);
  assert.equal(validarCifra("70,5"), 70.5);
  assert.equal(validarCifra("-5"), -5);
  assert.equal(validarCifra(""), null);
  assert.equal(validarCifra("setenta"), null);
  assert.equal(validarCifra("5000"), null);
});

test("notaAcceso: activos y si avisó en las últimas 24 h", () => {
  const ahora = Date.parse("2026-12-15T12:00:00Z");
  assert.deepEqual(notaAcceso([], ahora), { nota: "Ninguno aún", aviso: false });
  assert.deepEqual(notaAcceso([base, { ...base, activo: false }], ahora), { nota: "1 activo", aviso: false });
  assert.deepEqual(notaAcceso([base, { ...base, ultimo_aviso: "2026-12-15T02:00:00Z" }], ahora), { nota: "2 activos", aviso: true });
});

test("textoRegla de ritmo", () => {
  assert.equal(textoRegla({ ...base, concepto: "ritmo", cifra: 90 }), "ALFA · budget vs ritmo abajo de 90 %");
});

// ---------- Avisos libres ----------

const libre = { id: 2, clase: "libre", texto: "avísame si ALFA baja de lugar", entendido: "Te aviso si ALFA baja de lugar en el ranking.", activo: true, cumple: false, motivo: null, motivo_aviso: null, ultimo_aviso: null, opinable: false, actual: null };

test("textoAviso: la regla como siempre, el libre con lo que entendió Claude", () => {
  assert.equal(textoAviso({ ...base, clase: "regla" }), textoRegla(base));
  assert.equal(textoAviso(base), textoRegla(base));
  assert.equal(textoAviso(libre), "Te aviso si ALFA baja de lugar en el ranking.");
});

test("estadoLibre", () => {
  assert.equal(estadoLibre({ cumple: false }), "Sin novedad");
  assert.equal(estadoLibre({ cumple: false, motivo: "lo de antes" }), "Sin novedad");
  assert.equal(estadoLibre({ cumple: true, motivo: "X" }), "Se cumple: X");
  assert.equal(estadoLibre({ cumple: true, motivo: null }), "Se cumple");
});

test("ultimoLibre: la fecha, y lo que decía el push si no es lo que ya dice el estado", () => {
  const avisado = { ...libre, ultimo_aviso: "2026-12-14T18:00:00.000Z" };
  assert.equal(ultimoLibre(libre), null);
  assert.equal(ultimoLibre(avisado), "Último aviso 14 dic");
  assert.equal(ultimoLibre({ ...avisado, cumple: true, motivo: "ALFA va 4.º", motivo_aviso: "ALFA va 4.º" }), "Último aviso 14 dic");
  assert.equal(ultimoLibre({ ...avisado, cumple: true, motivo: "ALFA va 5.º", motivo_aviso: "ALFA va 4.º" }), "Último aviso 14 dic: ALFA va 4.º");
  assert.equal(ultimoLibre({ ...avisado, cumple: false, motivo: "ALFA va 4.º", motivo_aviso: "ALFA va 4.º" }), "Último aviso 14 dic: ALFA va 4.º");
});

test("textoListo: espacios juntados, de 3 a 200 caracteres", () => {
  assert.equal(MAX_TEXTO, 200);
  assert.equal(textoListo("  avísame \n si ALFA baja "), "avísame si ALFA baja");
  assert.equal(textoListo(" ab "), null);
  assert.equal(textoListo(null), null);
  assert.equal(textoListo("a".repeat(200))?.length, 200);
  assert.equal(textoListo("a".repeat(201)), null);
});

test("notaVigilancia", () => {
  assert.equal(notaVigilancia({ claude: true, pausado: false }), null);
  assert.equal(notaVigilancia(undefined), null);
  assert.equal(notaVigilancia({ claude: false, pausado: true }), "Los avisos libres necesitan a Claude");
  assert.equal(notaVigilancia({ claude: true, pausado: true }), "Pausados hasta mañana: se llegó al tope del día");
});

test("mensajes de error", () => {
  assert.equal(mensajeLimite, "Llegaste a 50 avisos: quita uno primero.");
  assert.equal(textoErrorEntender({ estado: 503, cuerpo: { error: "sin_claude" } }), "Claude no está disponible");
  assert.equal(textoErrorEntender({ estado: 502, cuerpo: { error: "claude" } }), "No se pudo entender; intenta otra vez");
  assert.equal(textoErrorEntender(new Error("Sin conexión")), "No se pudo entender; intenta otra vez");
  assert.equal(textoErrorGuardar({ estado: 409, cuerpo: { error: "limite" } }, false), mensajeLimite);
  assert.equal(textoErrorGuardar({ estado: 404, cuerpo: { error: "equipo" } }, false), "No encuentro ese equipo en los datos.");
  assert.equal(textoErrorGuardar(new Error(), true), "Sin conexión: no se guardó.");
  assert.equal(textoErrorGuardar({ estado: 400, cuerpo: { error: "datos" } }, false), "No se pudo guardar.");
});

test("notaAcceso cuenta reglas y libres, y un libre recién avisado también va en azul", () => {
  const ahora = Date.parse("2026-12-15T12:00:00Z");
  assert.deepEqual(notaAcceso([{ ...base, clase: "regla" }, libre], ahora), { nota: "2 activos", aviso: false });
  assert.deepEqual(notaAcceso([base, { ...libre, ultimo_aviso: "2026-12-15T02:00:00Z" }], ahora), { nota: "2 activos", aviso: true });
});
