import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

// DOM de juguete: lo justo para `h()`, `icono()` y la vista de Ajustes.
globalThis.Node = class {};
class Nodo extends globalThis.Node {
  constructor(etiqueta) {
    super();
    Object.assign(this, { etiqueta, hijos: [], attrs: {}, oyentes: {}, className: "", value: "", hidden: false });
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(tipo, f) { (this.oyentes[tipo] ??= []).push(f); }
  append(...n) { this.hijos.push(...n); }
  replaceChildren(...n) { this.hijos = n; }
  remove() {}
  get textContent() { return texto(this); }
  set textContent(t) { this.hijos = [{ t: String(t) }]; }
}
globalThis.document = {
  createElement: (e) => new Nodo(e), createElementNS: (_, e) => new Nodo(e), createTextNode: (t) => ({ t }),
  querySelector: () => null, body: new Nodo("body"), // lo que usa `aviso()`
};
const texto = (n) => n.t ?? (n.hijos ?? []).map(texto).join("");
const buscar = (n, f) => (f(n) ? [n] : []).concat((n.hijos ?? []).flatMap((x) => buscar(x, f)));

globalThis.localStorage = { getItem: () => JSON.stringify({ token: "t", expira: "2099-01-01T00:00:00Z" }), setItem() {}, removeItem() {} };
const et = new EventTarget();
globalThis.addEventListener = et.addEventListener.bind(et);
globalThis.dispatchEvent = et.dispatchEvent.bind(et);

const esperar = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
const config = {
  tipos: [{ id: "budget", nombre: "Budget", destinos: ["Grupo Norte"], pie: "Pie <fecha>", aviso: true, solo_lectura: false }],
  silencio: { activo: true, inicio: "22:00", fin: "07:00" },
  actualizado: "2026-12-03T15:00:00.000Z",
};
const mensaje = (vista) => texto(buscar(vista, (n) => n.className === "texto-suave")[0] ?? {});

const { vistaAjustes } = await import("../../app/js/ajustes.js");

test("ajustes: el nombre de un tipo admite hasta 60 caracteres, como el Worker", async () => {
  globalThis.fetch = async () => new Response(JSON.stringify(config), { status: 200 });
  const vista = vistaAjustes();
  await esperar();
  const [nombre] = buscar(vista, (n) => n.attrs?.["aria-label"] === "Nombre de Budget");
  assert.equal(nombre.attrs.maxlength, "60");
});

test("ajustes: en solo lectura y sin copia, Reintentar da señal (el texto cambia)", async () => {
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  const vista = vistaAjustes({ soloLectura: true });
  await esperar();
  assert.equal(mensaje(vista), "Sin conexión y sin copia guardada de los ajustes.");
  buscar(vista, (n) => n.etiqueta === "button" && texto(n) === "Reintentar")[0].oyentes.click[0]();
  await esperar();
  assert.equal(mensaje(vista), "Sin conexión y sin copia guardada de los ajustes. Sigue igual (intento 2).");
});

// --- Ajustes › Portal Hycite: el botón fijo, para cuando no hay tarjeta del portal ---

const botonPortal = (vista) => buscar(vista, (n) => n.etiqueta === "a" && /\benlace-app\b/.test(n.className))[0];

test("ajustes: \"Entrar al portal\" va arriba de todo, lleva el atajo del Worker y le avisa a la Mac", async () => {
  const llamadas = [];
  globalThis.fetch = async (url, op) => { llamadas.push([String(url), op?.method ?? "GET"]); return new Response(JSON.stringify(config), { status: 200 }); };
  const vista = vistaAjustes();
  await esperar();
  const boton = botonPortal(vista);
  assert.equal(texto(boton), "Entrar al portal");
  assert.equal(boton.attrs.href, "shortcuts://run-shortcut?name=Entrar%20al%20portal");
  assert.equal(boton.attrs.target, undefined); // en el iPhone, un link de otra app en pestaña nueva se queda en blanco
  const worker = await readFile(new URL("../../worker/src/dashboards.ts", import.meta.url), "utf8");
  assert.equal(boton.attrs.href, /portal:\s*"([^"]+)"/.exec(worker)[1], "el mismo atajo que pone el Worker en la tarjeta del portal");
  // Va antes que "Tipos de envío": es lo primero que se ve al abrir Ajustes.
  const orden = buscar(vista, (n) => n.etiqueta === "h2").map(texto);
  assert.ok(orden.indexOf("Portal Hycite") === 0 && orden.includes("Tipos de envío"), orden.join(" | "));
  // Tocar manda la orden (sin cuerpo) y no cambia nada más.
  llamadas.length = 0;
  boton.oyentes.click[0]();
  await esperar();
  assert.deepEqual(llamadas.map(([u, m]) => [new URL(u).pathname, m]), [["/portal/abrir", "POST"]]);
});

test("ajustes: \"Entrar al portal\" sigue ahí si los ajustes no cargan, y sin conexión dice lo que no hará", async () => {
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  const vista = vistaAjustes({ soloLectura: true });
  await esperar();
  assert.equal(texto(botonPortal(vista)), "Entrar al portal");
  const [panel] = buscar(vista, (n) => n.attrs?.["aria-label"] === "Portal Hycite");
  assert.match(texto(panel), /Sin conexión: el atajo sí abre, pero la Mac mini no recibe el aviso/);

  globalThis.fetch = async () => new Response(JSON.stringify(config), { status: 200 });
  const conRed = vistaAjustes();
  await esperar();
  assert.doesNotMatch(texto(buscar(conRed, (n) => n.attrs?.["aria-label"] === "Portal Hycite")[0]), /Sin conexión/);
});

// --- Ajustes › Apariencia: Automático, Claro u Oscuro, en este equipo y al instante ---

test("ajustes: Apariencia marca lo guardado, cambia el tema al tocar y sigue ahí aunque los ajustes no carguen", async () => {
  const antes = globalThis.localStorage;
  const guardado = new Map([["chasep.tema", "claro"]]);
  globalThis.localStorage = { getItem: (k) => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v), removeItem: (k) => guardado.delete(k) };
  globalThis.document.documentElement = new Nodo("html");
  globalThis.window = { localStorage: globalThis.localStorage, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
  try {
    globalThis.fetch = async () => new Response(JSON.stringify(config), { status: 200 });
    const vista = vistaAjustes();
    await esperar();
    const panel = buscar(vista, (n) => n.etiqueta === "section" && n.attrs["aria-label"] === "Apariencia")[0];
    const botones = buscar(panel, (n) => n.etiqueta === "button");
    assert.deepEqual(botones.map(texto), ["Automático", "Claro", "Oscuro"]);
    assert.deepEqual(botones.map((b) => b.attrs["aria-pressed"]), ["false", "true", "false"]);
    botones[2].oyentes.click[0]();
    assert.equal(guardado.get("chasep.tema"), "oscuro");
    assert.equal(globalThis.document.documentElement.attrs["data-tema"], "oscuro");
    assert.deepEqual(botones.map((b) => b.attrs["aria-pressed"]), ["false", "false", "true"]);

    globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
    const sinRed = vistaAjustes({ soloLectura: true });
    await esperar();
    const otra = buscar(sinRed, (n) => n.etiqueta === "section" && n.attrs["aria-label"] === "Apariencia")[0];
    assert.ok(otra, "Apariencia es de este equipo: no depende de GET /config");
    assert.equal(buscar(otra, (n) => n.etiqueta === "button" && n.attrs["aria-pressed"] === "true").map(texto)[0], "Oscuro");
  } finally {
    globalThis.localStorage = antes;
    delete globalThis.window;
    delete globalThis.document.documentElement;
  }
});

test("ajustes: Apariencia, si el almacén no guarda, la marca y el tema se quedan como estaban (no se contradicen)", async () => {
  const antes = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => (k === "chasep.tema" ? "claro" : null), setItem: () => { throw new Error("cuota llena"); }, removeItem() {} };
  globalThis.document.documentElement = new Nodo("html");
  globalThis.window = { localStorage: globalThis.localStorage, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) };
  try {
    globalThis.fetch = async () => new Response(JSON.stringify(config), { status: 200 });
    const vista = vistaAjustes();
    await esperar();
    const panel = buscar(vista, (n) => n.etiqueta === "section" && n.attrs["aria-label"] === "Apariencia")[0];
    const botones = buscar(panel, (n) => n.etiqueta === "button");
    botones[2].oyentes.click[0]();
    assert.deepEqual(botones.map((b) => b.attrs["aria-pressed"]), ["false", "true", "false"]);
    assert.equal(globalThis.document.documentElement.attrs["data-tema"], "claro");
  } finally {
    globalThis.localStorage = antes;
    delete globalThis.window;
    delete globalThis.document.documentElement;
  }
});

// --- Ajustes › Horarios ---

const semana = (tipo, dias, ...horas) => ({ tipo, vigilar: true, cada: "semana", dias, horas });
const estado = () => ({
  ahora: "2026-12-07T03:45:00Z",
  filas: [
    { tipo: "budget", nombre: "Budget", horario: semana("budget", [0, 3], "17:05") },
    { tipo: "quincena", nombre: "Quincena", horario: { tipo: "quincena", vigilar: false, cada: "mes", dias: [14, -2], horas: ["16:56"] } },
    { tipo: "avisos", nombre: "Avisos", horario: null },
  ].map((f) => ({ ultima: null, esperada: null, llegada: null, proxima: null, semaforo: "gris", ...f })),
});

/** Red de juguete: `GET /config`, `GET /estado` (o lo que diga `alEstado`) y `PUT /horarios` (lo que diga `alGuardar`). */
function red({ alEstado = () => estado(), alGuardar = (cuerpo) => cuerpo } = {}) {
  const puts = [];
  const r = { puts, alEstado, alGuardar };
  globalThis.fetch = async (url, op) => {
    const ruta = new URL(url).pathname;
    let datos = config;
    if (ruta === "/estado") datos = r.alEstado();
    if (ruta === "/horarios") {
      assert.equal(op.method, "PUT");
      puts.push(JSON.parse(op.body));
      datos = r.alGuardar(puts.at(-1));
    }
    return new Response(JSON.stringify(datos.cuerpo ?? datos), { status: datos.status ?? 200 });
  };
  return r;
}

const desactivado = (n) => "disabled" in n.attrs || n.disabled === true;
const conEtiqueta = (n, etiqueta) => buscar(n, (x) => x.attrs?.["aria-label"] === etiqueta)[0];
const panelHorarios = (vista) => buscar(vista, (n) => n.etiqueta === "section" && n.attrs["aria-label"] === "Horarios")[0];
const filaHorario = (vista, tipo) => buscar(panelHorarios(vista), (n) => n.etiqueta === "details" && n.attrs["data-tipo"] === tipo)[0];
const resumenes = (vista) => buscar(panelHorarios(vista), (n) => n.etiqueta === "details").map((d) => texto(buscar(d, (n) => n.className === "tipo-sub")[0]));
const dia = (vista, tipo, nombre) => conEtiqueta(filaHorario(vista, tipo), nombre);
const pulsados = (vista, tipo) => buscar(filaHorario(vista, tipo), (n) => n.className === "dia" && n.attrs["aria-pressed"] === "true").map(texto);
const escribirEn = (nodo, valor) => { nodo.value = valor; nodo.oyentes.input[0](); };
const elegir = (nodo, valor) => { nodo.value = valor; nodo.oyentes.change[0](); };
const botonHorarios = (vista) => buscar(panelHorarios(vista), (n) => n.etiqueta === "button" && /^Guard/.test(texto(n)))[0];
// En el DOM de juguete `hidden` solo cambia como propiedad: un error sin texto tampoco se ve.
const erroresVisibles = (n) => buscar(n, (x) => x.className === "mensaje-error" && !x.hidden && texto(x) !== "").map(texto);

test("horarios: salen de GET /estado, un tipo por fila con su resumen y sus días marcados", async () => {
  red();
  const vista = vistaAjustes();
  await esperar();
  assert.deepEqual(resumenes(vista), ["Dom y mié · 17:05", "Día 14 y penúltimo · 16:56 · sin vigilar", "Sin horario"]);
  assert.deepEqual(pulsados(vista, "budget"), ["D", "X"]);
  assert.equal(conEtiqueta(vista, "Horario de Budget").value, "semana");
  assert.equal(conEtiqueta(vista, "Horas de Budget").attrs.value, "17:05");
  assert.equal(conEtiqueta(vista, "Días del mes de Quincena").attrs.value, "14, penúltimo");
  // Sin horario no hay Vigilar, días ni horas.
  assert.equal(conEtiqueta(vista, "Horario de Avisos").value, "");
  assert.equal(conEtiqueta(vista, "Horas de Avisos"), undefined);
  assert.equal(desactivado(botonHorarios(vista)), true);
  assert.equal(texto(botonHorarios(vista)), "Guardado");
});

test("horarios: la tolerancia y los días en que no corre se editan y viajan en el PUT", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = red();
  const vista = vistaAjustes();
  await esperar();
  // De entrada: 30 min y sin excepciones. Un horario por mes no tiene el campo de excepciones.
  assert.equal(conEtiqueta(vista, "Tolerancia de Budget").value, "30");
  assert.equal(conEtiqueta(vista, "Días del mes en que no corre Budget").attrs.value, "");
  assert.equal(conEtiqueta(vista, "Días del mes en que no corre Quincena"), undefined);
  assert.equal(conEtiqueta(vista, "Tolerancia de Quincena").value, "30");

  elegir(conEtiqueta(vista, "Tolerancia de Budget"), "120");
  escribirEn(conEtiqueta(vista, "Días del mes en que no corre Budget"), "día uno");
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(r.puts, [], "con un día que no se entiende no sale nada");
  assert.equal(conEtiqueta(vista, "Días del mes en que no corre Budget").attrs["aria-invalid"], "true");

  escribirEn(conEtiqueta(vista, "Días del mes en que no corre Budget"), "1");
  assert.equal(resumenes(vista)[0], "Dom y mié · 17:05 · excepto día 1 · espera 2 h");
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(r.puts[0].tipos[0], { tipo: "budget", vigilar: true, cada: "semana", dias: [0, 3], horas: ["17:05"], tolerancia: 120, excepto: [1] });
});

test("horarios: Guardar manda a PUT /horarios la lista completa de los tipos con horario", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); // el aviso "Horarios guardados" se quita solo a los 3 s
  const r = red();
  const vista = vistaAjustes();
  await esperar();
  // Budget: domingo y lunes, a las 9:28 y a las 17:05.
  dia(vista, "budget", "Lunes").oyentes.click[0]();
  dia(vista, "budget", "Miércoles").oyentes.click[0]();
  assert.deepEqual(pulsados(vista, "budget"), ["D", "L"]);
  escribirEn(conEtiqueta(vista, "Horas de Budget"), "17:05, 9:28");
  // Quincena se queda sin horario; Avisos estrena uno mensual.
  elegir(conEtiqueta(vista, "Horario de Quincena"), "");
  elegir(conEtiqueta(vista, "Horario de Avisos"), "mes");
  escribirEn(conEtiqueta(vista, "Días del mes de Avisos"), "último, 1");
  escribirEn(conEtiqueta(vista, "Horas de Avisos"), "8:00");
  assert.deepEqual(resumenes(vista), ["Dom y lun · 9:28 y 17:05", "Sin horario", "Día 1 y último · 8:00"]);
  assert.equal(texto(botonHorarios(vista)), "Guardar horarios");
  assert.equal(desactivado(botonHorarios(vista)), false);

  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(r.puts, [{
    tipos: [
      { tipo: "budget", vigilar: true, cada: "semana", dias: [0, 1], horas: ["09:28", "17:05"] },
      { tipo: "avisos", vigilar: true, cada: "mes", dias: [1, -1], horas: ["08:00"] },
    ],
  }]);
  // Lo que respondió el Worker es lo guardado: ya no hay cambios.
  assert.equal(texto(botonHorarios(vista)), "Guardado");
  assert.equal(desactivado(botonHorarios(vista)), true);
  assert.deepEqual(resumenes(vista), ["Dom y lun · 9:28 y 17:05", "Sin horario", "Día 1 y último · 8:00"]);
  assert.deepEqual(erroresVisibles(panelHorarios(vista)), []);
});

test("horarios: apagar Vigilar también se guarda", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const r = red();
  const vista = vistaAjustes();
  await esperar();
  const vigilar = buscar(filaHorario(vista, "budget"), (n) => n.className === "interruptor")[0];
  vigilar.checked = false;
  vigilar.oyentes.change[0]();
  assert.equal(resumenes(vista)[0], "Dom y mié · 17:05 · sin vigilar");
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(r.puts[0].tipos, [
    { tipo: "budget", vigilar: false, cada: "semana", dias: [0, 3], horas: ["17:05"] },
    { tipo: "quincena", vigilar: false, cada: "mes", dias: [14, -2], horas: ["16:56"] },
  ]);
});

test("horarios: valida antes de mandar: marca cada campo malo, abre su tipo y no sale ningún PUT", async () => {
  const r = red();
  const vista = vistaAjustes();
  await esperar();
  const horas = conEtiqueta(vista, "Horas de Budget");
  escribirEn(horas, "25:00");
  dia(vista, "budget", "Domingo").oyentes.click[0]();
  dia(vista, "budget", "Miércoles").oyentes.click[0]();
  const diasMes = conEtiqueta(vista, "Días del mes de Quincena");
  escribirEn(diasMes, "14, 32");
  assert.equal(resumenes(vista)[0], "Horario incompleto");
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(r.puts, []);
  assert.deepEqual(erroresVisibles(filaHorario(vista, "budget")), ["Elige al menos un día"]);
  assert.match(erroresVisibles(filaHorario(vista, "quincena"))[0], /del 1 al 31/);
  assert.equal(diasMes.attrs["aria-invalid"], "true");
  assert.equal(buscar(filaHorario(vista, "budget"), (n) => n.attrs?.role === "group")[0].className, "dias-semana invalido");
  assert.equal(filaHorario(vista, "budget").open, true);
  assert.equal(filaHorario(vista, "quincena").open, true);

  // Al corregir los días aparece lo siguiente que falta (las horas), y al corregirlo se quita.
  dia(vista, "budget", "Lunes").oyentes.click[0]();
  assert.deepEqual(erroresVisibles(filaHorario(vista, "budget")), []);
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.match(erroresVisibles(filaHorario(vista, "budget"))[0], /Revisa las horas: de 1 a 4/);
  assert.equal(horas.attrs["aria-invalid"], "true");
  escribirEn(horas, "9:28");
  assert.equal(horas.attrs["aria-invalid"], "false");
  assert.deepEqual(erroresVisibles(filaHorario(vista, "budget")), []);
  assert.deepEqual(r.puts, []);
});

test("horarios: un 400 del Worker marca su campo y los cambios siguen ahí", async () => {
  const r = red({ alGuardar: () => ({ status: 400, cuerpo: { error: "horarios.budget.horas inválido: no puede repetir la hora de otro tipo", campo: "horarios.budget.horas" } }) });
  const vista = vistaAjustes();
  await esperar();
  const horas = conEtiqueta(vista, "Horas de Budget");
  escribirEn(horas, "18:00");
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.equal(r.puts.length, 1);
  assert.deepEqual(erroresVisibles(filaHorario(vista, "budget")), ["No puede repetir la hora de otro tipo"]);
  assert.equal(horas.attrs["aria-invalid"], "true");
  assert.equal(filaHorario(vista, "budget").open, true);
  assert.equal(texto(botonHorarios(vista)), "Guardar horarios");
  assert.equal(desactivado(botonHorarios(vista)), false);

  // Un campo que la app no pinta (p. ej. `cada`) cae en el error general de su tipo; uno sin tipo, junto a Guardar.
  r.alGuardar = () => ({ status: 400, cuerpo: { error: "horarios.quincena.cada inválido: semana o mes", campo: "horarios.quincena.cada" } });
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(erroresVisibles(filaHorario(vista, "quincena")), ["Semana o mes"]);
  assert.deepEqual(erroresVisibles(filaHorario(vista, "budget")), [], "el error anterior se limpia al reintentar");
  r.alGuardar = () => ({ status: 400, cuerpo: { error: "cuerpo inválido" } });
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(erroresVisibles(panelHorarios(vista)), ["cuerpo inválido"]);
});

test("horarios: sin conexión al guardar, lo dice junto al botón y no pierde lo escrito", async () => {
  const r = red({ alGuardar: () => { throw new TypeError("Failed to fetch"); } });
  const vista = vistaAjustes();
  await esperar();
  escribirEn(conEtiqueta(vista, "Horas de Budget"), "18:00");
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.equal(r.puts.length, 1);
  assert.deepEqual(erroresVisibles(panelHorarios(vista)), ["Sin conexión: no se guardó. Tus cambios siguen aquí."]);
  assert.equal(resumenes(vista)[0], "Dom y mié · 18:00");
  assert.equal(desactivado(botonHorarios(vista)), false);
});

test("horarios: en solo lectura se ven, pero todo queda deshabilitado", async () => {
  const r = red();
  const vista = vistaAjustes({ soloLectura: true });
  await esperar();
  assert.deepEqual(resumenes(vista), ["Dom y mié · 17:05", "Día 14 y penúltimo · 16:56 · sin vigilar", "Sin horario"]);
  const controles = buscar(panelHorarios(vista), (n) => ["input", "select", "button"].includes(n.etiqueta));
  assert.ok(controles.length >= 15, "selectores, interruptores, días, textos y Guardar");
  assert.deepEqual(controles.filter((n) => !desactivado(n)).map((n) => n.attrs["aria-label"] ?? texto(n)), []);
  botonHorarios(vista).oyentes.click[0]();
  await esperar();
  assert.deepEqual(r.puts, []);
});

test("horarios: si GET /estado falla, la sección lo dice con Reintentar y el resto de Ajustes sigue igual", async () => {
  const r = red({ alEstado: () => ({ status: 500, cuerpo: { error: "falló" } }) });
  const vista = vistaAjustes();
  await esperar();
  // Lo de siempre: tipos, silencio y su Guardar.
  assert.ok(conEtiqueta(vista, "Nombre de Budget"));
  assert.ok(conEtiqueta(vista, "Inicio del silencio"));
  assert.equal(texto(buscar(vista, (n) => n.etiqueta === "button" && n.className === "boton" && texto(n) === "Guardado")[0]), "Guardado");
  // Horarios: el mensaje y Reintentar, sin filas ni Guardar.
  const panel = panelHorarios(vista);
  assert.match(texto(panel), /No se pudieron cargar los horarios\./);
  assert.equal(buscar(panel, (n) => n.etiqueta === "details").length, 0);
  assert.equal(botonHorarios(vista), undefined);
  r.alEstado = () => estado();
  buscar(panel, (n) => n.etiqueta === "button" && texto(n) === "Reintentar")[0].oyentes.click[0]();
  await esperar();
  assert.equal(resumenes(vista).length, 3);
});
