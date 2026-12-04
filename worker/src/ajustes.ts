import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { ErrorValidacion, leerConfig, validarConfig } from "./config";
import type { Config } from "./tipos";
import { ahoraISO } from "./util";

// Las rutas viven aparte de config.ts: auth → ingest → config no puede volver a importar auth.
type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

export const ajustes = new Hono<Ambiente>();
ajustes.use("/config", exigirSesion);

ajustes.get("/config", async (c) => c.json(await leerConfig(c.env.DB)));

// Dos llamadas a D1: leer lo guardado y un batch con las dos claves.
ajustes.put("/config", async (c) => {
  let cuerpo: unknown;
  try {
    cuerpo = await c.req.json();
  } catch {
    return c.json({ error: "el cuerpo no es JSON", campo: "cuerpo" }, 400);
  }
  const db = c.env.DB;
  const guardada = await leerConfig(db);
  let nueva: Config;
  try {
    nueva = validarConfig(cuerpo, guardada);
  } catch (e) {
    if (e instanceof ErrorValidacion) return c.json({ error: e.message, campo: e.campo }, 400);
    throw e;
  }
  nueva.actualizado = ahoraISO();
  const upsert = db.prepare(
    "INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
  );
  await db.batch([
    upsert.bind("tipos", JSON.stringify(nueva.tipos), nueva.actualizado),
    upsert.bind("silencio", JSON.stringify(nueva.silencio), nueva.actualizado),
  ]);
  return c.json(nueva);
});
