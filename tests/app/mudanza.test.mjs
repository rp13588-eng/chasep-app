import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const fuente = await readFile(new URL("../../mudanza/sw.js", import.meta.url), "utf8");

/** Carga mudanza/sw.js en un contexto aislado con cachés, registro y ventanas falsos. */
function cargar({ cachesIniciales, ventanas }) {
  const almacen = new Set(cachesIniciales);
  const oyentes = {};
  const registro = { scope: "https://ejemplo.test/chasep-app/", bajas: 0, unregister: async () => { registro.bajas++; return true; } };
  const navegadas = [];
  const self = {
    addEventListener: (tipo, f) => { oyentes[tipo] = f; },
    skipWaiting: () => { self.saltado = true; return Promise.resolve(); },
    registration: registro,
    clients: {
      matchAll: async (op) => {
        assert.equal(op.type, "window");
        return ventanas.map((url) => ({ url, navigate: async (u) => { navegadas.push(u); } }));
      },
    },
  };
  const caches = { keys: async () => [...almacen], delete: async (n) => almacen.delete(n) };
  vm.runInContext(fuente, vm.createContext({ self, caches }));
  const despachar = async (tipo) => {
    const pendientes = [];
    oyentes[tipo]({ waitUntil: (p) => pendientes.push(p) });
    await Promise.all(pendientes);
  };
  return { self, oyentes, almacen, registro, navegadas, despachar };
}

test("mudanza/sw: install salta la espera y no maneja fetch", async () => {
  const m = cargar({ cachesIniciales: [], ventanas: [] });
  await m.despachar("install");
  assert.equal(m.self.saltado, true);
  assert.equal(m.oyentes.fetch, undefined);
});

test("mudanza/sw: activate borra las cachés de la app, deja las ajenas, se da de baja y navega las ventanas", async () => {
  const m = cargar({
    cachesIniciales: ["shell-99702be", "api-v1", "archivos-v1", "otra-app-v1", "shell-nuevo", "mi-api-v1"],
    ventanas: ["https://ejemplo.test/chasep-app/", "https://ejemplo.test/chasep-app/detalle"],
  });
  await m.despachar("activate");
  assert.deepEqual([...m.almacen].sort(), ["mi-api-v1", "otra-app-v1", "shell-nuevo"]);
  assert.equal(m.registro.bajas, 1);
  assert.deepEqual(m.navegadas, ["https://ejemplo.test/chasep-app/", "https://ejemplo.test/chasep-app/"]);
});

const paginaJs = await readFile(new URL("../../mudanza/mudanza.js", import.meta.url), "utf8");

/** Corre mudanza.js con almacenes, registros y cachés falsos; devuelve lo que quedó y a dónde redirigió. */
async function correrPagina({ registrosFallan = false } = {}) {
  const guardado = (...claves) => new Map(claves.map((k) => [k, "1"]));
  const sesion = guardado("chasep.sesion", "otra-sesion");
  const local = guardado("chasep.marcas-pendientes", "chasep.vista", "tablero.filtro");
  const almacen = (m) => ({ removeItem: (k) => m.delete(k) });
  const bajas = [];
  const registro = (scope) => ({ scope, unregister: async () => { bajas.push(scope); } });
  const cachesAbiertas = new Set(["shell-99702be", "api-v1", "archivos-v1", "otra-app-v1", "shell-nuevo"]);
  let destino = null;
  const contexto = vm.createContext({
    sessionStorage: almacen(sesion),
    localStorage: almacen(local),
    location: { origin: "https://ejemplo.test", replace: (u) => { destino = u; } },
    navigator: {
      serviceWorker: {
        getRegistrations: async () => {
          if (registrosFallan) throw new Error("sin SW");
          return [registro("https://ejemplo.test/chasep-app/"), registro("https://ejemplo.test/reportes-chasep/")];
        },
      },
    },
    caches: { keys: async () => [...cachesAbiertas], delete: async (n) => cachesAbiertas.delete(n) },
  });
  vm.runInContext(paginaJs, contexto);
  for (let i = 0; i < 20 && destino === null; i++) await new Promise((r) => setImmediate(r));
  return { sesion, local, bajas, cachesAbiertas, destino };
}

test("mudanza.js: borra solo lo de la app, da de baja solo su SW y redirige a la app nueva", async () => {
  const r = await correrPagina();
  assert.deepEqual([...r.sesion.keys()], ["otra-sesion"]);
  assert.deepEqual([...r.local.keys()], ["tablero.filtro"]);
  assert.deepEqual(r.bajas, ["https://ejemplo.test/chasep-app/"]);
  assert.deepEqual([...r.cachesAbiertas].sort(), ["otra-app-v1", "shell-nuevo"]);
  assert.equal(r.destino, "https://chasep-app.pages.dev/");
});

test("mudanza.js: si los service workers fallan, igual limpia las cachés y redirige", async () => {
  const r = await correrPagina({ registrosFallan: true });
  assert.deepEqual([...r.cachesAbiertas].sort(), ["otra-app-v1", "shell-nuevo"]);
  assert.equal(r.destino, "https://chasep-app.pages.dev/");
});

test("mudanza/index.html: sin <style> ni style=, enlaza mudanza.css, y el CSS trae los colores de la app", async () => {
  const html = await readFile(new URL("../../mudanza/index.html", import.meta.url), "utf8");
  const css = await readFile(new URL("../../mudanza/mudanza.css", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<style|\sstyle=/i);
  assert.match(html, /<link rel="stylesheet" href="mudanza\.css">/);
  for (const color of ["#E9EDF3", "#1E5EFF", "#0F1B33"]) assert.ok(css.includes(color), color);
  assert.doesNotMatch(css, /#(d4af37|ffd700|c9a227)/i, "nada dorado");
});
