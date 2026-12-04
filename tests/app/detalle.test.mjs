import { test } from "node:test";
import assert from "node:assert/strict";

// detalle.js no toca el DOM al cargarse: aquí se prueba solo el guardado del pie.
const { guardadoPie } = await import("../../app/js/detalle.js");

const vaciar = () => new Promise((r) => setImmediate(r));

/** Un guardado con `enviar` controlado a mano: cada envío queda abierto hasta `responder` o `fallar`. */
function preparar(guardado = "Pie original") {
  const enviados = [];
  const abiertos = [];
  const estados = [];
  const g = guardadoPie({
    guardado,
    enviar: (texto) => {
      enviados.push(texto);
      return new Promise((resolver, rechazar) => abiertos.push({ resolver, rechazar }));
    },
    alEstado: (e) => estados.push(e),
  });
  return {
    g, enviados, estados,
    responder: async (pie) => { abiertos.shift().resolver(pie); await vaciar(); },
    fallar: async () => { abiertos.shift().rechazar(new Error("sin red")); await vaciar(); },
  };
}

test("pie: manda una sola vez, 1 s después de la última tecla y con el último texto", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados } = preparar();
  g.escribir("Pie nuevo");
  t.mock.timers.tick(500);
  g.escribir("Pie nuevo del día");
  t.mock.timers.tick(999);
  assert.deepEqual(enviados, []);
  t.mock.timers.tick(1);
  assert.deepEqual(enviados, ["Pie nuevo del día"]);
});

test("pie: si no cambió no manda nada (tampoco si es igual en NFC)", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados } = preparar("Mañana");
  g.escribir("Mañana");
  t.mock.timers.tick(2000);
  g.escribir("Mañana!");
  g.escribir("Mañana");
  t.mock.timers.tick(2000);
  g.ahora();
  assert.deepEqual(enviados, []);
  assert.equal(g.pendiente(), false);
});

test("pie: una petición a la vez; lo escrito mientras viaja se manda al terminar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados, estados, responder } = preparar();
  g.escribir("A");
  t.mock.timers.tick(1000);
  assert.deepEqual(enviados, ["A"]);
  assert.equal(estados.at(-1), "guardando");
  g.escribir("AB");
  t.mock.timers.tick(1000); // vence mientras viaja la primera: espera
  assert.deepEqual(enviados, ["A"]);
  await responder("A");
  assert.deepEqual(enviados, ["A", "AB"]);
  await responder("AB");
  assert.equal(estados.at(-1), "guardado");
  assert.equal(g.pendiente(), false);
});

test("pie: ahora() manda lo pendiente sin esperar (al salir de la vista o pasar a segundo plano)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados, responder } = preparar();
  g.escribir("Cambio de último momento");
  assert.equal(g.pendiente(), true);
  g.ahora();
  assert.deepEqual(enviados, ["Cambio de último momento"]);
  t.mock.timers.tick(2000);
  assert.equal(enviados.length, 1, "el temporizador ya no manda otra vez");
  await responder("Cambio de último momento");
  g.ahora();
  assert.equal(enviados.length, 1);
});

test("pie: un fallo deja el cambio pendiente y el siguiente intento lo manda", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados, estados, fallar, responder } = preparar();
  g.escribir("Sin red");
  t.mock.timers.tick(1000);
  await fallar();
  assert.equal(estados.at(-1), "error");
  assert.equal(g.pendiente(), true);
  g.ahora();
  assert.deepEqual(enviados, ["Sin red", "Sin red"]);
  await responder("Sin red");
  assert.equal(g.pendiente(), false);
});

test("pie: si el servidor guardó otro texto, no se vuelve a mandar (sin bucle)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados, estados, responder } = preparar();
  g.escribir("Hola ");
  t.mock.timers.tick(1000);
  await responder("Hola");
  assert.deepEqual(enviados, ["Hola "]);
  assert.equal(estados.at(-1), "guardado");
  assert.equal(g.pendiente(), false);
  // Lo que se escriba después sí se manda.
  g.escribir("Hola de nuevo");
  t.mock.timers.tick(1000);
  assert.deepEqual(enviados, ["Hola ", "Hola de nuevo"]);
});

test("pie: el del servidor solo reemplaza al texto si no hay cambios sin guardar", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados, responder } = preparar();
  // sin cambios: se toma el del servidor (p. ej. el watcher lo actualizó)
  assert.equal(g.servidor("Pie del watcher"), "Pie del watcher");
  g.escribir("Pie del watcher");
  t.mock.timers.tick(1000);
  assert.deepEqual(enviados, []);
  // con cambios sin guardar, se conserva lo escrito
  g.escribir("Lo mío");
  assert.equal(g.servidor("Otro"), null);
  t.mock.timers.tick(1000);
  assert.deepEqual(enviados, ["Lo mío"]);
  // mientras viaja, tampoco
  assert.equal(g.servidor("Otro"), null);
  await responder("Lo mío");
  assert.equal(g.servidor("Lo mío"), "Lo mío");
});

test("pie: soltar() quita el temporizador", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { g, enviados } = preparar();
  g.escribir("A medias");
  g.soltar();
  t.mock.timers.tick(5000);
  assert.deepEqual(enviados, []);
});
