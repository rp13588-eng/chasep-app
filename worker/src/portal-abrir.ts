// "Abrir el portal" en la Mac mini (8-dic-2026). Al tocar "Entrar al portal", la app deja aquí una orden y el
// watcher, que la lee cada pocos segundos, pone Chrome al frente en el portal Hycite: así, al entrar por Jump
// Desktop, el portal ya está ahí. La orden es solo una hora: no lleva dirección ni comando (eso vive fijo en
// `watcher/portal.py`), así que desde fuera no se le puede pedir a la Mac que abra otra cosa.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { exigirIngest } from "./ingest";
import { ahoraISO } from "./util";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

const CLAVE = "portal_abrir";

export const portalAbrir = new Hono<Ambiente>();

portalAbrir.post("/portal/abrir", exigirSesion, async (c) => {
  const pedido = ahoraISO();
  await c.env.DB
    .prepare(
      "INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?2) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
    )
    .bind(CLAVE, pedido)
    .run();
  return c.json({ ok: true, pedido });
});

// La edad la calcula el Worker: el reloj de la Mac no cuenta. El watcher solo corre una orden reciente.
portalAbrir.get("/ingest/portal", exigirIngest, async (c) => {
  const f = await c.env.DB.prepare("SELECT valor FROM config WHERE clave = ?1").bind(CLAVE).first<{ valor: string }>();
  if (!f) return c.json({ pedido: null, hace_s: null });
  return c.json({ pedido: f.valor, hace_s: Math.max(0, Math.floor((Date.now() - Date.parse(f.valor)) / 1000)) });
});
