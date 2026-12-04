import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const fuente = await readFile(new URL("../../app/sw.js", import.meta.url), "utf8");
// Igual que el workflow de Pages: `sed "s/__VERSION__/<sha>/"`, sin g (la primera de cada línea).
const publicada = fuente.split("\n").map((l) => l.replace("__VERSION__", "abc1234")).join("\n");

const APP = "http://localhost:8788";
const API = "http://localhost:8787";

/** CacheStorage en memoria. Como la real, `put` consume el cuerpo de la respuesta. */
function crearCaches({ fallaPut = false } = {}) {
  const almacen = new Map(); // nombre → Map(url → { cuerpo, status, headers })
  const puts = [];
  const href = (req) => new URL(typeof req === "string" ? req : req.url, `${APP}/`).href;
  const sinBusqueda = (u) => { const x = new URL(u); x.search = ""; return x.href; };
  let red = null; // para addAll
  const abrir = (nombre) => {
    if (!almacen.has(nombre)) almacen.set(nombre, new Map());
    const m = almacen.get(nombre);
    const cache = {
      async match(req, op = {}) {
        const u = href(req);
        const k = op.ignoreSearch ? [...m.keys()].find((x) => sinBusqueda(x) === sinBusqueda(u)) : u;
        const g = k && m.get(k);
        return g ? new Response(g.cuerpo, { status: g.status, headers: g.headers }) : undefined;
      },
      async put(req, res) {
        puts.push({ cache: nombre, url: href(req) });
        const cuerpo = await res.arrayBuffer();
        if (fallaPut) throw new DOMException("cuota llena", "QuotaExceededError");
        m.set(href(req), { cuerpo, status: res.status, headers: [...res.headers] });
      },
      async delete(req) { return m.delete(href(req)); },
      async keys() { return [...m.keys()].map((u) => new Request(u)); },
      async addAll(lista) { for (const u of lista) await cache.put(u, await red(new Request(href(u)))); },
    };
    return cache;
  };
  const caches = {
    open: async (nombre) => abrir(nombre),
    keys: async () => [...almacen.keys()],
    delete: async (nombre) => almacen.delete(nombre),
  };
  return { caches, puts, almacen, usarRed: (f) => { red = f; } };
}

/** Carga sw.js en un contexto aislado y devuelve sus oyentes. */
function cargarSw(codigo, { caches, red }) {
  const oyentes = {};
  const self = {
    location: new URL(`${APP}/sw.js`),
    addEventListener: (tipo, f) => { oyentes[tipo] = f; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const contexto = vm.createContext({
    self, caches, fetch: (...a) => red.f(...a), Request, Response, Headers, URL, Blob, DOMException, console,
  });
  vm.runInContext(codigo, contexto);
  return oyentes;
}

/** Despacha un fetch al SW: `respuesta` es lo de respondWith; `terminar()` espera los waitUntil. */
function pedirAlSw(oyentes, request) {
  const pendientes = [];
  let respuesta = null;
  oyentes.fetch({
    request,
    respondWith(p) { respuesta = Promise.resolve(p); },
    waitUntil(p) { pendientes.push(p); },
  });
  return { respuesta, terminar: () => Promise.all(pendientes) };
}

async function instalar(oyentes) {
  const pendientes = [];
  oyentes.install({ waitUntil: (p) => pendientes.push(p) });
  await Promise.all(pendientes);
}

// Un <img> sin crossorigin: sin CORS y con destino "image" (Node no deja fijar `destination`).
const pedidoImagen = (url) => ({ url, method: "GET", mode: "no-cors", destination: "image", headers: new Headers() });

test("sw: en local (VERSION sin reemplazar) el shell va primero a la red; publicada sigue primero la caché", async () => {
  for (const [nombre, codigo, esperado] of [["local", fuente, "nueva"], ["publicada", publicada, "vieja"]]) {
    const { caches, usarRed } = crearCaches();
    const red = { f: async () => new Response("vieja", { status: 200 }) };
    usarRed((r) => red.f(r));
    const oyentes = cargarSw(codigo, { caches, red });
    await instalar(oyentes);
    red.f = async () => new Response("nueva", { status: 200 });
    const p = pedirAlSw(oyentes, new Request(`${APP}/js/app.js`));
    assert.equal(await (await p.respuesta).text(), esperado, nombre);
    await p.terminar();
  }
});

test("sw: en local sin red, el shell sale de la caché", async () => {
  const { caches, usarRed } = crearCaches();
  const red = { f: async () => new Response("guardada", { status: 200 }) };
  usarRed((r) => red.f(r));
  const oyentes = cargarSw(fuente, { caches, red });
  await instalar(oyentes);
  red.f = async () => { throw new TypeError("Failed to fetch"); };
  const p = pedirAlSw(oyentes, new Request(`${APP}/js/app.js`));
  assert.equal(await (await p.respuesta).text(), "guardada");
  // una navegación sin red cae en index.html
  const nav = pedirAlSw(oyentes, { url: `${APP}/`, method: "GET", mode: "navigate", destination: "document", headers: new Headers() });
  assert.equal(await (await nav.respuesta).text(), "guardada");
});

test("sw: si guardar en la caché falla (cuota llena del iPhone), la respuesta de red llega igual", async () => {
  const { caches, puts } = crearCaches({ fallaPut: true });
  const red = {
    f: async (req) => (new URL(typeof req === "string" ? req : req.url).pathname.startsWith("/f/")
      ? new Response("png", { status: 200, headers: { "Content-Type": "image/png", "Content-Length": "3" } })
      : new Response(JSON.stringify({ cards: [] }), { status: 200, headers: { "Content-Type": "application/json" } })),
  };
  const oyentes = cargarSw(publicada, { caches, red });

  const lista = pedirAlSw(oyentes, new Request(`${API}/cards?vista=bandeja`));
  const r1 = await lista.respuesta;
  assert.equal(r1.status, 200);
  assert.deepEqual(await r1.json(), { cards: [] });
  await lista.terminar(); // el fallo de la escritura no sale de ahí

  const detalle = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  assert.equal((await detalle.respuesta).status, 200);
  await detalle.terminar();

  const imagen = pedirAlSw(oyentes, pedidoImagen(`${API}/f/tok-png`));
  const r3 = await imagen.respuesta;
  assert.equal(await r3.text(), "png");
  await imagen.terminar();
  assert.equal(puts.length, 3, "sí intentó guardar las tres");
});

test("sw: sin red, la API usa la copia guardada", async () => {
  const { caches } = crearCaches();
  const red = { f: async () => new Response(JSON.stringify({ n: 1 }), { status: 200 }) };
  const oyentes = cargarSw(publicada, { caches, red });
  const primera = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  await (await primera.respuesta).json();
  await primera.terminar();
  red.f = async () => { throw new TypeError("Failed to fetch"); };
  const sinRed = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  assert.deepEqual(await (await sinRed.respuesta).json(), { n: 1 });
});

test("sw: el tamaño de una imagen sale de Content-Length, sin leer el cuerpo", async () => {
  const { caches, puts } = crearCaches();
  let leido = false;
  const cuerpo = () => new ReadableStream({
    pull(c) { leido = true; c.enqueue(new Uint8Array(10)); c.close(); },
  }, { highWaterMark: 0 });
  const red = {
    f: async () => new Response(cuerpo(), {
      status: 200, headers: { "Content-Type": "image/png", "Content-Length": String(3 * 1024 * 1024) },
    }),
  };
  const oyentes = cargarSw(publicada, { caches, red });
  const grande = pedirAlSw(oyentes, pedidoImagen(`${API}/f/tok-grande`));
  assert.equal((await grande.respuesta).status, 200);
  await grande.terminar();
  assert.equal(leido, false, "no leyó el cuerpo para medirlo");
  assert.equal(puts.length, 0, "más de 2 MB: no se guarda");

  // con Content-Length chico se guarda; sin Content-Length se mide con blob()
  red.f = async () => new Response(new Uint8Array(10), { status: 200, headers: { "Content-Type": "image/png", "Content-Length": "10" } });
  const chica = pedirAlSw(oyentes, pedidoImagen(`${API}/f/tok-chica`));
  await (await chica.respuesta).arrayBuffer();
  await chica.terminar();
  red.f = async () => new Response(new Uint8Array(3 * 1024 * 1024), { status: 200, headers: { "Content-Type": "image/png" } });
  const sinLargo = pedirAlSw(oyentes, pedidoImagen(`${API}/f/tok-sin-largo`));
  await (await sinLargo.respuesta).arrayBuffer();
  await sinLargo.terminar();
  assert.deepEqual(puts.map((p) => p.url), [`${API}/f/tok-chica`]);
});

test("sw: un <img> de /f/ se pide una vez con CORS, se guarda y luego sale de la caché", async () => {
  const { caches } = crearCaches();
  const llamadas = [];
  const red = {
    f: async (req) => {
      llamadas.push(req);
      return new Response("png", { status: 200, headers: { "Content-Type": "image/png", "Content-Length": "3" } });
    },
  };
  const oyentes = cargarSw(publicada, { caches, red });
  const p1 = pedirAlSw(oyentes, pedidoImagen(`${API}/f/tok-png`));
  assert.equal(await (await p1.respuesta).text(), "png");
  await p1.terminar();
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0].mode, "cors");
  assert.equal(llamadas[0].credentials, "omit");
  // la precarga (fetch de la app) la toma de la caché
  const p2 = pedirAlSw(oyentes, new Request(`${API}/f/tok-png`));
  assert.equal(await (await p2.respuesta).text(), "png");
  assert.equal(llamadas.length, 1);

  // sin red: un solo intento y el error sale
  red.f = async (req) => { llamadas.push(req); throw new TypeError("Failed to fetch"); };
  await assert.rejects(pedirAlSw(oyentes, pedidoImagen(`${API}/f/tok-otra`)).respuesta);
  assert.equal(llamadas.length, 2);
});

test("sw: /f/ que no es imagen va con la petición original (conserva Range) y una sola vez", async () => {
  const { caches, puts } = crearCaches();
  const llamadas = [];
  const red = {
    f: async (req) => {
      llamadas.push(req);
      return new Response("pdf", { status: 200, headers: { "Content-Type": "application/pdf", "Content-Length": "3" } });
    },
  };
  const oyentes = cargarSw(publicada, { caches, red });
  const pedido = new Request(`${API}/f/tok-pdf`, { headers: { Range: "bytes=0-99" } });
  const p = pedirAlSw(oyentes, pedido);
  assert.equal(await (await p.respuesta).text(), "pdf");
  await p.terminar();
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0], pedido, "la misma petición, con su Range");
  assert.equal(puts.length, 0, "un PDF no se guarda");

  // sin red: un solo intento, sin repetirla
  red.f = async (req) => { llamadas.push(req); throw new TypeError("Failed to fetch"); };
  await assert.rejects(pedirAlSw(oyentes, new Request(`${API}/f/tok-pdf2?descargar=1`)).respuesta);
  assert.equal(llamadas.length, 2);
});
