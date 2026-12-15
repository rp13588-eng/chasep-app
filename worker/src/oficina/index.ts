/** CHASEP Oficina: junta las rutas de la administradora (/oficina/*) y las de revisión de Alejandro (/oficina/admin/*). */
import { Hono } from "hono";
import { acceso, accesoAdmin, exigirOficina, type AmbienteOficina } from "./acceso";
import { catalogo } from "./catalogo";

export const oficina = new Hono<{ Bindings: Cloudflare.Env }>();

const ella = new Hono<AmbienteOficina>();
ella.get("/oficina/inicio", exigirOficina, async (c) => {
  const a = await c.env.DB.prepare("SELECT nombre FROM oficina_ajustes WHERE id = 1").first<{ nombre: string }>();
  return c.json({ nombre: a?.nombre ?? "Oficina" });
});

oficina.route("/", acceso);
oficina.route("/", accesoAdmin);
oficina.route("/", ella);
oficina.route("/", catalogo);

/** El origen al que CORS deja llamar: la app de oficina solo a /oficina/* (menos /oficina/admin/*); lo demás, la app de Alejandro. */
export function origenPermitido(ruta: string, env: Cloudflare.Env): string {
  return ruta.startsWith("/oficina/") && !ruta.startsWith("/oficina/admin/") ? env.OFICINA_ORIGIN : env.APP_ORIGIN;
}
