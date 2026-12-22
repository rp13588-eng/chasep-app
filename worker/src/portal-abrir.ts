// "Abrir el portal" en la Mac mini (8-dic-2026). Al tocar "Entrar al portal", la app deja aquí una orden y el
// watcher, que la lee cada pocos segundos, pone Chrome al frente en el portal Hycite: así, al entrar por Jump
// Desktop, el portal ya está ahí. La orden es solo una hora: no lleva dirección ni comando (eso vive fijo en
// `watcher/portal.py`), así que desde fuera no se le puede pedir a la Mac que abra otra cosa.
// Con `{ corte: true }` (14-dic-2026) la orden pide además el corte del portal: el watcher arranca la tarea
// CHASEP interno si no está corriendo ya. Sigue sin llevar dirección, comando ni texto: es un sí o no.
import { Hono } from "hono";
import { exigirSesion } from "./auth";
import { exigirIngest } from "./ingest";
import { ahoraISO } from "./util";
import {
  aplicarRespuesta, avisarFallas, cargarResultado, esperaCorte, guardarResultado, lineas, llegoCorte, resultadoNuevo,
} from "./portal-vigia";

type Ambiente = { Bindings: Cloudflare.Env; Variables: { sesionHash: string } };

const CLAVE = "portal_abrir";
const CLAVE_CORTE = "portal_corte"; // la hora de la última orden que pidió el corte

export const portalAbrir = new Hono<Ambiente>();

/** Las consultas que dejan una orden nueva (y, con `corte`, el pedido del corte). También la usa muse-correo.ts. */
export function ordenPortal(db: D1Database, pedido: string, corte: boolean): D1PreparedStatement[] {
  const guardar = db.prepare(
    "INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?2) ON CONFLICT (clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
  );
  return [
    guardar.bind(CLAVE, pedido),
    ...(corte ? [guardar.bind(CLAVE_CORTE, pedido)] : []),
    guardarResultado(db, resultadoNuevo(pedido, corte), pedido),
  ];
}

portalAbrir.post("/portal/abrir", exigirSesion, async (c) => {
  const pedido = ahoraISO();
  const cuerpo = await c.req.json().catch(() => null) as { corte?: unknown } | null;
  const corte = cuerpo?.corte === true;
  await c.env.DB.batch(ordenPortal(c.env.DB, pedido, corte));
  return c.json({ ok: true, pedido, corte });
});

// Lo que la Mac hizo con la última orden (19-dic-2026; `portal-vigia.ts`). `lineas` ya viene en palabras.
portalAbrir.get("/portal/estado", exigirSesion, async (c) => {
  const r = await cargarResultado(c.env.DB);
  if (!r) return c.json({ pedido: null, corte_pedido: false, lineas: [], pendiente: false });
  const ahora = Date.now();
  const llego = esperaCorte(r) ? await llegoCorte(c.env.DB, r) : null;
  const ls = lineas(r, ahora, llego);
  return c.json({
    pedido: r.pedido, corte_pedido: r.corte_pedido, lineas: ls,
    pendiente: ls.some((l) => l.nivel === "espera"),
  });
});

// La Mac contesta qué hizo con una orden: `{ pedido, portal?, portal_detalle?, corte?, corte_detalle? }`. Una
// respuesta de otra orden (ya hay una más nueva) se ignora. Si lo que contestó es una falla, avisa en seguida.
portalAbrir.post("/ingest/portal/resultado", exigirIngest, async (c) => {
  const cuerpo = await c.req.json().catch(() => null);
  const r = await cargarResultado(c.env.DB);
  const pedido = (cuerpo as { pedido?: unknown } | null)?.pedido;
  if (!r || pedido !== r.pedido) return c.json({ ok: true, guardado: false });
  const ahora = ahoraISO();
  const nuevo = aplicarRespuesta(r, cuerpo, ahora);
  if (typeof nuevo === "string") return c.json({ error: nuevo }, 400);
  await guardarResultado(c.env.DB, nuevo, ahora).run();
  const aviso = avisarFallas(c.env, nuevo, Date.now(), null).catch((e) => console.error("portal vigía", e));
  try {
    c.executionCtx.waitUntil(aviso);
  } catch {
    // Sin contexto de ejecución (pruebas): la promesa sigue sola.
  }
  return c.json({ ok: true, guardado: true });
});

// La edad la calcula el Worker: el reloj de la Mac no cuenta. El watcher solo corre una orden reciente.
portalAbrir.get("/ingest/portal", exigirIngest, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT clave, valor FROM config WHERE clave IN (?1, ?2)")
    .bind(CLAVE, CLAVE_CORTE).all<{ clave: string; valor: string }>();
  const f = results.find((r) => r.clave === CLAVE);
  if (!f) return c.json({ pedido: null, hace_s: null, corte: false });
  const corte = results.some((r) => r.clave === CLAVE_CORTE && r.valor === f.valor);
  return c.json({ pedido: f.valor, hace_s: Math.max(0, Math.floor((Date.now() - Date.parse(f.valor)) / 1000)), corte });
});
