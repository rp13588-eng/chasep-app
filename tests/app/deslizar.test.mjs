import { test } from "node:test";
import assert from "node:assert/strict";

const { accionDeslizar } = await import("../../app/js/deslizar.js");

test("accionDeslizar (28-dic-2026): Hecho en avisos, Reenviado en por reenviar; nada en privadas, portal, hechas o reenviadas", () => {
  assert.equal(accionDeslizar({ tipo: "plaud", estado: "aviso", hecho_en: null, destinos: [] }), "Hecho");
  assert.equal(accionDeslizar({ tipo: "plaud", estado: "aviso", hecho_en: "2026-12-28T20:00:00Z", destinos: [] }), null);
  assert.equal(accionDeslizar({ tipo: "bonos", estado: "aviso", cerrada: true, destinos: [] }), null);
  assert.equal(accionDeslizar({ tipo: "budget", estado: "por_reenviar", destinos: [{ destino: "G" }] }), "Reenviado");
  assert.equal(accionDeslizar({ tipo: "budget", estado: "reenviada", destinos: [{ destino: "G" }] }), null);
  assert.equal(accionDeslizar({ tipo: "portal", estado: "por_reenviar", destinos: [{ destino: "Portal" }] }), null);
  assert.equal(accionDeslizar(null), null);
});
