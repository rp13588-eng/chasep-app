// Pedido de Apple (24-dic-2026, alerta máxima que pidió Alejandro): cada correo de Apple sobre un pedido que llegue a su
// iCloud (confirmación, envío, listo para recoger, cambio, cancelación o entrega) le da un push urgente, también en el
// horario de silencio, y un recordatorio con prioridad alta en su app Recordatorios (lo crea el watcher). Solo lee y
// avisa: no contesta ni toca el correo. Se apaga sola con el correo de entrega (o a los 45 días). Corre en el segundo
// cron. Estado en `config.apple_pedido`.
import { correosDe, icloudConfigurado, SinIcloud, ErrorIcloud } from "./icloud";
import { contarPorReenviar, enviarATodos } from "./notificar";
import { crearRecordatorio } from "./recordatorios";

export const CLAVE = "apple_pedido";
const DOMINIO = "apple.com";
const MAX_VISTOS = 200;
const DURA_MS = 45 * 86_400_000;
const ATRAS_MS = 3 * 86_400_000; // la primera vez también cuenta lo de los últimos 3 días

export type Etapa = "confirmacion" | "envio" | "recoger" | "entregado" | "cancelado" | "cambio" | "otro";
export type Aviso = { id: string; etapa: Etapa; asunto: string; fecha: string; en: string };
export type EstadoApple = { activo: boolean; desde: string; vistos: string[]; avisos: Aviso[]; fin: string | null };

const PEDIDO = /\bpedido\b|\border\b|\bW\d{8,}\b/i;
const NUMERO = /\bW\d{8,}\b/;
// Lo de Apple que no es un pedido de la tienda: recibos del App Store, suscripciones, la cuenta y sus códigos.
const NO_ES = /recibo|receipt|factura|suscripci|subscription|apple id|cuenta de apple|apple account|c[oó]digo|verificaci|verification|inicio de sesi|sign[- ]?in|contraseña|password|apple music|icloud\+|apple tv\+/i;
const ENTREGADO = /\b(fue|ha sido|ya fue) entregad[oa]\b|\bse entreg[oó]\b|\bentregamos tu\b|\b(has been|was) delivered\b|\bdelivered\b(?! by| on)/i;
const CANCELADO = /cancelad[oa]|cancelaci[oó]n de tu pedido|\bcancel(l)?ed\b/i;
const RECOGER = /listo para (recoger|que lo recojas)|recoger tu pedido|ready for pickup/i;
const ENVIO = /\benviad[oa]\b|\bse envi[oó]\b|en camino|ya va|\bshipped\b|on its way|out for delivery|en ruta/i;
const CAMBIO = /cambio|actualizaci[oó]n|retras|nueva fecha|update|delay|changed/i;
const CONFIRMA = /recibimos|confirm|gracias por tu (pedido|compra)|estamos procesando|processing your order|thank you for your order/i;

/**
 * Qué dice un correo de Apple, por su asunto (el cuerpo de la confirmación habla de envío y entrega estimada). Del cuerpo
 * solo se toma "entregado" dicho claro. `null`: no es de un pedido (un recibo del App Store, la cuenta, un código).
 */
export function etapaApple(asunto: string, texto: string): Etapa | null {
  const todo = `${asunto}\n${texto.slice(0, 3000)}`;
  if (!PEDIDO.test(todo)) return null;
  if (NO_ES.test(asunto) && !NUMERO.test(todo)) return null;
  if (CANCELADO.test(asunto)) return "cancelado";
  if (ENTREGADO.test(asunto)) return "entregado";
  if (RECOGER.test(asunto)) return "recoger";
  if (ENVIO.test(asunto)) return "envio";
  if (CAMBIO.test(asunto)) return "cambio";
  if (CONFIRMA.test(asunto)) return "confirmacion";
  if (/\b(fue|ha sido|ya fue) entregad[oa]\b|\bse entreg[oó]\b|\b(has been|was) delivered\b/i.test(texto.slice(0, 3000))) return "entregado";
  return "otro";
}

const TITULOS: Record<Etapa, string> = {
  confirmacion: "🍎 Apple recibió tu pedido",
  envio: "🚚 Tu pedido de Apple va en camino",
  recoger: "🏬 Tu pedido de Apple está listo para recoger",
  entregado: "✅ Apple: tu pedido se entregó",
  cancelado: "⛔ Apple: pedido cancelado",
  cambio: "⚠️ Cambio en tu pedido de Apple",
  otro: "🍎 Correo de Apple sobre tu pedido",
};

export function textoAvisoApple(etapa: Etapa, asunto: string): { titulo: string; cuerpo: string } {
  const fin = etapa === "entregado" ? " · Ya no vigilo más correos del pedido." : "";
  return { titulo: TITULOS[etapa], cuerpo: `${asunto.slice(0, 140)}${fin}` };
}

/** Día y hora de la CDMX ("AAAA-MM-DD", "HH:MM"), unos minutos después de `ms`, para que el recordatorio suene ya. */
export function cuandoCdmx(ms: number): { dia: string; hora: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(ms + 2 * 60_000))
      .map((x) => [x.type, x.value]),
  );
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

export async function cargar(db: D1Database, ahoraMs: number): Promise<EstadoApple & { nuevo?: boolean }> {
  const v = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE).first<string>("valor");
  const base: EstadoApple = { activo: true, desde: new Date(ahoraMs - ATRAS_MS).toISOString(), vistos: [], avisos: [], fin: null };
  if (!v) return { ...base, nuevo: true };
  try {
    const e = JSON.parse(v) as Partial<EstadoApple>;
    return {
      activo: e.activo !== false,
      desde: typeof e.desde === "string" ? e.desde : base.desde,
      vistos: Array.isArray(e.vistos) ? e.vistos.filter((x) => typeof x === "string") : [],
      avisos: Array.isArray(e.avisos) ? e.avisos : [],
      fin: typeof e.fin === "string" ? e.fin : null,
    };
  } catch {
    return base;
  }
}

const guardar = (db: D1Database, e: EstadoApple, ahora: string) =>
  db.prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = ?2, actualizado = ?3")
    .bind(CLAVE, JSON.stringify(e), ahora);

/** Una vuelta: avisa de cada correo nuevo de Apple sobre el pedido. Devuelve los avisos que dio. No mira el silencio. */
export async function revisarPedidoApple(env: Cloudflare.Env, ahoraMs: number): Promise<Aviso[]> {
  if (!icloudConfigurado(env)) return [];
  const { nuevo, ...e } = await cargar(env.DB, ahoraMs);
  if (!e.activo) return [];
  const ahora = new Date(ahoraMs).toISOString();
  // La primera vez se guarda el arranque: desde ahí cuentan los 45 días.
  if (nuevo) await guardar(env.DB, e, ahora).run();
  if (ahoraMs - Date.parse(e.desde) > DURA_MS) {
    await guardar(env.DB, { ...e, activo: false, fin: ahora }, ahora).run();
    return [];
  }
  let correos: Awaited<ReturnType<typeof correosDe>>;
  try {
    correos = await correosDe(env, DOMINIO, Date.parse(e.desde), new Set(e.vistos));
  } catch (err) {
    if (err instanceof SinIcloud || err instanceof ErrorIcloud) { console.error("apple pedido", err.message); return []; }
    throw err;
  }
  if (!correos.length) return [];
  const nuevos: Aviso[] = [];
  for (const { m, texto } of correos) {
    e.vistos = [m.id, ...e.vistos.filter((x) => x !== m.id)].slice(0, MAX_VISTOS);
    const etapa = etapaApple(m.asunto, texto);
    if (!etapa) continue;
    nuevos.push({ id: m.id, etapa, asunto: m.asunto, fecha: m.fecha, en: ahora });
  }
  if (nuevos.some((a) => a.etapa === "entregado")) { e.activo = false; e.fin = ahora; }
  e.avisos = [...nuevos, ...e.avisos].slice(0, 50);
  // Primero se guarda (que un push que falla no repita el aviso en la siguiente vuelta), luego los recordatorios y el push.
  await guardar(env.DB, e, ahora).run();
  const { dia, hora } = cuandoCdmx(ahoraMs);
  for (const a of nuevos) {
    const t = textoAvisoApple(a.etapa, a.asunto);
    await crearRecordatorio(env, {
      uid: `apple-${a.id}`,
      titulo: `${t.titulo} — ${a.asunto}`.slice(0, 200),
      nota: "Correo de Apple en tu iCloud. Ábrelo en CHASEP Reportes › Correo › iCloud o en Mail.",
      vence: dia,
      hora,
      prioridad: 1,
    });
    await enviarATodos(env, { ...t, url: `#/correo/${encodeURIComponent(a.id)}`, badge: await contarPorReenviar(env.DB), tag: `apple-${a.id}` });
  }
  return nuevos;
}
