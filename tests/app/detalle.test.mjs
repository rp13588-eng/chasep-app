import { test } from "node:test";
import assert from "node:assert/strict";

// detalle.js no toca el DOM al cargarse: aquí se prueban sus piezas sin DOM (pie, recargas y envíos).
const { guardadoPie, fuenteTarjeta, envioOcupado } = await import("../../app/js/detalle.js");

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

// --- Ronda de arreglos 1 ---

/** Una fuente con GET controlados a mano: cada `cargar()` queda abierto hasta `responder` o `fallar`. */
function prepararFuente() {
  const abiertos = [];
  const llegadas = [];
  const f = fuenteTarjeta({
    pedirTarjeta: () => new Promise((resolver, rechazar) => abiertos.push({ resolver, rechazar })),
    alLlegar: (d, primera) => llegadas.push([d.pie, primera]),
    alFallar: (err) => llegadas.push(["fallo", err.message]),
  });
  return {
    f, llegadas,
    responder: async (pie) => { abiertos.shift().resolver({ pie }); await vaciar(); },
    fallar: async () => { abiertos.shift().rechazar(new Error("sin red")); await vaciar(); },
  };
}

test("tarjeta: un GET que salió antes de aplicar la respuesta de un PATCH no pisa lo que se ve", async () => {
  const { f, llegadas, responder } = prepararFuente();
  f.cargar();
  await responder("Pie de antes");
  f.cargar(); // al volver a la app, con la red lenta
  f.cambio({ pie: "Pie editado" }); // se guardó el pie (o una marca): llegó `chasep:tarjeta`
  await responder("Pie de antes"); // el GET trae la tarjeta de antes del PATCH
  assert.deepEqual(llegadas, [["Pie de antes", true], ["Pie editado", false]]);
  // Un GET que sale después sí se aplica.
  f.cargar();
  await responder("Pie del Mac");
  assert.deepEqual(llegadas.at(-1), ["Pie del Mac", false]);
});

test("tarjeta: gana la última petición; un fallo solo se ve sin tarjeta; al salir no llega nada", async () => {
  const { f, llegadas, responder, fallar } = prepararFuente();
  f.cambio({ pie: "Antes de cargar" }); // sin tarjeta todavía: se ignora
  f.cargar();
  await fallar();
  assert.deepEqual(llegadas, [["fallo", "sin red"]]);
  f.cargar();
  await responder("Primera");
  f.cargar();
  f.cargar();
  await responder("Vieja"); // la penúltima: ya no cuenta
  await responder("Nueva");
  f.cargar();
  await fallar(); // con la tarjeta a la vista, un fallo no la quita
  assert.deepEqual(llegadas, [["fallo", "sin red"], ["Primera", true], ["Nueva", false]]);
  f.cargar();
  f.soltar(); // se salió de la vista
  await responder("Tarde");
  f.cambio({ pie: "Tarde" });
  assert.equal(llegadas.length, 3);
});

test("destinos: el destino queda ocupado (fila desactivada) mientras corre el envío; otro toque no reenvía", async () => {
  const ocupados = new Set();
  const repintados = [];
  const alCambiar = () => repintados.push([...ocupados]);
  let terminar;
  let iniciados = 0;
  const iniciar = () => { iniciados++; return new Promise((listo) => { terminar = listo; }); };

  const envio = envioOcupado(ocupados, "Grupo Norte", iniciar, alCambiar);
  assert.equal(iniciados, 1, "se llama en el acto, dentro del toque");
  assert.deepEqual([...ocupados], ["Grupo Norte"], "mientras se comparte y viaja la marca");
  assert.equal(envioOcupado(ocupados, "Grupo Norte", iniciar, alCambiar), null, "un segundo toque no reenvía");
  assert.equal(iniciados, 1);
  terminar(null);
  await envio;
  assert.deepEqual([...ocupados], []);
  assert.deepEqual(repintados, [["Grupo Norte"], []]);
  // Sin envío (el doble toque que `reenviar` ignora), no ocupa nada.
  assert.equal(envioOcupado(ocupados, "Grupo Norte", () => null, alCambiar), null);
  assert.deepEqual([...ocupados], []);
  // Si el envío falla, el destino se libera igual.
  await envioOcupado(ocupados, "Grupo Sur", () => Promise.reject(new Error("falla")), alCambiar);
  assert.deepEqual([...ocupados], []);
});
