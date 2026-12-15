import { env } from "cloudflare:workers";
import { app } from "../src/index";
import { crearCodigoOficina } from "../src/oficina/acceso";

/** Llama al Worker en pruebas de oficina. */
export const pedirO = (ruta: string, init?: RequestInit) => Promise.resolve(app.request(`https://worker.prueba${ruta}`, init ?? {}, env));

const TABLAS = [
  "oficina_codigos", "oficina_equipos", "oficina_sesiones", "oficina_suscripciones", "oficina_personas", "oficina_sueldos", "oficina_conceptos",
  "oficina_distribuidores", "oficina_quincenas", "oficina_nomina", "oficina_gastos", "oficina_caja", "oficina_cargos", "oficina_pagos",
  "oficina_ajustes_pedidos", "oficina_hechos", "oficina_recordatorios",
];

/** Deja las tablas de oficina vacías y los ajustes como recién migrados (con ensayo apagado: las pruebas lo encienden cuando lo prueban). */
export async function limpiarOficina(): Promise<void> {
  await env.DB.batch([
    ...TABLAS.map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare(
      "UPDATE oficina_ajustes SET nombre = 'Boulevares', admin_nombre = 'Admin', admin_correo = 'admin@ejemplo.test', recargo = 250000, dias_aviso = 5, dias_limite = 3, umbral_pct = 30, caja_pct = 25, correo_activo = 1, icloud_activo = 1, ensayo = 0",
    ),
  ]);
}

/** Da de alta un equipo de oficina con el PIN dado; devuelve equipo, secreto y token. */
export async function altaOficina(pin = "482913"): Promise<{ equipo: string; secreto: string; token: string }> {
  const codigo = await crearCodigoOficina(env.DB);
  const r = await pedirO("/oficina/alta", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo, nombre: "Equipo de prueba", pin }) });
  if (r.status !== 201) throw new Error(`altaOficina: ${r.status}`);
  return (await r.json()) as { equipo: string; secreto: string; token: string };
}

/** Encabezados con la sesión de oficina. */
export const conOficina = (token: string) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
