// Agenda del resumen de las 6:00 (13-dic-2026): los eventos de hoy del calendario principal de Google, solo lectura.
// Pendientes (13-dic-2026): también los de mañana a 3 días, para las fechas cercanas del resumen, en la misma consulta
// que los de hoy (agendaHoyYProxima: una sola llamada a Calendar en el cron).
// Usa la misma conexión que el Correo, con el permiso `calendar.readonly` (PERMISO_AGENDA). Sin ese permiso, o sin la
// API de Calendar activada en Google Cloud, no truena: dice qué falta para que el resumen lo muestre.
import { cuenta, ErrorGmail, pedirConAcceso, SinGmail, tieneAgenda } from "./gmail";

const EVENTOS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const MAX_EVENTOS = 15;
const MAX_TEXTO = 120;
export const DESFASE_CDMX_MS = 6 * 3_600_000;
const MS_DIA = 86_400_000;

/** `dia`: el día de CDMX en que empieza ("AAAA-MM-DD"); los de todo el día no traen hora. */
export type Evento = { titulo: string; dia: string; inicio: string | null; fin: string | null; todo_el_dia: boolean; lugar: string | null };
/**
 * `sin_conexion`: Gmail no está conectado. `sin_permiso`: la conexión no trae el de la agenda (hay que volver a conectar).
 * `no_activada`: falta activar Calendar en Google Cloud. `error`: Google falló esta vez.
 */
export type Agenda = { estado: "ok" | "sin_conexion" | "sin_permiso" | "no_activada" | "error"; eventos: Evento[] };

/** "2026-12-14" (día de CDMX de un instante). */
export const diaCdmx = (ms: number) => new Date(ms - DESFASE_CDMX_MS).toISOString().slice(0, 10);

type ItemGoogle = {
  status?: string;
  summary?: string;
  location?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
};

const corto = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXTO);

/**
 * Los eventos que salen: sin cancelados ni los que Alejandro rechazó; por día y, en cada día, los de todo el día
 * primero (Google ya los ordena por hora).
 */
export function eventosDe(items: ItemGoogle[], max = MAX_EVENTOS): Evento[] {
  const vigentes = items.filter((i) => i.status !== "cancelled" && !(i.attendees ?? []).some((a) => a.self && a.responseStatus === "declined"));
  const eventos = vigentes.map((i) => ({
    titulo: corto(i.summary) || "(Sin título)",
    dia: i.start?.dateTime ? diaCdmx(Date.parse(i.start.dateTime)) : (i.start?.date ?? ""),
    inicio: i.start?.dateTime ?? null,
    fin: i.end?.dateTime ?? null,
    todo_el_dia: !i.start?.dateTime,
    lugar: corto(i.location) || null,
  }));
  // sort es estable: en cada día se queda el orden por hora de Google.
  return eventos.sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : Number(b.todo_el_dia) - Number(a.todo_el_dia))).slice(0, max);
}

/** Los eventos de un día de CDMX ("AAAA-MM-DD"). Nunca lanza. También lo usa Pregúntale a Claude (hoy y mañana). */
export async function agendaDelDia(env: Cloudflare.Env, dia: string): Promise<Agenda> {
  return agendaEntre(env, dia, dia);
}

/**
 * Parte una agenda de hoy en adelante: `hoy` lleva lo que empieza hoy o empezó antes y sigue (como antes la de un día);
 * `proxima`, solo lo que empieza después de hoy (lo que ya empezó no es una fecha cercana). Cada parte, hasta 15.
 */
export function partirAgenda(a: Agenda, hoy: string): { hoy: Agenda; proxima: Agenda } {
  return {
    hoy: { estado: a.estado, eventos: a.eventos.filter((e) => e.dia <= hoy).slice(0, MAX_EVENTOS) },
    proxima: { estado: a.estado, eventos: a.eventos.filter((e) => e.dia > hoy).slice(0, MAX_EVENTOS) },
  };
}

/** Los eventos de hoy y de los `dias` días siguientes (CDMX) en una sola llamada a Calendar, ya partidos. Nunca lanza. */
export async function agendaHoyYProxima(env: Cloudflare.Env, ahoraMs: number, dias = 3): Promise<{ hoy: Agenda; proxima: Agenda }> {
  const hoy = diaCdmx(ahoraMs);
  return partirAgenda(await agendaEntre(env, hoy, diaCdmx(ahoraMs + dias * MS_DIA), 100), hoy);
}

/** Los eventos de `desde` a `hasta` (días de CDMX, ambos incluidos). Nunca lanza: los problemas salen en `estado`. */
async function agendaEntre(env: Cloudflare.Env, desde: string, hasta: string, max = MAX_EVENTOS): Promise<Agenda> {
  const cta = await cuenta(env).catch(() => null);
  if (!cta) return { estado: "sin_conexion", eventos: [] };
  if (!tieneAgenda(cta)) return { estado: "sin_permiso", eventos: [] };
  const p = new URLSearchParams({
    timeMin: `${desde}T00:00:00-06:00`,
    timeMax: `${hasta}T23:59:59-06:00`,
    singleEvents: "true",
    orderBy: "startTime",
    maxResults: String(Math.max(30, max)),
    timeZone: "America/Mexico_City",
  });
  try {
    const r = await pedirConAcceso(env, `${EVENTOS}?${p}`);
    if (r.status === 403) {
      const cuerpo = (await r.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[]; status?: string } };
      const razones = (cuerpo.error?.errors ?? []).map((e) => e.reason);
      const apagada = razones.includes("accessNotConfigured") || (cuerpo.error?.status === "PERMISSION_DENIED" && !razones.includes("insufficientPermissions"));
      return { estado: apagada ? "no_activada" : "sin_permiso", eventos: [] };
    }
    if (!r.ok) throw new ErrorGmail(`Calendar ${r.status}`);
    const datos = (await r.json()) as { items?: ItemGoogle[] };
    return { estado: "ok", eventos: eventosDe(datos.items ?? [], max) };
  } catch (e) {
    if (e instanceof SinGmail) return { estado: "sin_conexion", eventos: [] };
    console.error("agenda", e);
    return { estado: "error", eventos: [] };
  }
}
