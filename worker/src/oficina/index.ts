/** CHASEP Oficina: junta las rutas de la administradora (/oficina/*) y las de revisión de Alejandro (/oficina/admin/*). */
import { Hono } from "hono";
import { acceso, accesoAdmin } from "./acceso";
import { quincena } from "./quincena";
import { catalogo } from "./catalogo";
import { distribuidores, distribuidoresAdmin } from "./distribuidores";
import { revision } from "./revision";
import { carga } from "./carga";
import { padron, padronAdmin, padronIngest } from "./padron";

export const oficina = new Hono<{ Bindings: Cloudflare.Env }>();

oficina.route("/", acceso);
oficina.route("/", accesoAdmin);
oficina.route("/", quincena);
oficina.route("/", catalogo);
oficina.route("/", distribuidores);
oficina.route("/", distribuidoresAdmin);
oficina.route("/", revision);
oficina.route("/", carga);
oficina.route("/", padron);
oficina.route("/", padronAdmin);
oficina.route("/", padronIngest);

/** El origen al que CORS deja llamar: la app de oficina solo a /oficina/* (menos /oficina/admin/*); lo demás, la app de Alejandro. */
export function origenPermitido(ruta: string, env: Cloudflare.Env): string {
  return ruta.startsWith("/oficina/") && !ruta.startsWith("/oficina/admin/") ? env.OFICINA_ORIGIN : env.APP_ORIGIN;
}
