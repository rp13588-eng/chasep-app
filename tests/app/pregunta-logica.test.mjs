import { test } from "node:test";
import assert from "node:assert/strict";
import { preguntaLista, textoErrorPregunta, EJEMPLOS, MAX_PREGUNTA } from "../../app/js/pregunta-logica.js";

test("pregunta: junta espacios y pide de 3 a 300 caracteres", () => {
  assert.equal(preguntaLista("  ¿Cómo va   el budget? "), "¿Cómo va el budget?");
  assert.equal(preguntaLista("ok"), null);
  assert.equal(preguntaLista(""), null);
  assert.equal(preguntaLista(undefined), null);
  assert.equal(preguntaLista("x".repeat(MAX_PREGUNTA)), "x".repeat(MAX_PREGUNTA));
  assert.equal(preguntaLista("x".repeat(MAX_PREGUNTA + 1)), null);
  for (const e of EJEMPLOS) assert.equal(preguntaLista(e), e);
});

test("pregunta: errores en palabras de Alejandro", () => {
  assert.match(textoErrorPregunta(null, true), /conexión/);
  assert.match(textoErrorPregunta({ estado: 503 }, false), /configurado/);
  assert.equal(textoErrorPregunta({ estado: 502, cuerpo: { error: "No pude contestar con datos seguros." } }, false), "No pude contestar con datos seguros.");
  assert.match(textoErrorPregunta({ estado: 500 }, false), /no contestó/);
});
