import { Hono } from "hono";
import { cors } from "hono/cors";
import { ajustes } from "./ajustes";
import { avisos } from "./avisos";
import { archivos } from "./archivos";
import { auth } from "./auth";
import { ingest } from "./ingest";
import { resumenDeLas7 } from "./notificar";
import { tarjetas } from "./tarjetas";
import { vanessa } from "./vanessa";

const app = new Hono<{ Bindings: Cloudflare.Env }>();

app.use(
  "*",
  cors({
    origin: (_origin, c) => c.env.APP_ORIGIN,
    allowHeaders: ["Authorization", "Content-Type"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    maxAge: 86400,
  }),
);

app.get("/salud", (c) => c.json({ ok: true }));

app.route("/", ingest);
app.route("/", archivos);
app.route("/", auth);
app.route("/", tarjetas);
app.route("/", ajustes);
app.route("/", avisos);
app.route("/", vanessa);

export default {
  fetch: app.fetch,
  // Cron cada hora: el resumen solo sale en la primera hora después del silencio (7:00 CDMX).
  scheduled(evento, env, ctx) {
    ctx.waitUntil(resumenDeLas7(env, evento.scheduledTime));
  },
} satisfies ExportedHandler<Cloudflare.Env>;

export { app };
