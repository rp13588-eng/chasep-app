import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const fuente = await readFile(new URL("../../app/sw.js", import.meta.url), "utf8");
// Igual que scripts/publicar-app.sh: `sed "s/__VERSION__/<sha>/"`, sin g (la primera de cada línea).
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
        if (!g) return undefined;
        const r = new Response(g.cuerpo, { status: g.status, headers: g.headers });
        // La real devuelve la respuesta tal como se guardó: una redirigida sigue marcada así.
        if (g.redirigida) Object.defineProperty(r, "redirected", { value: true });
        return r;
      },
      async put(req, res) {
        puts.push({ cache: nombre, url: href(req) });
        const cuerpo = await res.arrayBuffer();
        if (fallaPut) throw new DOMException("cuota llena", "QuotaExceededError");
        m.set(href(req), { cuerpo, status: res.status, headers: [...res.headers], redirigida: res.redirected });
      },
      async delete(req) { return m.delete(href(req)); },
      async keys() { return [...m.keys()].map((u) => new Request(u)); },
      // Como la real: un texto se vuelve Request (modo de caché por defecto); un Request se pide tal cual.
      async addAll(lista) {
        for (const u of lista) {
          const req = typeof u === "string" ? new Request(href(u)) : u;
          await cache.put(req, await red(req));
        }
      },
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

// En el SW, una URL relativa se resuelve contra la del propio sw.js (en Node no hay base).
class RequestSw extends Request {
  constructor(entrada, init) {
    super(typeof entrada === "string" ? new URL(entrada, `${APP}/sw.js`).href : entrada, init);
  }
}

/** Carga sw.js en un contexto aislado y devuelve sus oyentes. `globales`: lo que se quiera agregar (AbortSignal…). */
function cargarSw(codigo, { caches, red, globales = {}, propio = {} }) {
  const oyentes = {};
  const self = {
    location: new URL(`${APP}/sw.js`),
    addEventListener: (tipo, f) => { oyentes[tipo] = f; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    ...propio,
  };
  const contexto = vm.createContext({
    self, caches, fetch: (...a) => red.f(...a), Request: RequestSw, Response, Headers, URL, Blob, DOMException, console,
    ...globales,
  });
  vm.runInContext(codigo, contexto);
  return oyentes;
}

/**
 * Despacha un fetch al SW: `respuesta` es lo de respondWith; `terminar()` espera los waitUntil.
 * Si el SW no lo atiende, el navegador va a la red por su cuenta: con `red`, eso es `respuesta`.
 */
function pedirAlSw(oyentes, request, red = null) {
  const pendientes = [];
  let respuesta = null;
  oyentes.fetch({
    request,
    respondWith(p) { respuesta = Promise.resolve(p); },
    waitUntil(p) { pendientes.push(p); },
  });
  if (respuesta === null && red) respuesta = Promise.resolve().then(() => red.f(request));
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

/** Una respuesta como la que da fetch tras seguir un redirect (Response no deja construir `redirected`). */
function redirigida(cuerpo) {
  return Object.defineProperty(new Response(cuerpo, { status: 200 }), "redirected", { value: true });
}

test("sw: Cloudflare redirige /index.html a /: la copia del shell no sale redirigida en una navegación sin red", async () => {
  for (const [nombre, codigo] of [["local", fuente], ["publicada", publicada]]) {
    const { caches, usarRed } = crearCaches();
    const red = {
      f: async (req) => (new URL(req.url).pathname === "/index.html" ? redirigida("<html>shell</html>") : new Response("otro", { status: 200 })),
    };
    usarRed((r) => red.f(r));
    const oyentes = cargarSw(codigo, { caches, red });
    await instalar(oyentes);
    red.f = async () => { throw new TypeError("Failed to fetch"); };
    // Una ruta que el shell no guardó cae en el respaldo (index.html); /index.html sale directo de la caché.
    for (const ruta of ["/ruta-sin-copia", "/index.html"]) {
      const nav = pedirAlSw(oyentes, { url: `${APP}${ruta}`, method: "GET", mode: "navigate", destination: "document", headers: new Headers() });
      const r = await nav.respuesta;
      assert.equal(r.redirected, false, `${nombre} ${ruta}`);
      assert.equal(r.status, 200, `${nombre} ${ruta}`);
      assert.equal(await r.text(), "<html>shell</html>", `${nombre} ${ruta}`);
    }
  }
});

test("sw: la precarga falla entera si un archivo del shell no responde 2xx", async () => {
  const { caches, usarRed } = crearCaches();
  const red = { f: async (req) => new Response("x", { status: new URL(req.url).pathname === "/js/app.js" ? 404 : 200 }) };
  usarRed((r) => red.f(r));
  const oyentes = cargarSw(publicada, { caches, red });
  await assert.rejects(instalar(oyentes), /js\/app\.js/);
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

test("sw: /estado va primero a la red y deja copia: sin red, la pantalla Estado sale de ahí", async () => {
  const { caches, puts } = crearCaches();
  const red = { f: async () => new Response(JSON.stringify({ ahora: "2026-12-07T03:45:00Z", filas: [{ tipo: "budget" }] }), { status: 200 }) };
  const oyentes = cargarSw(publicada, { caches, red });
  const primera = pedirAlSw(oyentes, new Request(`${API}/estado`));
  assert.equal((await (await primera.respuesta).json()).filas.length, 1);
  await primera.terminar();
  assert.deepEqual(puts, [{ cache: "api-v1", url: `${API}/estado` }]);
  // Con red, lo nuevo; sin red, la copia más reciente.
  red.f = async () => new Response(JSON.stringify({ ahora: "2026-12-07T03:46:00Z", filas: [] }), { status: 200 });
  const segunda = pedirAlSw(oyentes, new Request(`${API}/estado`));
  assert.equal((await (await segunda.respuesta).json()).ahora, "2026-12-07T03:46:00Z");
  await segunda.terminar();
  red.f = async () => { throw new TypeError("Failed to fetch"); };
  const sinRed = pedirAlSw(oyentes, new Request(`${API}/estado`));
  assert.equal((await (await sinRed.respuesta).json()).ahora, "2026-12-07T03:46:00Z");
  // Guardar los horarios no pasa por el service worker: un PUT nunca se contesta con una copia.
  assert.equal(pedirAlSw(oyentes, new Request(`${API}/horarios`, { method: "PUT", body: "{}" })).respuesta, null);
  // Una ruta parecida no entra en la red primero.
  assert.equal(pedirAlSw(oyentes, new Request(`${API}/estado/otra`)).respuesta, null);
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

// --- Ronda de arreglos 1 ---

const json = (datos) => new Response(JSON.stringify(datos), { status: 200, headers: { "Content-Type": "application/json" } });
const patchTarjeta = (id, cuerpo) => new Request(`${API}/cards/${id}`, {
  method: "PATCH", body: JSON.stringify(cuerpo), headers: { "Content-Type": "application/json" },
});
const sinRed = async () => { throw new TypeError("Failed to fetch"); };

test("sw: al instalar, el shell se pide sin la caché HTTP (las rutas no llevan hash y el navegador podría reusar una copia vieja)", async () => {
  const { caches, usarRed } = crearCaches();
  const pedidos = [];
  const red = { f: async (req) => { pedidos.push(req); return new Response("x", { status: 200 }); } };
  usarRed((r) => red.f(r));
  await instalar(cargarSw(publicada, { caches, red }));
  assert.ok(pedidos.length > 30, "pidió todo el shell");
  assert.deepEqual(pedidos.filter((r) => r.cache !== "reload").map((r) => r.url), []);
  assert.ok(pedidos.some((r) => r.url === `${APP}/index.html`));
});

test("sw: en local, lo que se guarda en el shell (también la página) se pide sin la caché HTTP", async () => {
  const { caches, puts } = crearCaches();
  const pedidos = [];
  const red = { f: async (req) => { pedidos.push(req); return new Response("x", { status: 200 }); } };
  const oyentes = cargarSw(fuente, { caches, red });
  const navegacion = { url: `${APP}/`, method: "GET", mode: "navigate", destination: "document", cache: "default", headers: new Headers() };
  for (const req of [navegacion, new Request(`${APP}/js/app.js`)]) {
    const p = pedirAlSw(oyentes, req);
    await (await p.respuesta).text();
    await p.terminar();
  }
  assert.equal(puts.length, 2, "las dos se guardaron en el shell");
  assert.deepEqual(pedidos.map((r) => [r.url, ["no-cache", "reload"].includes(r.cache)]), [[`${APP}/`, true], [`${APP}/js/app.js`, true]]);
});

test("sw: la tarjeta que devuelve un PATCH queda como la copia sin conexión", async () => {
  const { caches } = crearCaches();
  const red = { f: async () => json({ id: "c1", pie: "viejo", destinos: [{ destino: "Grupo Norte", marcado_en: null }] }) };
  const oyentes = cargarSw(publicada, { caches, red });
  const get = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  await (await get.respuesta).json();
  await get.terminar();

  // Se edita el pie y se marca: el Worker responde con la tarjeta nueva.
  red.f = async () => json({ id: "c1", pie: "nuevo", destinos: [{ destino: "Grupo Norte", marcado_en: "2026-12-04T10:00:00.000Z" }] });
  const patch = pedirAlSw(oyentes, patchTarjeta("c1", { pie: "nuevo" }), red);
  assert.equal((await (await patch.respuesta).json()).pie, "nuevo", "la app recibe la respuesta del Worker");
  await patch.terminar();

  // Al volver a la app sin red, la copia es la del PATCH, no la del GET de antes.
  red.f = sinRed;
  const copia = await (await pedirAlSw(oyentes, new Request(`${API}/cards/c1`)).respuesta).json();
  assert.equal(copia.pie, "nuevo");
  assert.equal(copia.destinos[0].marcado_en, "2026-12-04T10:00:00.000Z");
  // Un PATCH sin red falla: nunca se contesta con la copia.
  await assert.rejects(pedirAlSw(oyentes, patchTarjeta("c1", { pie: "otro" }), red).respuesta);
});

test("sw: un GET que salió antes que el PATCH y llega después no pisa la copia del PATCH", async () => {
  const { caches } = crearCaches();
  let soltarGet;
  const red = {
    f: async (req) => (req.method === "PATCH"
      ? json({ id: "c1", pie: "nuevo" })
      : new Promise((listo) => { soltarGet = () => listo(json({ id: "c1", pie: "antes" })); })),
  };
  const oyentes = cargarSw(publicada, { caches, red });
  const get = pedirAlSw(oyentes, new Request(`${API}/cards/c1`)); // al volver a la app, con la red lenta
  const patch = pedirAlSw(oyentes, patchTarjeta("c1", { pie: "nuevo" }), red);
  await (await patch.respuesta).json();
  await patch.terminar();
  soltarGet();
  await (await get.respuesta).json();
  await get.terminar();

  red.f = sinRed;
  assert.equal((await (await pedirAlSw(oyentes, new Request(`${API}/cards/c1`)).respuesta).json()).pie, "nuevo");
});

test("el shell precarga cada módulo de app/js (un módulo fuera de la lista no abre sin conexión)", async () => {
  const { readdir } = await import("node:fs/promises");
  const modulos = (await readdir(new URL("../../app/js/", import.meta.url))).filter((n) => n.endsWith(".js"));
  const faltan = modulos.filter((n) => !fuente.includes(`"js/${n}"`));
  assert.deepEqual(faltan, []);
});

test("cada archivo del shell existe en app/ (uno que falte hace fallar toda la instalación del service worker)", async () => {
  const { access } = await import("node:fs/promises");
  const lista = fuente.slice(fuente.indexOf("const ARCHIVOS_SHELL = ["), fuente.indexOf("];", fuente.indexOf("const ARCHIVOS_SHELL = [")));
  const rutas = [...lista.matchAll(/"([^"]+)"/g)].map((m) => m[1]).filter((r) => r !== "./");
  assert.ok(rutas.includes("icons/emblema.png"), "el emblema del encabezado va en el shell");
  const faltan = [];
  for (const r of rutas) await access(new URL(`../../app/${r}`, import.meta.url)).catch(() => faltan.push(r));
  assert.deepEqual(faltan, []);
});

test("index.html: el ícono, el emblema y cada pantalla de carga que nombra existen en app/icons", async () => {
  const { access } = await import("node:fs/promises");
  const html = await readFile(new URL("../../app/index.html", import.meta.url), "utf8");
  const rutas = [...html.matchAll(/(?:href|src)="(icons\/[^"]+)"/g)].map((m) => m[1]);
  assert.equal(rutas.filter((r) => r.startsWith("icons/carga-")).length, 8);
  const faltan = [];
  for (const r of rutas) await access(new URL(`../../app/${r}`, import.meta.url)).catch(() => faltan.push(r));
  assert.deepEqual(faltan, []);
});

// --- Ola final de arreglos ---

test("sw: con mala señal la red primero se rinde antes que la página (api.js: 10 s) y contesta con la copia", async () => {
  const { caches } = crearCaches();
  const limites = [];
  let vencer = null;
  const AbortSignalFalso = {
    timeout: (ms) => {
      limites.push(ms);
      const c = new AbortController();
      vencer = () => c.abort(new DOMException("Tiempo agotado", "TimeoutError"));
      return c.signal;
    },
  };
  const red = { f: async () => json({ id: "c1", pie: "guardado" }) };
  const oyentes = cargarSw(publicada, { caches, red, globales: { AbortSignal: AbortSignalFalso } });
  const primera = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  await (await primera.respuesta).json();
  await primera.terminar();

  // La red ya no contesta (una barra de señal): solo la corta la señal.
  red.f = (_req, op) => new Promise((_, rechazar) => {
    op?.signal?.addEventListener("abort", () => rechazar(op.signal.reason));
  });
  const lenta = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  assert.ok(limites.at(-1) < 10000, `límite de la red primero: ${limites.at(-1)} ms`);
  vencer();
  assert.equal((await (await lenta.respuesta).json()).pie, "guardado");
});

test("sw: no guarda el Historial, las búsquedas ni las páginas siguientes (api-v1 no crece sin tope)", async () => {
  const { caches, puts, almacen } = crearCaches();
  const red = { f: async () => json({ cards: [], siguiente: null }) };
  const oyentes = cargarSw(publicada, { caches, red });
  const noSeGuardan = [
    `${API}/cards?vista=historial&limite=30`,
    `${API}/cards?vista=historial&limite=30&q=radiograf%C3%ADa`,
    `${API}/cards?vista=bandeja&filtro=todo&limite=30&cursor=abc`,
    `${API}/cards?vista=bandeja&filtro=todo&limite=30&q=budget`,
  ];
  const seGuardan = [
    `${API}/cards?vista=bandeja&filtro=todo&limite=30`,
    `${API}/cards?vista=bandeja&filtro=avisos&limite=100`,
    `${API}/cards/c1`,
    `${API}/config`,
  ];
  for (const u of [...noSeGuardan, ...seGuardan]) {
    const p = pedirAlSw(oyentes, new Request(u));
    assert.equal((await p.respuesta).status, 200, u);
    await p.terminar();
  }
  assert.deepEqual(puts.map((p) => p.url), seGuardan);
  // Sin red, una búsqueda no tiene copia (falla) y la bandeja sí.
  red.f = sinRed;
  await assert.rejects(pedirAlSw(oyentes, new Request(noSeGuardan[1])).respuesta);
  assert.equal((await pedirAlSw(oyentes, new Request(seGuardan[0])).respuesta).status, 200);

  // Lo que guardó una versión anterior se borra al activar la nueva.
  await (await caches.open("api-v1")).put(new Request(noSeGuardan[0]), json({ cards: [] }));
  const pendientes = [];
  oyentes.activate({ waitUntil: (p) => pendientes.push(p) });
  await Promise.all(pendientes);
  assert.deepEqual([...almacen.get("api-v1").keys()], seGuardan);
});

// --- El límite de red del SW cubre también el cuerpo (residual R2) ---

/** Una señal que se vence cuando la prueba quiere: `vencer()` la aborta, como `AbortSignal.timeout` a los 8 s. */
function relojFalso() {
  const reloj = { limites: [], vencer: null, globales: null };
  reloj.globales = {
    AbortSignal: {
      timeout: (ms) => {
        reloj.limites.push(ms);
        const c = new AbortController();
        reloj.vencer = () => c.abort(new DOMException("Tiempo agotado", "TimeoutError"));
        return c.signal;
      },
    },
  };
  return reloj;
}

/** Cabeceras ya llegadas y cuerpo que no termina hasta `terminar()`; si la señal se aborta, el cuerpo falla. */
function respuestaConCuerpoTarde(op, { status = 200, texto = JSON.stringify({ id: "c1", pie: "de red" }) } = {}) {
  let terminar;
  const cuerpo = new ReadableStream({
    start(c) {
      terminar = () => { c.enqueue(new TextEncoder().encode(texto)); c.close(); };
      op.signal.addEventListener("abort", () => c.error(op.signal.reason));
    },
  });
  return { respuesta: new Response(cuerpo, { status, headers: { "Content-Type": "application/json" } }), terminar };
}

test("sw: si las cabeceras llegan a tiempo pero el cuerpo termina después del límite, contesta con la copia de api-v1", async () => {
  const { caches } = crearCaches();
  const reloj = relojFalso();
  const red = { f: async () => json({ id: "c1", pie: "guardado" }) };
  const oyentes = cargarSw(publicada, { caches, red, globales: reloj.globales });
  const primera = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  await (await primera.respuesta).json();
  await primera.terminar();

  let lenta;
  red.f = async (_req, op) => { lenta = respuestaConCuerpoTarde(op); return lenta.respuesta; };
  const p = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  await new Promise((r) => setImmediate(r)); // las cabeceras ya llegaron; el cuerpo sigue bajando
  reloj.vencer();
  const respuesta = await p.respuesta;
  assert.equal((await respuesta.json()).pie, "guardado", "la página recibe la copia, no un error");
});

test("sw: cabeceras y cuerpo dentro del límite: la respuesta trae el cuerpo de red con su status y Content-Type, y se guarda", async () => {
  const { caches, puts, almacen } = crearCaches();
  const reloj = relojFalso();
  const red = { f: async (_req, op) => {
    const lenta = respuestaConCuerpoTarde(op, { status: 200, texto: JSON.stringify({ id: "c1", pie: "de red" }) });
    setImmediate(lenta.terminar);
    return new Response(lenta.respuesta.body, { status: 200, statusText: "Listo", headers: { "Content-Type": "application/json; charset=utf-8", "X-Prueba": "1" } });
  } };
  const oyentes = cargarSw(publicada, { caches, red, globales: reloj.globales });
  const p = pedirAlSw(oyentes, new Request(`${API}/cards/c1`));
  const r = await p.respuesta;
  assert.equal(r.status, 200);
  assert.equal(r.statusText, "Listo");
  assert.equal(r.headers.get("Content-Type"), "application/json; charset=utf-8");
  assert.equal(r.headers.get("X-Prueba"), "1");
  assert.equal((await r.json()).pie, "de red");
  await p.terminar();
  assert.deepEqual(puts.map((x) => [x.cache, x.url]), [["api-v1", `${API}/cards/c1`]]);
  assert.equal(JSON.parse(new TextDecoder().decode(almacen.get("api-v1").get(`${API}/cards/c1`).cuerpo)).pie, "de red");
});

test("sw: un 4xx de red llega tal cual (no se guarda) y un estado sin cuerpo (204) se reconstruye sin cuerpo", async () => {
  const { caches, puts } = crearCaches();
  const oyentes = cargarSw(publicada, { caches, red: { f: async () => new Response(JSON.stringify({ error: "no existe" }), { status: 404 }) } });
  const p = pedirAlSw(oyentes, new Request(`${API}/cards/c9`));
  const r = await p.respuesta;
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, "no existe");
  const sin = cargarSw(publicada, { caches, red: { f: async () => new Response(null, { status: 204 }) } });
  const q = pedirAlSw(sin, new Request(`${API}/config`));
  const s = await q.respuesta;
  assert.equal(s.status, 204);
  assert.equal(await s.text(), "");
  await q.terminar();
  assert.equal(puts.length, 1, "el 204 es ok: se guarda como hoy; el 404 no");
});

test("sw: un /cards?vista=historial con el cuerpo tarde falla (no se guarda copia), como hoy sin copia", async () => {
  const { caches } = crearCaches();
  const reloj = relojFalso();
  const red = { f: async (_req, op) => respuestaConCuerpoTarde(op, { texto: JSON.stringify({ cards: [] }) }).respuesta };
  const oyentes = cargarSw(publicada, { caches, red, globales: reloj.globales });
  const p = pedirAlSw(oyentes, new Request(`${API}/cards?vista=historial&limite=30`));
  await new Promise((r) => setImmediate(r));
  reloj.vencer();
  await assert.rejects(p.respuesta);
});

// ---------- Avisos (Fase 2) ----------

/** Lo que el SW necesita para avisar: registro con showNotification, badge y ventanas abiertas. */
function entornoAvisos({ ventanas = [] } = {}) {
  const r = { avisos: [], badges: [], abiertas: [], mensajes: [], enfocadas: 0 };
  const ventana = (url) => ({
    url, focus: async () => { r.enfocadas++; }, postMessage: (m) => r.mensajes.push(m),
  });
  const propio = {
    registration: { scope: `${APP}/`, showNotification: async (titulo, op) => { r.avisos.push({ titulo, ...op }); } },
    navigator: { setAppBadge: async (n) => { r.badges.push(n); }, clearAppBadge: async () => { r.badges.push(0); } },
    clients: {
      claim: async () => {},
      matchAll: async () => ventanas.map(ventana),
      openWindow: async (url) => { r.abiertas.push(url); },
    },
  };
  return { r, propio };
}

async function despachar(oyente, evento) {
  const pendientes = [];
  oyente({ ...evento, waitUntil: (p) => pendientes.push(p) });
  await Promise.all(pendientes);
}

test("sw: un push muestra el aviso con título, cuerpo y tag de la tarjeta, y pone el badge", async () => {
  const { r, propio } = entornoAvisos();
  const oyentes = cargarSw(publicada, { caches: crearCaches(), red: { f: async () => new Response("") }, propio });
  const datos = { titulo: "Corte budget D", cuerpo: "92%", url: "#/tarjeta/budget-D", badge: 3, tag: "budget-D" };
  await despachar(oyentes.push, { data: { json: () => datos } });
  assert.equal(r.avisos.length, 1);
  assert.equal(r.avisos[0].titulo, "Corte budget D");
  assert.equal(r.avisos[0].body, "92%");
  assert.equal(r.avisos[0].tag, "budget-D");
  assert.equal(r.avisos[0].data.url, "#/tarjeta/budget-D");
  // Un aviso que reemplaza a otro con el mismo tag (la tarjeta cambió) vuelve a sonar.
  assert.equal(r.avisos[0].renotify, true);
  assert.deepEqual(r.badges, [3]);
});

test("sw: un push con badge 0 quita el número del ícono; uno sin datos igual muestra un aviso", async () => {
  const { r, propio } = entornoAvisos();
  const oyentes = cargarSw(publicada, { caches: crearCaches(), red: { f: async () => new Response("") }, propio });
  await despachar(oyentes.push, { data: { json: () => ({ titulo: "x", cuerpo: "", url: "#/", badge: 0, tag: "x" }) } });
  await despachar(oyentes.push, { data: null });
  assert.deepEqual(r.badges, [0]);
  assert.equal(r.avisos.length, 2);
  assert.equal(r.avisos[1].titulo, "CHASEP Reportes");
});

test("sw: al tocar el aviso, con la app abierta la enfoca y le pide abrir la tarjeta", async () => {
  const { r, propio } = entornoAvisos({ ventanas: [`${APP}/#/bandeja`] });
  const oyentes = cargarSw(publicada, { caches: crearCaches(), red: { f: async () => new Response("") }, propio });
  let cerrada = false;
  await despachar(oyentes.notificationclick, { notification: { data: { url: "#/tarjeta/a" }, close: () => { cerrada = true; } } });
  assert.equal(cerrada, true);
  assert.equal(r.enfocadas, 1);
  // El objeto viene de otro contexto (vm): se compara por su JSON.
  assert.equal(JSON.stringify(r.mensajes), JSON.stringify([{ tipo: "abrir", url: "#/tarjeta/a" }]));
  assert.deepEqual(r.abiertas, []);
});

test("sw: al tocar el aviso, sin la app abierta abre la tarjeta en una ventana nueva", async () => {
  const { r, propio } = entornoAvisos();
  const oyentes = cargarSw(publicada, { caches: crearCaches(), red: { f: async () => new Response("") }, propio });
  await despachar(oyentes.notificationclick, { notification: { data: { url: "#/tarjeta/a b" }, close: () => {} } });
  assert.deepEqual(r.abiertas, [`${APP}/#/tarjeta/a%20b`]);
});
