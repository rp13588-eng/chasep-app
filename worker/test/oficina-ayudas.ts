import { env } from "cloudflare:workers";
import { app } from "../src/index";
import { vi } from "vitest";
import { crearCodigoOficina } from "../src/oficina/acceso";
import { pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

/** Llama al Worker en pruebas de oficina. */
export const pedirO = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));

const TABLAS = [
  "oficina_codigos", "oficina_equipos", "oficina_sesiones", "oficina_suscripciones", "oficina_personas", "oficina_sueldos", "oficina_conceptos",
  "oficina_distribuidores", "oficina_quincenas", "oficina_nomina", "oficina_gastos", "oficina_caja", "oficina_cargos", "oficina_pagos",
  "oficina_ajustes_pedidos", "oficina_hechos", "recordatorios_orden", "oficina_avisos_cola", "oficina_equipo_sucursales", "oficina_padron", "oficina_config",
];

/** Deja las tablas de oficina vacías y los ajustes como recién migrados (con ensayo apagado: las pruebas lo encienden cuando lo prueban). */
export async function limpiarOficina(): Promise<void> {
  await env.DB.batch([
    ...TABLAS.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    // Las suscripciones de Alejandro también: la base no se reinicia entre pruebas y un push a una que quedó saldría de verdad.
    env.DB.prepare("DELETE FROM suscripciones"),
    env.DB.prepare("DELETE FROM oficina_ajustes WHERE id <> 1"),
    env.DB.prepare(
      "UPDATE oficina_ajustes SET nombre = 'Boulevares', admin_nombre = 'Admin', admin_correo = 'admin@ejemplo.test', recargo = 250000, dias_aviso = 5, dias_limite = 3, umbral_pct = 30, caja_pct = 25, correo_activo = 1, icloud_activo = 1, ensayo = 0, rentas_desde = '', renta_autorizado = 1000000, renta_dj = 900000, padron_clave = 'BOULEVARES'",
    ),
  ]);
}

/** Da de alta un equipo de oficina con el PIN dado; devuelve equipo, secreto y token. */
export async function altaOficina(pin = "482913", sucursal = 1): Promise<{ equipo: string; secreto: string; token: string }> {
  const codigo = await crearCodigoOficina(env.DB, sucursal);
  const r = await pedirO("/oficina/alta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "Equipo de prueba", pin }) });
  if (r.status !== 201) throw new Error(`altaOficina: ${r.status}`);
  return (await r.json()) as { equipo: string; secreto: string; token: string };
}

/** Encabezados con la sesión de oficina (y la sucursal, si se dice). */
export const conOficina = (token: string, sucursal?: number) => ({
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
  ...(sucursal === undefined ? {} : { "X-Sucursal": String(sucursal) }),
});

/** Una sucursal más (en ensayo apagado, como la 1 en las pruebas); devuelve su id. */
export async function nuevaSucursal(nombre = "Zentrika", padron = "BOSQUES"): Promise<number> {
  const f = await env.DB.prepare("INSERT INTO oficina_ajustes (nombre, admin_nombre, admin_correo, ensayo, padron_clave) VALUES (?, 'Admin dos', 'dos@ejemplo.test', 0, ?) RETURNING id").bind(nombre, padron).first<{ id: number }>();
  return f!.id;
}


/** Silencio de Alejandro encendido o apagado (22:00–6:00). */
export async function silencioAlex(activo: boolean): Promise<void> {
  const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  const config = await (await pedir("/config", { headers: auth })).json<Record<string, unknown>>();
  await pedir("/config", { method: "PUT", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ ...config, silencio: { activo, inicio: "22:00", fin: "06:00" } }) });
}

/**
 * Suscribe un equipo de Alejandro (alex) y uno de oficina (ella), y espía fetch: cada push queda en `llamadas` con su destino.
 * Lo que no es push (Gmail simulado no llama a fetch) responde 200.
 */
export async function espiarPush(): Promise<{ llamadas: { url: string; a: "alex" | "ella" | "otro" }[] }> {
  await env.DB.batch([env.DB.prepare("DELETE FROM suscripciones"), env.DB.prepare("DELETE FROM oficina_suscripciones")]);
  const s = await suscripcionDePrueba("https://web.push.apple.com/alex");
  await pedir("/subscribe", { method: "POST", headers: { Authorization: `Bearer ${await sesionDePrueba()}`, "Content-Type": "application/json" }, body: JSON.stringify(s) });
  const e = await suscripcionDePrueba("https://web.push.apple.com/ella");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO oficina_suscripciones (endpoint, p256dh, auth, equipo_id) VALUES (?, ?, ?, 'eq')").bind(e.endpoint, e.keys.p256dh, e.keys.auth),
    env.DB.prepare("INSERT OR IGNORE INTO oficina_equipo_sucursales (equipo_id, sucursal) VALUES ('eq', 1)"),
  ]);
  const llamadas: { url: string; a: "alex" | "ella" | "otro" }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (entrada, init) => {
    const q = new Request(entrada as RequestInfo, init);
    llamadas.push({ url: q.url, a: q.url.endsWith("/alex") ? "alex" : q.url.endsWith("/ella") ? "ella" : "otro" });
    return new Response(null, { status: 201 });
  });
  return { llamadas };
}

/**
 * Catálogo de la maqueta (datos inventados): 7 personas, renta y mantenimiento fijos en la 2ª quincena, luz, internet, DHL y agua
 * variables, IMSS, impuestos y honorarios. Devuelve los ids por nombre.
 */
export async function catalogoMaqueta(): Promise<Record<string, number>> {
  const ids: Record<string, number> = {};
  const personas: [string, number, string][] = [
    ["Laura", 1400000, "2024-03-01"], ["Oscar", 1200000, "2024-03-01"], ["Diana", 1100000, "2024-03-01"], ["Pablo", 1000000, "2026-12-22"],
    ["Uno", 1100000, "2024-03-01"], ["Dos", 1100000, "2024-03-01"], ["Tres", 1100000, "2024-03-01"],
  ];
  for (const [nombre, mensual, alta] of personas) {
    const f = await env.DB.prepare("INSERT INTO oficina_personas (nombre, alta) VALUES (?, ?) RETURNING id").bind(nombre, alta).first<{ id: number }>();
    await env.DB.prepare("INSERT INTO oficina_sueldos (persona_id, desde, mensual) VALUES (?, ?, ?)").bind(f!.id, alta, mensual).run();
    ids[nombre] = f!.id;
  }
  const conceptos: [string, string, number | null, number | null][] = [
    ["Renta", "fijo", 2800000, 2], ["Mantenimiento", "fijo", 350000, 2], ["Luz", "variable", null, null], ["Internet", "variable", null, null],
    ["DHL", "variable", null, null], ["Agua", "variable", null, null], ["IMSS", "imss", null, null], ["Impuestos", "impuestos", null, null], ["Honorarios", "honorarios", null, null],
  ];
  for (const [nombre, bloque, fijo, q] of conceptos) {
    const f = await env.DB.prepare("INSERT INTO oficina_conceptos (nombre, bloque, monto_fijo, quincena, alta) VALUES (?, ?, ?, ?, '2024-01-01') RETURNING id").bind(nombre, bloque, fijo, q).first<{ id: number }>();
    ids[nombre] = f!.id;
  }
  return ids;
}
