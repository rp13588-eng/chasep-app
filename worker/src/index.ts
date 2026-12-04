import { Hono } from "hono";
import { cors } from "hono/cors";
import { archivos } from "./archivos";
import { ingest } from "./ingest";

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

export default app;
