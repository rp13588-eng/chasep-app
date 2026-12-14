import { test } from "node:test";
import assert from "node:assert/strict";
import {
  textoHorario, textoSemaforo, cuandoProxima, cuandoLlego, ordenarEstado, resumenEstado,
  leerDiasMes, textoDiasMes, leerHoras, borradorHorario, leerBorradorHorario, ubicarErrorHorarios, textoTolerancia,
} from "../../app/js/logica.js";

// Domingo 6-dic-2026. CDMX es UTC−6 fijo: las 17:05 son las 23:05Z.
const DOM_1730 = Date.parse("2026-12-06T23:30:00Z");
const semana = (dias, ...horas) => ({ tipo: "x", vigilar: true, cada: "semana", dias, horas });
const mes = (dias, ...horas) => ({ tipo: "x", vigilar: true, cada: "mes", dias, horas });

test("textoHorario: días de la semana, rangos y horas sin cero a la izquierda", () => {
  assert.equal(textoHorario(semana([0, 3], "17:05")), "Dom y mié · 17:05");
  assert.equal(textoHorario(semana([1, 2, 3, 4, 5, 6], "11:25", "19:25")), "Lun a sáb · 11:25 y 19:25");
  assert.equal(textoHorario(semana([0, 1, 2, 3, 4, 5, 6], "21:39")), "Todos los días · 21:39");
  assert.equal(textoHorario(semana([1], "09:28")), "Lun · 9:28");
  assert.equal(textoHorario(semana([2], "09:00")), "Mar · 9:00");
  assert.equal(textoHorario(semana([3, 0], "17:05")), "Dom y mié · 17:05", "el orden recibido no cambia el texto");
  assert.equal(textoHorario(semana([1, 2, 4], "08:00", "12:00", "16:00")), "Lun, mar y jue · 8:00, 12:00 y 16:00");
  assert.equal(textoHorario(semana([0, 1, 2, 3, 5], "00:15")), "Dom a mié y vie · 0:15");
});

test("textoHorario: días del mes, con último y penúltimo", () => {
  assert.equal(textoHorario(mes([1, 10, 20], "10:49")), "Días 1, 10 y 20 · 10:49");
  assert.equal(textoHorario(mes([14, -2], "16:56")), "Día 14 y penúltimo · 16:56");
  assert.equal(textoHorario(mes([1], "08:49")), "Día 1 · 8:49");
  assert.equal(textoHorario(mes([-1], "18:00")), "Último día · 18:00");
  assert.equal(textoHorario(mes([-1, -2], "18:00")), "Penúltimo y último día · 18:00");
  assert.equal(textoHorario(null), "");
});

const fila = (semaforo, extra = {}) => ({
  tipo: "budget", nombre: "Budget", horario: semana([0, 3], "17:05"), ultima: null,
  esperada: "2026-12-06T23:05:00Z", llegada: null, proxima: "2026-12-09T23:05:00Z", semaforo, ...extra,
});

test("textoSemaforo: cada color con su texto y la hora de CDMX", () => {
  assert.equal(textoSemaforo(fila("verde", { llegada: "2026-12-06T23:12:00Z" }), DOM_1730), "Llegó a tiempo · 17:12");
  assert.equal(textoSemaforo(fila("amarillo", { llegada: "2026-12-07T00:20:00Z" }), Date.parse("2026-12-07T00:30:00Z")), "Llegó tarde · 18:20");
  assert.equal(textoSemaforo(fila("amarillo"), Date.parse("2026-12-06T23:10:00Z")), "Se espera desde las 17:05");
  assert.equal(textoSemaforo(fila("rojo"), Date.parse("2026-12-06T23:40:00Z")), "No llegó · se esperaba a las 17:05");
});

test("textoSemaforo: los tres grises", () => {
  assert.equal(textoSemaforo(fila("gris", { horario: null, esperada: null, proxima: null }), DOM_1730), "Sin horario");
  assert.equal(textoSemaforo(fila("gris", { horario: { ...semana([0, 3], "17:05"), vigilar: false } }), DOM_1730), "Sin vigilar");
  assert.equal(textoSemaforo(fila("gris"), DOM_1730), "Aún sin corrida vigilada");
});

test("textoSemaforo: si la llegada o la esperada no son de hoy, lleva el día corto", () => {
  const miercoles = Date.parse("2026-12-09T18:00:00Z");
  const lunes928 = "2026-12-07T15:28:00Z";
  assert.equal(textoSemaforo(fila("rojo", { esperada: lunes928 }), miercoles), "No llegó · se esperaba el lun a las 9:28");
  assert.equal(textoSemaforo(fila("verde", { esperada: lunes928, llegada: "2026-12-07T15:31:00Z" }), miercoles), "Llegó a tiempo · lun 9:31");
  assert.equal(textoSemaforo(fila("amarillo", { esperada: lunes928, llegada: "2026-12-07T18:02:00Z" }), miercoles), "Llegó tarde · lun 12:02");
  // Una corrida de las 23:50 vista a las 0:10 del día siguiente.
  assert.equal(textoSemaforo(fila("amarillo", { esperada: "2026-12-07T05:50:00Z" }), Date.parse("2026-12-07T06:10:00Z")), "Se espera desde el dom a las 23:50");
  // Más de una semana atrás (un horario mensual): la fecha, no el día de la semana.
  assert.equal(textoSemaforo(fila("rojo", { esperada: "2026-11-20T16:49:00Z" }), DOM_1730), "No llegó · se esperaba el 20 nov a las 10:49");
});

test("textoSemaforo: la una va en singular y no truena si falta un dato", () => {
  assert.equal(textoSemaforo(fila("rojo", { esperada: "2026-12-06T07:05:00Z" }), DOM_1730), "No llegó · se esperaba a la 1:05");
  assert.equal(textoSemaforo(fila("amarillo", { esperada: "2026-12-06T07:05:00Z" }), DOM_1730), "Se espera desde la 1:05");
  assert.equal(textoSemaforo(fila("verde"), DOM_1730), "Llegó a tiempo");
  assert.equal(textoSemaforo(fila("rojo", { esperada: null }), DOM_1730), "No llegó");
});

test("cuandoProxima: hoy, mañana o el día con su fecha; sin próxima, vacío", () => {
  assert.equal(cuandoProxima("2026-12-07T01:25:00Z", DOM_1730), "hoy 19:25");
  assert.equal(cuandoProxima("2026-12-07T15:28:00Z", DOM_1730), "mañana 9:28");
  assert.equal(cuandoProxima("2026-12-09T23:05:00Z", DOM_1730), "mié 9 dic 17:05");
  assert.equal(cuandoProxima("2027-01-01T14:49:00Z", DOM_1730), "vie 1 ene 8:49");
  assert.equal(cuandoProxima(null, DOM_1730), "");
});

test("cuandoLlego: hoy, ayer, el día de la semana o la fecha, con la hora sin cero", () => {
  assert.equal(cuandoLlego("2026-12-06T23:12:00Z", DOM_1730), "hoy 17:12");
  assert.equal(cuandoLlego("2026-12-06T03:39:00Z", DOM_1730), "ayer 21:39");
  assert.equal(cuandoLlego("2026-12-02T15:28:00Z", DOM_1730), "mié 9:28");
  assert.equal(cuandoLlego("2026-11-20T16:49:00Z", DOM_1730), "20 nov 10:49");
});

test("ordenarEstado: rojos, amarillos, verdes y grises; dentro de cada grupo, el orden recibido", () => {
  const filas = [["a", "verde"], ["b", "gris"], ["c", "rojo"], ["d", "amarillo"], ["e", "verde"], ["f", "rojo"], ["g", "gris"], ["h", "amarillo"]]
    .map(([tipo, semaforo]) => ({ tipo, semaforo }));
  const copia = structuredClone(filas);
  assert.deepEqual(ordenarEstado(filas).map((f) => f.tipo), ["c", "f", "d", "h", "a", "e", "b", "g"]);
  assert.deepEqual(filas, copia, "no cambia la lista recibida");
});

test("resumenEstado: una línea con lo que falta, o que todo llegó", () => {
  const filas = (...colores) => colores.map((semaforo) => ({ semaforo }));
  assert.equal(resumenEstado(filas("verde", "verde", "gris")), "Todo llegó a tiempo");
  assert.equal(resumenEstado(filas("rojo", "amarillo", "amarillo", "verde")), "1 no llegó · 2 atrasadas");
  assert.equal(resumenEstado(filas("rojo", "rojo", "amarillo")), "2 no llegaron · 1 atrasada");
  assert.equal(resumenEstado(filas("amarillo", "gris")), "1 atrasada");
  assert.equal(resumenEstado(filas("gris", "gris")), "Aún sin corridas vigiladas");
});

test("leerDiasMes y textoDiasMes: números del 1 al 31, último y penúltimo", () => {
  assert.deepEqual(leerDiasMes("1, 10, 20, penúltimo"), [1, 10, 20, -2]);
  assert.deepEqual(leerDiasMes("Último, penultimo ,14"), [14, -2, -1]);
  assert.deepEqual(leerDiasMes("ultimo"), [-1]);
  assert.deepEqual(leerDiasMes("20 10 y 1, 10"), [1, 10, 20], "sin repetidos y en orden");
  for (const malo of ["", "  ", "0", "32", "1, x", "1.5", "antepenúltimo", "-1"]) assert.equal(leerDiasMes(malo), null, malo);
  assert.equal(textoDiasMes([1, 10, 20, -2]), "1, 10, 20, penúltimo");
  assert.equal(textoDiasMes([-1, 14]), "14, último");
});

test("leerHoras: de 1 a 4 horas HH:MM; «9:28» se normaliza a «09:28»", () => {
  assert.deepEqual(leerHoras("11:25, 19:25"), ["11:25", "19:25"]);
  assert.deepEqual(leerHoras("9:28"), ["09:28"]);
  assert.deepEqual(leerHoras("19:25 y 11:25, 11:25"), ["11:25", "19:25"], "sin repetidas y en orden");
  assert.deepEqual(leerHoras("0:00, 6:00, 12:00, 23:59"), ["00:00", "06:00", "12:00", "23:59"]);
  for (const mala of ["", "25:00", "24:00", "9:60", "9", "9:5", "nueve", "1:00, 2:00, 3:00, 4:00, 5:00"]) assert.equal(leerHoras(mala), null, mala);
});

test("borradorHorario y leerBorradorHorario: ida y vuelta de lo que guarda el Worker", () => {
  const budget = { tipo: "budget", vigilar: true, cada: "semana", dias: [0, 3], horas: ["17:05"] };
  const quincena = { tipo: "quincena", vigilar: false, cada: "mes", dias: [14, -2], horas: ["16:56"] };
  assert.deepEqual(borradorHorario("budget", budget),
    { tipo: "budget", cada: "semana", vigilar: true, diasSemana: [0, 3], diasMes: "", horas: "17:05", tolerancia: 30, excepto: "" });
  assert.deepEqual(borradorHorario("quincena", quincena),
    { tipo: "quincena", cada: "mes", vigilar: false, diasSemana: [], diasMes: "14, penúltimo", horas: "16:56", tolerancia: 30, excepto: "" });
  assert.deepEqual(leerBorradorHorario(borradorHorario("budget", budget)), { horario: budget });
  assert.deepEqual(leerBorradorHorario(borradorHorario("quincena", quincena)), { horario: quincena });
  // Sin horario: vigilar queda encendido para cuando se le ponga uno.
  assert.deepEqual(borradorHorario("avisos", null),
    { tipo: "avisos", cada: "", vigilar: true, diasSemana: [], diasMes: "", horas: "", tolerancia: 30, excepto: "" });
  assert.deepEqual(leerBorradorHorario(borradorHorario("avisos", null)), { horario: null });
});

test("tolerancia y días en que no corre: ida y vuelta, y solo viajan si dicen algo", () => {
  const interno = { tipo: "chasep_interno", vigilar: true, cada: "semana", dias: [1], horas: ["09:28"], tolerancia: 120, excepto: [1] };
  const borrador = borradorHorario("chasep_interno", interno);
  assert.equal(borrador.tolerancia, 120);
  assert.equal(borrador.excepto, "1");
  assert.deepEqual(leerBorradorHorario(borrador), { horario: interno });
  assert.equal(textoHorario(interno), "Lun · 9:28 · excepto día 1");
  assert.equal(textoHorario({ ...interno, excepto: [1, 15, -1] }), "Lun · 9:28 · excepto días 1, 15 y último");

  // El select entrega texto; 30 y el campo vacío no viajan.
  assert.deepEqual(leerBorradorHorario({ ...borrador, tolerancia: "30", excepto: "  " }).horario,
    { tipo: "chasep_interno", vigilar: true, cada: "semana", dias: [1], horas: ["09:28"] });
  assert.deepEqual(leerBorradorHorario({ ...borrador, excepto: "1, último" }).horario.excepto, [1, -1]);
  assert.equal(leerBorradorHorario({ ...borrador, excepto: "día uno" }).campo, "excepto");

  // En un horario por mes no hay excepciones: lo que hubiera en el campo no viaja.
  const hycite = { tipo: "hycite", vigilar: true, cada: "mes", dias: [1, 10, 20], horas: ["10:49"], tolerancia: 120 };
  assert.deepEqual(leerBorradorHorario({ ...borradorHorario("hycite", hycite), excepto: "1" }), { horario: hycite });

  assert.equal(textoTolerancia(30), "30 min");
  assert.equal(textoTolerancia(60), "1 h");
  assert.equal(textoTolerancia(120), "2 h");
  assert.equal(textoTolerancia(90), "1 h 30 min");
  assert.equal(textoTolerancia(undefined), "30 min");
});

test("leerBorradorHorario: dice qué campo falta antes de mandar nada", () => {
  const b = (cambios) => ({ ...borradorHorario("kof", null), cada: "semana", diasSemana: [1], horas: "8:49", ...cambios });
  assert.deepEqual(leerBorradorHorario(b({})).horario, { tipo: "kof", vigilar: true, cada: "semana", dias: [1], horas: ["08:49"] });
  assert.equal(leerBorradorHorario(b({ diasSemana: [] })).campo, "dias");
  assert.equal(leerBorradorHorario(b({ horas: "25:00" })).campo, "horas");
  assert.equal(leerBorradorHorario(b({ horas: "" })).campo, "horas");
  assert.equal(leerBorradorHorario(b({ cada: "mes", diasMes: "40" })).campo, "dias");
  assert.match(leerBorradorHorario(b({ cada: "mes", diasMes: "" })).error, /penúltimo/);
  assert.deepEqual(leerBorradorHorario(b({ cada: "mes", diasMes: "1", diasSemana: [3, 1] })).horario.dias, [1], "en «cada mes» no cuentan los días de la semana");
  assert.deepEqual(leerBorradorHorario(b({ diasSemana: [6, 1, 1] })).horario.dias, [1, 6]);
});

test("ubicarErrorHorarios: el campo de un 400 de PUT /horarios → tipo y campo", () => {
  assert.deepEqual(ubicarErrorHorarios("horarios.budget.horas"), { tipo: "budget", campo: "horas" });
  assert.deepEqual(ubicarErrorHorarios("horarios.tmr_recordatorio.dias"), { tipo: "tmr_recordatorio", campo: "dias" });
  assert.deepEqual(ubicarErrorHorarios("horarios.budget.cada"), { tipo: "budget", campo: "cada" });
  assert.deepEqual(ubicarErrorHorarios("horarios.budget"), { tipo: "budget", campo: "general" });
  assert.deepEqual(ubicarErrorHorarios("horarios"), { general: true });
  assert.deepEqual(ubicarErrorHorarios(undefined), { general: true });
});

// --- La vista ---

// DOM de juguete: lo justo para `h()`, `icono()` y la vista de Estado.
globalThis.Node = class {};
class Nodo extends globalThis.Node {
  constructor(etiqueta) {
    super();
    Object.assign(this, { etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "", hidden: false, isConnected: true });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); }
  append(...n) { this.hijos.push(...n); }
  replaceChildren(...n) { this.hijos = n; }
  get textContent() { return texto(this); }
  set textContent(t) { this.hijos = [{ t: String(t) }]; }
}
// `document` con eventos de verdad, y la cuenta de quién sigue oyendo `visibilitychange`.
const doc = new EventTarget();
const oyentesDoc = new Set();
globalThis.document = Object.assign(doc, {
  hidden: false,
  createElement: (e) => new Nodo(e), createElementNS: (_, e) => new Nodo(e), createTextNode: (t) => ({ t }),
  addEventListener(tipo, f) { oyentesDoc.add(f); EventTarget.prototype.addEventListener.call(doc, tipo, f); },
  removeEventListener(tipo, f) { oyentesDoc.delete(f); EventTarget.prototype.removeEventListener.call(doc, tipo, f); },
});
// El espacio duro (para que un renglón no empiece con "·") se lee como un espacio.
const texto = (n) => (n.t ?? (n.hijos ?? []).map(texto).join("")).replace(/\u00A0/g, " ");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));
const deClase = (n, clase) => buscar(n, (x) => typeof x.className === "string" && x.className.split(" ").includes(clase));

// Sesión, eventos y red. El reloj de la vista (cada minuto) no debe dejar vivo el proceso de la prueba.
globalThis.localStorage = { getItem: () => JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" }), setItem() {}, removeItem() {} };
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.removeEventListener = et.removeEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);
const setIntervalReal = globalThis.setInterval;
globalThis.setInterval = (...a) => setIntervalReal(...a).unref();

const peticiones = [];
let responder = () => ({ ahora: "2026-12-07T03:45:00Z", filas: [] });
globalThis.fetch = async (url, op) => {
  peticiones.push({ ruta: new URL(url).pathname, sesion: op.headers.Authorization });
  const datos = responder(); // puede lanzar: sin red
  return new Response(JSON.stringify(datos.cuerpo ?? datos), { status: datos.status ?? 200 });
};
const sinRed = () => { throw new TypeError("Failed to fetch"); };
const esperar = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

// Domingo 6-dic-2026, 21:45 en CDMX.
const AHORA = "2026-12-07T03:45:00Z";
const todosLosDias = semana([0, 1, 2, 3, 4, 5, 6], "21:39");
const estado = {
  ahora: AHORA,
  filas: [
    {
      tipo: "budget", nombre: "Budget", horario: semana([0, 3], "17:05"), semaforo: "verde",
      ultima: { id: "budget-D-2026-12-06", titulo: "Corte budget domingo", en: "2026-12-06T23:12:00Z" },
      esperada: "2026-12-06T23:05:00Z", llegada: "2026-12-06T23:12:00Z", proxima: "2026-12-09T23:05:00Z",
    },
    {
      tipo: "icebreakers", nombre: "Icebreakers", horario: semana([1, 2, 3, 4, 5, 6], "11:25", "19:25"), semaforo: "rojo",
      ultima: { id: "ice 5/dic", titulo: "Icebreakers sábado", en: "2026-12-05T17:27:00Z" },
      esperada: "2026-12-06T01:25:00Z", llegada: null, proxima: "2026-12-07T17:25:00Z",
    },
    {
      tipo: "smartick", nombre: "Smartick", horario: todosLosDias, semaforo: "amarillo",
      ultima: { id: "smartick-05", titulo: "Smartick sábado", en: "2026-12-06T03:40:00Z" },
      esperada: "2026-12-07T03:39:00Z", llegada: null, proxima: "2026-12-08T03:39:00Z",
    },
    { tipo: "avisos", nombre: "Avisos", horario: null, semaforo: "gris", ultima: null, esperada: null, llegada: null, proxima: null },
  ],
};
const filasDe = (vista) => buscar(vista, (n) => n.etiqueta === "li").map((li) => ({
  tipo: li.attrs["data-tipo"],
  punto: deClase(li, "semaforo")[0].className,
  nombre: texto(deClase(li, "estado-nombre")[0]),
  estado: texto(deClase(li, "estado-texto")[0]),
  lineas: deClase(li, "estado-linea").map(texto),
  enlace: buscar(li, (n) => n.etiqueta === "a")[0]?.attrs.href ?? null,
}));
const mensaje = (vista) => texto(deClase(vista, "texto-suave")[0] ?? {});
const reintentar = (vista) => buscar(vista, (n) => n.etiqueta === "button" && texto(n) === "Reintentar")[0];
/** Como cuando app.js pone otra vista: la vista se da cuenta en el siguiente evento y quita sus oyentes. */
function desmontar(...vistas) {
  for (const v of vistas) v.isConnected = false;
  doc.dispatchEvent(new Event("visibilitychange"));
}

const { vistaEstado } = await import("../../app/js/estado.js");
const { analizar } = await import("../../app/js/rutas.js");

test("rutas: #/estado es una ruta de la app", () => {
  assert.deepEqual(analizar("#/estado"), { nombre: "estado", id: null });
  assert.deepEqual(analizar("#/reporte/Reportes%20CHASEP"), { nombre: "reporte", id: "Reportes CHASEP" });
  assert.deepEqual(analizar("#/reporte"), { nombre: "inicio", id: null }, "sin grupo, al inicio");
});

test("estado: una fila por tipo, primero lo que falta, cada punto con su texto", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(AHORA) });
  responder = () => estado;
  const vista = vistaEstado();
  assert.equal(deClase(vista, "esqueleto").length, 1, "mientras carga, el esqueleto");
  assert.equal(texto(deClase(vista, "solo-lectores")[0]), "Cargando…");
  await esperar();
  assert.deepEqual(peticiones.at(-1), { ruta: "/estado", sesion: "Bearer t" });
  assert.equal(texto(buscar(vista, (n) => n.etiqueta === "h1")[0]), "Estado");
  assert.equal(texto(deClase(vista, "estado-resumen")[0]), "1 no llegó · 1 atrasada");
  assert.deepEqual(filasDe(vista), [
    {
      tipo: "icebreakers", punto: "semaforo semaforo-rojo", nombre: "Icebreakers", estado: "No llegó · se esperaba el sáb a las 19:25",
      lineas: ["Última: Icebreakers sábado · ayer 11:27", "Próxima: mañana 11:25 · Lun a sáb · 11:25 y 19:25"], enlace: "#/tarjeta/ice%205%2Fdic",
    },
    {
      tipo: "smartick", punto: "semaforo semaforo-amarillo", nombre: "Smartick", estado: "Se espera desde las 21:39",
      lineas: ["Última: Smartick sábado · ayer 21:40", "Próxima: mañana 21:39 · Todos los días · 21:39"], enlace: "#/tarjeta/smartick-05",
    },
    {
      tipo: "budget", punto: "semaforo semaforo-verde", nombre: "Budget", estado: "Llegó a tiempo · 17:12",
      lineas: ["Última: Corte budget domingo · hoy 17:12", "Próxima: mié 9 dic 17:05 · Dom y mié · 17:05"], enlace: "#/tarjeta/budget-D-2026-12-06",
    },
    { tipo: "avisos", punto: "semaforo semaforo-gris", nombre: "Avisos", estado: "Sin horario", lineas: ["Sin tarjetas todavía"], enlace: null },
  ]);
  assert.equal(deClase(vista, "nota").length, 0, "con datos de ahora no hay nota");
  desmontar(vista);
});

test("estado: sin red dice «Sin conexión» con Reintentar, y al volver la red pinta las filas", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(AHORA) });
  responder = sinRed;
  const vista = vistaEstado();
  await esperar();
  assert.equal(mensaje(vista), "Sin conexión.");
  assert.equal(filasDe(vista).length, 0);
  reintentar(vista).oyentes.click[0]();
  await esperar();
  assert.equal(mensaje(vista), "Sin conexión. Sigue igual (intento 2).");
  responder = () => estado;
  reintentar(vista).oyentes.click[0]();
  await esperar();
  assert.equal(filasDe(vista).length, 4);
  assert.equal(reintentar(vista), undefined);
  desmontar(vista);
});

test("estado: un error del Worker o una respuesta sin filas también da Reintentar", async () => {
  responder = () => ({ status: 500, cuerpo: { error: "falló" } });
  const v1 = vistaEstado();
  await esperar();
  assert.equal(mensaje(v1), "No se pudo cargar el estado.");
  assert.ok(reintentar(v1));
  responder = () => ({ ok: true });
  const v2 = vistaEstado();
  await esperar();
  assert.equal(mensaje(v2), "No se pudo cargar el estado.");
  desmontar(v1, v2);
});

test("estado: se actualiza al volver a la app y cada minuto; si la recarga falla, las filas siguen con su nota", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.parse(AHORA) });
  responder = () => estado;
  const vista = vistaEstado();
  await esperar();
  const pedidas = () => peticiones.length;
  let antes = pedidas();

  // Oculta no pide; al volver, sí, y pinta lo nuevo.
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  await esperar();
  assert.equal(pedidas(), antes);
  doc.hidden = false;
  responder = () => ({ ...estado, filas: estado.filas.map((f) => (f.tipo === "smartick" ? { ...f, semaforo: "rojo" } : f)) });
  doc.dispatchEvent(new Event("visibilitychange"));
  await esperar();
  assert.equal(pedidas(), antes + 1);
  assert.equal(texto(deClase(vista, "estado-resumen")[0]), "2 no llegaron");
  assert.deepEqual(filasDe(vista).map((f) => f.tipo), ["icebreakers", "smartick", "budget", "avisos"]);

  // Cada minuto mientras se ve.
  antes = pedidas();
  t.mock.timers.tick(60000);
  await esperar();
  assert.equal(pedidas(), antes + 1);

  // Sin red al recargar: lo que ya se veía no se quita.
  responder = sinRed;
  t.mock.timers.tick(60000);
  await esperar();
  assert.equal(filasDe(vista).length, 4);
  assert.deepEqual(deClase(vista, "nota").map(texto), ["Sin conexión · datos de hoy 21:45"]);
  assert.equal(reintentar(vista), undefined);
  desmontar(vista);
});

test("estado: la copia sin conexión (una respuesta vieja) dice de cuándo es", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-07T15:00:00Z") }); // lunes 9:00
  responder = () => estado; // lo que guardó el service worker el domingo a las 21:45
  const vista = vistaEstado({ soloLectura: true });
  await esperar();
  assert.deepEqual(deClase(vista, "nota").map(texto), ["Copia guardada · datos de ayer 21:45"]);
  // Los textos van con el reloj del equipo: lo de ayer ya no dice "hoy".
  assert.equal(filasDe(vista).find((f) => f.tipo === "budget").estado, "Llegó a tiempo · dom 17:12");
  desmontar(vista);
});

test("estado: desmontada, deja de pedir y quita sus oyentes", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.parse(AHORA) });
  responder = () => estado;
  const oyendo = oyentesDoc.size;
  const vista = vistaEstado();
  await esperar();
  assert.equal(oyentesDoc.size, oyendo + 1);
  const antes = peticiones.length;
  vista.isConnected = false; // app.js puso otra vista
  doc.dispatchEvent(new Event("visibilitychange"));
  t.mock.timers.tick(120000);
  await esperar();
  assert.equal(peticiones.length, antes);
  assert.equal(oyentesDoc.size, oyendo);
});

test("estado: sin sesión (la app se bloqueó al volver) no pide nada; en solo lectura sí, para ver la copia", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(AHORA) });
  responder = () => estado;
  const conSesion = vistaEstado();
  const lectura = vistaEstado({ soloLectura: true });
  await esperar();
  const guardada = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = () => null;
  const antes = peticiones.length;
  doc.dispatchEvent(new Event("visibilitychange"));
  await esperar();
  globalThis.localStorage.getItem = guardada;
  assert.equal(peticiones.length, antes + 1, "solo pidió la de solo lectura");
  desmontar(conSesion, lectura);
});
