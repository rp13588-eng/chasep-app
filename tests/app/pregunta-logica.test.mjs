import { test } from "node:test";
import assert from "node:assert/strict";
import { preguntaLista, textoErrorPregunta, EJEMPLOS, MAX_PREGUNTA, LIMITE_PREGUNTA_MS, MAX_ANTES, sumarVuelta, cuerpoPregunta, textoUso, tablasDe, lineaFuente, estadoOrganigramaDrive } from "../../app/js/pregunta-logica.js";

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

test("pregunta: topes de la plática", () => {
  assert.equal(LIMITE_PREGUNTA_MS, 100000);
  assert.equal(MAX_ANTES, 3);
});

test("pregunta: sumarVuelta guarda 3 y tira la más vieja, sin tocar la original", () => {
  let p = [];
  for (const n of [1, 2, 3, 4]) p = sumarVuelta(p, `p${n}`, `r${n}`);
  assert.deepEqual(p.map((v) => v.pregunta), ["p2", "p3", "p4"]);
  assert.deepEqual(p[2], { pregunta: "p4", respuesta: "r4" });
  const orig = [{ pregunta: "a", respuesta: "b" }];
  assert.equal(sumarVuelta(orig, "c", "d").length, 2);
  assert.equal(orig.length, 1);
  assert.equal(sumarVuelta(undefined, "c", "d").length, 1);
});

test("pregunta: cuerpoPregunta manda antes solo si hay plática", () => {
  assert.deepEqual(cuerpoPregunta("hola", []), { texto: "hola" });
  assert.deepEqual(cuerpoPregunta("hola"), { texto: "hola" });
  const antes = [{ pregunta: "a", respuesta: "b" }];
  assert.deepEqual(cuerpoPregunta("hola", antes), { texto: "hola", antes });
});

test("pregunta: textoUso", () => {
  assert.equal(textoUso({ hoy: { preguntas: 3, costo: 0.618 }, mes: { preguntas: 41, costo: 8.1 }, tope: 60 }),
    "Hoy: 3 preguntas · ~US$0.62 · Mes: 41 · ~US$8.10");
  assert.equal(textoUso({ hoy: { preguntas: 1, costo: 0 }, mes: { preguntas: 1, costo: 0 }, tope: 60 }),
    "Hoy: 1 pregunta · ~US$0.00 · Mes: 1 · ~US$0.00");
  assert.equal(textoUso(null), "");
  assert.equal(textoUso({}), "");
});

test("pregunta: el 429 del tope dice lo que dijo el Worker", () => {
  assert.equal(textoErrorPregunta({ estado: 429, cuerpo: { error: "Llegaste al tope de hoy." } }, false), "Llegaste al tope de hoy.");
  assert.match(textoErrorPregunta({ estado: 429 }, false), /tope/);
});

test("pregunta: tablasDe deja hasta 3, tira las mal formadas y pone valores por defecto", () => {
  const t = (n) => ({ titulo: `T${n}`, columnas: ["a"], filas: [], fuente: "Budget", corte: "14 dic" });
  assert.deepEqual(tablasDe(null), []);
  assert.deepEqual(tablasDe({ tablas: "x" }), []);
  assert.equal(tablasDe({ tablas: [t(1), t(2), t(3), t(4)] }).length, 3);
  const r = tablasDe({ tablas: [null, { titulo: "sin filas", columnas: [] }, { columnas: ["a"], filas: [] }, t(1)] });
  assert.equal(r.length, 2);
  assert.equal(r[0].titulo, "");
  assert.deepEqual(r[0].faltan, []);
  assert.equal(r[1].fuente, "Budget");
  assert.equal(r[1].corte, "14 dic");
});

test("pregunta: lineaFuente junta fuente y corte, omite lo que falta", () => {
  assert.equal(lineaFuente({ fuente: "Budget", corte: "14 dic" }), "Fuente: Budget · corte 14 dic");
  assert.equal(lineaFuente({ fuente: "Budget" }), "Fuente: Budget");
  assert.equal(lineaFuente({ corte: "14 dic" }), "Corte 14 dic");
  assert.equal(lineaFuente({}), "");
  assert.equal(lineaFuente(null), "");
});

test("organigrama del Drive: cuándo se leyó y el error en palabras", () => {
  const ahora = Date.parse("2026-12-21T20:00:00Z"); // lunes 21, 14:00 CDMX
  assert.deepEqual(estadoOrganigramaDrive(null, ahora), { linea: "Aún no se ha leído. Se lee solo cada lunes a las 7:00.", error: "" });
  const bueno = { texto: "…", fecha: "2026-12-21T13:05:00Z", subs: 12, revisado: "2026-12-21T13:05:00Z", error: null };
  assert.deepEqual(estadoOrganigramaDrive(bueno, ahora), { linea: "Leído hoy 7:05 · 12 subterritorios · se actualiza cada lunes a las 7:00", error: "" });
  const mal = { ...bueno, fecha: "2026-12-14T13:05:00Z", revisado: "2026-12-21T15:05:00Z", error: "sin_permiso" };
  const e = estadoOrganigramaDrive(mal, ahora);
  assert.match(e.error, /^La última lectura \(hoy 9:05\) falló: Google no deja leer el archivo: conecta Google de nuevo en Ajustes › Correo\. Claude sigue usando el anterior\.$/);
  assert.equal(estadoOrganigramaDrive({ ...mal, fecha: null, error: "google_500" }, ahora).error, "La última lectura (hoy 9:05) falló: Google respondió con error (500).");
  assert.equal(estadoOrganigramaDrive({ ...mal, fecha: null }, ahora).linea, "Aún no se ha podido leer. Se intenta cada lunes a las 7:00.");
});
