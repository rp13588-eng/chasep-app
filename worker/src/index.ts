import { Hono } from "hono";
import { alerta } from "./alerta";
import { cors } from "hono/cors";
import { ajustes } from "./ajustes";
import { avisos } from "./avisos";
import { correo } from "./correo";
import { archivos } from "./archivos";
import { auth } from "./auth";
import { estadoTareas } from "./estado-tareas";
import { ingest } from "./ingest";
import { portalAbrir } from "./portal-abrir";
import { revisarFaltas } from "./notificar";
import { historico } from "./historico";
import { inicioVentas } from "./inicio-ventas";
import { budgetCorte } from "./budget-corte";
import { budgetTablero } from "./budget-tablero";
import { icloudMac } from "./icloud-mac";
import { financiero, revisarFinanciero } from "./financiero";
import { lideres } from "./lideres";
import { misAvisos, revisarMisAvisos } from "./mis-avisos";
import { CRON_AVISOS, revisarAvisosLibres } from "./mis-avisos-libres";
import { revisarOrganigramaLunes } from "./organigrama-drive";
import { minutas } from "./minutas";
import { bonosPin } from "./bonos-pin";
import { encabezados } from "./encabezados";
import { pendientes } from "./pendientes";
import { pregunta } from "./pregunta";
import { preguntaUso } from "./pregunta-uso";
import { resumen, resumenDeLas6 } from "./resumen";
import { recordarPortal } from "./portal";
import { vigilarPortal } from "./portal-vigia";
import { revisarImportantes, revisarImportantesIcloud } from "./importantes";
import { revisarExplicaciones } from "./explicacion";
import { tarjetas } from "./tarjetas";
import { vanessa } from "./vanessa";
import { oficina, origenPermitido } from "./oficina";
import { revisarOficina } from "./oficina/avisos";
import { recordatorios } from "./recordatorios";
import { repaso } from "./pendientes-repaso";
import { vigiaPreguntas } from "./vigia-preguntas";
import { recordatoriosIcloud, vigilarRecordatorios } from "./recordatorios-icloud";
import { revisarSeguimientos, seguimientos } from "./seguimientos";
import { revisarMuseCorreo } from "./muse-correo";
import { budgetLider } from "./budget-lider";

const app = new Hono<{ Bindings: Cloudflare.Env }>();

app.use(
  "*",
  cors({
    origin: (_origin, c) => origenPermitido(new URL(c.req.url).pathname, c.env),
    allowHeaders: ["Authorization", "Content-Type", "X-Sucursal", "X-Bonos-Llave", "X-Dia-Ensayo"],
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
app.route("/", estadoTareas);
app.route("/", portalAbrir);
app.route("/", correo);
app.route("/", resumen);
app.route("/", misAvisos);
app.route("/", pregunta);
app.route("/", preguntaUso);
app.route("/", historico);
app.route("/", pendientes);
app.route("/", repaso);
app.route("/", inicioVentas);
app.route("/", budgetCorte);
app.route("/", budgetTablero);
app.route("/", icloudMac);
app.route("/", encabezados);
app.route("/", financiero);
app.route("/", lideres);
app.route("/", minutas);
app.route("/", bonosPin);
app.route("/", oficina);
app.route("/", recordatorios);
app.route("/", alerta);
app.route("/", vigiaPreguntas);
app.route("/", recordatoriosIcloud);
app.route("/", seguimientos);
app.route("/", budgetLider);

/** Lo que hace cada disparo del cron. Una falla al revisar las faltas, al recordar el portal, al clasificar el correo o al explicar un reporte no detiene el resumen. */
export async function alCron(env: Cloudflare.Env, programadoMs: number): Promise<void> {
  await revisarFaltas(env, programadoMs).catch((e) => console.error("faltas", e));
  await recordarPortal(env, programadoMs).catch((e) => console.error("portal", e));
  await revisarImportantes(env, programadoMs).catch((e) => console.error("importantes", e));
  await revisarImportantesIcloud(env, programadoMs).catch((e) => console.error("importantes icloud", e));
  await revisarSeguimientos(env, programadoMs).catch((e) => console.error("seguimientos", e));
  await revisarExplicaciones(env, programadoMs).catch((e) => console.error("explicaciones", e));
  await revisarFinanciero(env, programadoMs).catch((e) => console.error("financiero", e));
  await revisarMuseCorreo(env, programadoMs).catch((e) => console.error("muse correo", e));
  await revisarOficina(env, programadoMs).catch((e) => console.error("oficina", e));
  await revisarMisAvisos(env, programadoMs).catch((e) => console.error("mis avisos", e));
  if (new Date(programadoMs).getUTCMinutes() === 0) await resumenDeLas6(env, programadoMs);
}

/**
 * El segundo cron: la orden del portal y los avisos libres. Una falla en uno no detiene al otro. Los lunes a las 7:05
 * (y 8:05 y 9:05 si falló) lee el organigrama del Drive; ese disparo no corre los avisos libres (tope de D1 por disparo).
 */
export async function alCronAvisos(env: Cloudflare.Env, programadoMs: number): Promise<void> {
  await vigilarPortal(env, programadoMs).catch((e) => console.error("portal vigía", e));
  await vigilarRecordatorios(env, programadoMs).catch((e) => console.error("recordatorios vigía", e));
  const organigrama = await revisarOrganigramaLunes(env, programadoMs).catch((e) => {
    console.error("organigrama drive", e);
    return true;
  });
  if (!organigrama) await revisarAvisosLibres(env, programadoMs).catch((e) => console.error("avisos libres", e));
}

export default {
  fetch: app.fetch,
  // Dos crons, cada uno cada 10 min:
  // - CRON_AVISOS, 5 min después del principal: revisa la última orden de "Entrar al portal" (portal-vigia.ts) y
  //   si la Mac mini dejó de leer Recordatorios (casi siempre una consulta cada una), y luego los avisos libres (mis-avisos-libres.ts).
  // - El principal (alCron): revisa los reportes que no llegaron, recuerda el portal pendiente y clasifica el correo
  //   nuevo (Importantes), entre otras cosas. En el minuto 0 de cada hora corre además el resumen de la mañana
  //   (resumen.ts), que solo sale en la primera hora después del silencio (6:00 CDMX).
  scheduled(evento, env, ctx) {
    ctx.waitUntil(
      evento.cron === CRON_AVISOS
        ? alCronAvisos(env, evento.scheduledTime)
        : alCron(env, evento.scheduledTime),
    );
  },
} satisfies ExportedHandler<Cloudflare.Env>;

export { app };
