import { test } from "node:test";
import assert from "node:assert/strict";
import {
  consultaHistorial, errorRango, debeEnfocarBusqueda, controlPintado, panelYaMarcado, salirDeSesion,
  agregarDestino, quitarDestino, cuerpoConfig, hayCambiosConfig, ubicarErrorConfig, VARIABLES_PIE, MAX_DESTINOS,
} from "../../app/js/logica.js";

test("consultaHistorial: solo manda lo que tiene valor y codifica el texto", () => {
  assert.equal(consultaHistorial({}), "/cards?vista=historial&limite=30");
  assert.equal(
    consultaHistorial({ q: "  radiografía ñ&x ", tipo: "budget", desde: "2026-11-03", hasta: "", cursor: "a b" }),
    "/cards?vista=historial&limite=30&q=radiograf%C3%ADa+%C3%B1%26x&tipo=budget&desde=2026-11-03&cursor=a+b",
  );
  assert.equal(consultaHistorial({ q: "   ", tipo: "todos" }), "/cards?vista=historial&limite=30");
});

test("errorRango: desde posterior a hasta es un error; vacío o igual no", () => {
  assert.match(errorRango("2026-12-05", "2026-12-01"), /posterior/);
  assert.equal(errorRango("2026-12-01", "2026-12-01"), null);
  assert.equal(errorRango("", "2026-12-01"), null);
  assert.equal(errorRango("2026-12-01", ""), null);
});

test("debeEnfocarBusqueda: solo con puntero fino (en el iPhone el foco sin toque no abre el teclado)", () => {
  assert.equal(debeEnfocarBusqueda({ pedido: true, punteroFino: true }), true);
  assert.equal(debeEnfocarBusqueda({ pedido: true, punteroFino: false }), false);
  assert.equal(debeEnfocarBusqueda({ pedido: false, punteroFino: true }), false);
});

test("controlPintado: tras cargar más, encadenar dos recargas no deja el botón en Cargando… aunque los datos no cambien", () => {
  const c = controlPintado();
  assert.equal(c.alTerminar("a"), true); // primera carga
  assert.equal(c.alTerminar("a"), false); // recarga sin cambios no repinta
  // I1: "Cargar más" pinta el estado transitorio; luego chasep:tarjeta y otra recarga (tick, volver…) salen
  // antes de que responda ninguna. Las dos primeras se descartan; solo termina la última, con los mismos datos.
  c.alEmpezarMas();
  assert.equal(c.alTerminar("a"), true, "la que sobrevive repinta y quita el Cargando…");
  assert.equal(c.alTerminar("a"), false);
  // una recarga normal con cambios sí repinta
  assert.equal(c.alTerminar("b"), true);
});

test("panelYaMarcado: con el detalle nuevo ya marcado, el panel no reactiva Reenviar antes de la recarga", () => {
  const card = { id: "c1", estado: "por_reenviar" };
  assert.equal(panelYaMarcado({ id: "c1", estado: "reenviada" }, card), true);
  assert.equal(panelYaMarcado({ id: "c1", estado: "por_reenviar" }, card), false);
  assert.equal(panelYaMarcado({ id: "c2", estado: "reenviada" }, card), false);
  assert.equal(panelYaMarcado({ id: "c1", fallo: true }, card), false);
  assert.equal(panelYaMarcado(null, card), false);
});

test("salirDeSesion: con sesión llama a la API y cierra; sin red o con error, cierra igual la local", async () => {
  for (const falla of [null, "sin red", "500"]) {
    const pasos = [];
    await salirDeSesion({
      llamarApi: async () => { pasos.push("api"); if (falla) throw new Error(falla); },
      cerrarLocal: () => pasos.push("cerrar"), irABloqueo: () => pasos.push("bloqueo"),
    });
    assert.deepEqual(pasos, ["api", "cerrar", "bloqueo"], String(falla));
  }
  const solo = [];
  await salirDeSesion({ llamarApi: null, cerrarLocal: () => solo.push("cerrar"), irABloqueo: () => solo.push("bloqueo") });
  assert.deepEqual(solo, ["cerrar", "bloqueo"]);
});

test("agregarDestino: recorta, evita repetidos, vacíos y pasarse de largo o de cantidad", () => {
  assert.deepEqual(agregarDestino(["Grupo Norte"], "  Grupo Sur "), { destinos: ["Grupo Norte", "Grupo Sur"], error: null });
  assert.match(agregarDestino(["Grupo Norte"], "Grupo Norte").error, /ya está/i);
  assert.deepEqual(agregarDestino(["A"], "   ").destinos, ["A"]);
  assert.equal(agregarDestino(["A"], "   ").error, null);
  assert.match(agregarDestino(["A"], "x".repeat(81)).error, /80/);
  const diez = Array.from({ length: MAX_DESTINOS }, (_, i) => `G${i}`);
  assert.match(agregarDestino(diez, "Otro").error, /10/);
  assert.equal(agregarDestino(diez, "Otro").destinos, diez);
});

test("quitarDestino no toca la lista original", () => {
  const l = ["A", "B"];
  assert.deepEqual(quitarDestino(l, "A"), ["B"]);
  assert.deepEqual(l, ["A", "B"]);
});

const config = {
  tipos: [
    { id: "budget", nombre: "Budget", destinos: ["Grupo Norte"], pie: "Hola <fecha>", aviso: true, solo_lectura: false },
    { id: "radiografia", nombre: "Radiografía", destinos: [], pie: "", aviso: false, solo_lectura: true },
  ],
  silencio: { activo: true, inicio: "22:00", fin: "07:00" },
  actualizado: "2026-12-03T00:00:00.000Z",
};

test("cuerpoConfig: manda tipos y silencio con los mismos ids, sin 'actualizado'", () => {
  const b = cuerpoConfig(config);
  assert.deepEqual(Object.keys(b), ["tipos", "silencio"]);
  assert.deepEqual(b.tipos.map((t) => t.id), ["budget", "radiografia"]);
  assert.equal(b.tipos[1].solo_lectura, true);
  assert.deepEqual(b.silencio, config.silencio);
});

test("hayCambiosConfig: compara lo editable e ignora 'actualizado'", () => {
  assert.equal(hayCambiosConfig(config, { ...config, actualizado: "otra" }), false);
  const otra = structuredClone(config);
  otra.tipos[0].destinos.push("Grupo Sur");
  assert.equal(hayCambiosConfig(config, otra), true);
  const sil = structuredClone(config);
  sil.silencio.fin = "06:30";
  assert.equal(hayCambiosConfig(config, sil), true);
});

test("ubicarErrorConfig: traduce el campo del 400 a tipo y campo, o a silencio", () => {
  assert.deepEqual(ubicarErrorConfig("tipos.budget.nombre"), { tipo: "budget", campo: "nombre" });
  assert.deepEqual(ubicarErrorConfig("tipos.mi_tipo.destinos"), { tipo: "mi_tipo", campo: "destinos" });
  assert.deepEqual(ubicarErrorConfig("silencio.inicio"), { silencio: "inicio" });
  assert.deepEqual(ubicarErrorConfig("silencio"), { silencio: "" });
  assert.deepEqual(ubicarErrorConfig("tipos"), { general: true });
  assert.deepEqual(ubicarErrorConfig(undefined), { general: true });
});

test("VARIABLES_PIE: las cinco variables del brief", () => {
  assert.deepEqual(VARIABLES_PIE, ["<fecha>", "<link>", "<etiqueta>", "<nombre>", "<periodo>"]);
});

test("textoErrorCarga: tras Reintentar el mensaje cambia, para que se note que volvió a intentar", async () => {
  const { textoErrorCarga } = await import("../../app/js/logica.js");
  assert.equal(textoErrorCarga("la bandeja", true, 0), "Sin conexión y sin copia guardada de la bandeja.");
  assert.equal(textoErrorCarga("la bandeja", false, 0), "No se pudo cargar la bandeja.");
  assert.notEqual(textoErrorCarga("la bandeja", true, 1), textoErrorCarga("la bandeja", true, 0));
  assert.match(textoErrorCarga("la bandeja", true, 2), /intento 3/);
  assert.match(textoErrorCarga("el historial", false, 1), /intento 2/);
  assert.equal(textoErrorCarga("el historial", true, 0, false), "Sin conexión.");
});

test("textoErrorCarga: concuerda con el plural («No se pudieron cargar los ajustes.»)", async () => {
  const { textoErrorCarga } = await import("../../app/js/logica.js");
  assert.equal(textoErrorCarga("los ajustes", false, 0), "No se pudieron cargar los ajustes.");
  assert.equal(textoErrorCarga("la bandeja", false, 0), "No se pudo cargar la bandeja.");
  assert.equal(textoErrorCarga("los ajustes", true, 1), "Sin conexión y sin copia guardada de los ajustes. Sigue igual (intento 2).");
});

test("textoErrorConfig: deja solo la regla (sin la ruta técnica del campo) y empieza en mayúscula", async () => {
  const { textoErrorConfig } = await import("../../app/js/logica.js");
  assert.equal(textoErrorConfig("tipos.budget.nombre inválido: de 1 a 60 caracteres"), "De 1 a 60 caracteres");
  assert.equal(textoErrorConfig("silencio.inicio inválido: formato HH:MM"), "Formato HH:MM");
  assert.equal(textoErrorConfig("algo distinto"), "algo distinto");
  assert.equal(textoErrorConfig(undefined), "No se pudo guardar");
});
