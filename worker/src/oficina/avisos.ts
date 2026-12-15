/**
 * CHASEP Oficina · cron (cada disparo de los 10 min). Con la hora de la CDMX:
 * - día de aviso (5 días antes del pago), de 9:00 en adelante: push a ella y el correo (si está encendido);
 * - día límite, a las 9:00 y a las 15:00: push de recordatorio a ella;
 * - después del límite sin enviar: push a Alejandro y recordatorio en sus Recordatorios de iCloud;
 * - días 1 a 3 del mes, de 9:00 en adelante: recargos de rentas atrasadas y un push a Alejandro;
 * - la cola de avisos a Alejandro que cayeron en su silencio;
 * - una vez al día, el padrón de distribuidores (padron.ts).
 * Todo por sucursal (las claves de la sucursal 1 son las de siempre; las otras llevan `s<id>:`).
 * Cada cosa sale una vez: la clave se aparta en oficina_hechos antes de mandar y se suelta si falla (el siguiente disparo
 * reintenta). En ensayo no sale nada ni se apartan claves; los recargos sí se calculan (quedan marcados como ensayo).
 */
import { crearRecordatorio } from "../recordatorios";
import { avisarAlex, avisarElla, claveSuc, sucursales, vaciarCola, type Ajustes } from "./avisar";
import { actualizarPadron } from "./padron";
import { fechasDeId, quincenaDe } from "./calculo";
import { enviarAviso, textoAviso } from "./correo-aviso";
import { asegurarRentas, ponerRecargos } from "./distribuidores";
import { mesesAntes } from "./quincena";
import { nombreQuincena, pesos } from "./quincena";

const DESFASE_CDMX_MS = 6 * 3_600_000;
const SIN_ENVIAR = ["borrador", "ajustes"];

async function apartar(db: D1Database, clave: string): Promise<boolean> {
  const r = await db.prepare("INSERT OR IGNORE INTO oficina_hechos (clave, hecho) VALUES (?, ?)").bind(clave, new Date().toISOString()).run();
  return r.meta.changes > 0;
}
const soltar = (db: D1Database, clave: string) => db.prepare("DELETE FROM oficina_hechos WHERE clave = ?").bind(clave).run();

/** Un push que no llegó a ningún equipo cuenta como fallo: la clave se suelta y el siguiente disparo lo intenta otra vez. */
async function debeLlegar(envio: Promise<{ enviados: number; encolado?: boolean }>): Promise<void> {
  const r = await envio;
  if (!r.encolado && r.enviados === 0) throw new Error("el push no llegó a ningún equipo");
}

/** Aparta la clave y corre `hacer`; si falla, la suelta para el siguiente disparo. */
async function unaVez(db: D1Database, clave: string, hacer: () => Promise<unknown>): Promise<void> {
  if (!(await apartar(db, clave))) return;
  try {
    await hacer();
  } catch (e) {
    await soltar(db, clave);
    console.error("oficina", clave, e instanceof Error ? e.message : e);
  }
}

export async function revisarOficina(env: Cloudflare.Env, programadoMs: number): Promise<void> {
  const db = env.DB;
  const local = new Date(programadoMs - DESFASE_CDMX_MS);
  const hoy = local.toISOString().slice(0, 10);
  // Cada sucursal por su lado: una que falle no detiene a las otras.
  for (const aj of await sucursales(db)) {
    try {
      await revisarSucursal(env, aj, programadoMs);
    } catch (e) {
      console.error("oficina sucursal", aj.id, e instanceof Error ? e.message : e);
    }
  }
  // El padrón de distribuidores, una vez al día de 7:00 en adelante (falle o no: el error queda en su estado).
  if (local.getUTCHours() >= 7 && (await apartar(db, `padron:${hoy}`))) await actualizarPadron(env);
  await vaciarCola(env, programadoMs);
}

async function revisarSucursal(env: Cloudflare.Env, aj: Ajustes, programadoMs: number): Promise<void> {
  const db = env.DB;
  const s = aj.id;
  const k = (clave: string) => claveSuc(s, clave);
  const local = new Date(programadoMs - DESFASE_CDMX_MS);
  const hoy = local.toISOString().slice(0, 10);
  const hora = local.getUTCHours();
  const q = quincenaDe(hoy);
  const id = `${q.anio}-${String(q.mes).padStart(2, "0")}-${q.n}`;
  const f = fechasDeId(id, aj.dias_limite, aj.dias_aviso);
  const estado = (await db.prepare("SELECT estado FROM oficina_quincenas WHERE sucursal = ? AND id = ?").bind(s, id).first<{ estado: string }>())?.estado ?? "borrador";
  const pendiente = SIN_ENVIAR.includes(estado);
  const desde9 = hora >= 9;

  // Recargos: se calculan también en ensayo (quedan marcados como ensayo), pero el aviso no sale.
  const diaMes = +hoy.slice(8, 10);
  const mes = hoy.slice(0, 7);
  // Las rentas nacen solas: la del mes en cada disparo (INSERT OR IGNORE) y la del anterior antes de sus recargos.
  await asegurarRentas(db, mes, s);
  if (diaMes <= 3 && (diaMes > 1 || desde9)) {
    await asegurarRentas(db, mesesAntes(mes, 1)[0], s);
    const nuevos = await ponerRecargos(db, mes, s);
    if (nuevos.length && !aj.ensayo) {
      const lista = nuevos.map((r) => `${r.numero} ${r.nombre}`).join(", ");
      await unaVez(db, k(`recargo:${mes}`), () =>
        avisarAlex(env, k(`recargo:${mes}`), `Oficina · ${aj.nombre}: ${nuevos.length === 1 ? "1 recargo" : `${nuevos.length} recargos`} de ${pesos(aj.recargo)}`, `Rentas sin pagar: ${lista}`, programadoMs, s),
      );
    }
  }

  if (!aj.ensayo && pendiente) {
    const texto = textoAviso({ admin_nombre: aj.admin_nombre, quincena: id, pago: f.pago, limite: f.limite });
    if (hoy >= f.aviso && hoy < f.limite && (hoy > f.aviso || desde9)) {
      await unaVez(db, k(`aviso5:${id}`), () => debeLlegar(avisarElla(env, texto.asunto, texto.push, s)));
      if (aj.correo_activo && aj.admin_correo) {
        await unaVez(db, k(`aviso5correo:${id}`), () => enviarAviso(env, { para: aj.admin_correo, asunto: texto.asunto, texto: texto.texto }));
      }
    }
    if (hoy === f.limite && desde9) {
      await unaVez(db, k(`limite9:${id}`), () => debeLlegar(avisarElla(env, "Hoy es el último día para mandar la quincena", texto.asunto, s)));
      if (hora >= 15) await unaVez(db, k(`limite15:${id}`), () => debeLlegar(avisarElla(env, "La quincena sigue sin mandarse", `Hoy vence · ${texto.asunto}`, s)));
    }
    if (hoy > f.limite && hoy <= f.pago) {
      const titulo = `⚠️ No llegó la quincena de ${aj.nombre}`;
      const cuerpo = `${nombreQuincena(id)}: venció el ${f.limite} y se paga el ${f.pago}.`;
      await unaVez(db, k(`nollego:${id}`), () => debeLlegar(avisarAlex(env, k(`nollego:${id}`), titulo, cuerpo, programadoMs, s)));
      if (aj.icloud_activo) await unaVez(db, k(`icloud:${id}`), () => crearRecordatorio(env, { uid: s === 1 ? `oficina-${id}` : `oficina-s${s}-${id}`, titulo, nota: cuerpo, vence: f.pago }));
    }
  }
}
