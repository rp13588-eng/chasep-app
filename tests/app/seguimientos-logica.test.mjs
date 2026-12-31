import { test } from "node:test";
import assert from "node:assert/strict";
import { BORRADOR, borradorSeguir, textoEstado, textoHistorial } from "../../app/js/seguimientos-logica.js";

test("BORRADOR", () => assert.equal(BORRADOR, "chasep.seguir-borrador"));

test("borradorSeguir: nombre, solo correo, sin asunto y recorte", () => {
  assert.equal(borradorSeguir({ nombre: "Tienda", correo: "envios@tienda.ejemplo" }, "Tu pedido 123"), "Tienda: Tu pedido 123");
  assert.equal(borradorSeguir({ nombre: "", correo: "envios@tienda.ejemplo" }, "Tu pedido"), "envios@tienda.ejemplo: Tu pedido");
  assert.equal(borradorSeguir({ nombre: "Tienda" }, "   "), "Tienda: (sin asunto)");
  assert.equal(borradorSeguir(undefined, "Hola"), "Hola");
  const largo = borradorSeguir({ nombre: "Tienda" }, "x".repeat(300));
  assert.equal(largo.length, 200);
  assert.ok(largo.startsWith("Tienda: x"));
});

test("textoEstado: los cuatro estados", () => {
  const s = { estado: "siguiendo", vence: "2027-01-29T18:00:00.000Z", motivo_fin: null };
  assert.equal(textoEstado(s), "Siguiendo · vence 29 ene");
  assert.equal(textoEstado({ ...s, estado: "termino", motivo_fin: "✅ Tu pedido se entregó" }), "Terminó: ✅ Tu pedido se entregó");
  assert.equal(textoEstado({ ...s, estado: "vencio" }), "Venció");
  assert.equal(textoEstado({ ...s, estado: "apagado" }), "Apagado");
});

test("textoHistorial: fecha, cuenta y qué pasó", () => {
  const h = { recibido: "2026-12-30T03:03:55.000Z", cuenta: "icloud", titulo: "🚚 Va en camino", que_paso: "Salió hoy." };
  assert.equal(textoHistorial(h), "29 dic · iCloud · 🚚 Va en camino");
  assert.equal(textoHistorial({ ...h, cuenta: "gmail", titulo: null }), "29 dic · Gmail · Novedad");
});
