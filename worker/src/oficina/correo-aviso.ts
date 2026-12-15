/**
 * CHASEP Oficina · el único correo que manda el sistema: el aviso de 5 días a la administradora, desde el Gmail de Alejandro
 * (excepción del 14-dic-2026). Un solo destinatario (el de Ajustes), solo texto, sin montos ni nombres de personas.
 */
import { enviarNuevo } from "../gmail";
import { mimeRespuesta } from "../gmail-respuesta";
import { nombreQuincena } from "./quincena";

const CORREO = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
export const correoValido = (c: string) => CORREO.test(c) && c.length <= 120;
const URL_APP = "https://chasep-oficina.pages.dev";
const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const dia = (f: string) => DIAS[new Date(`${f}T12:00:00Z`).getUTCDay()];
const largo = (f: string) => `${dia(f)} ${+f.slice(8, 10)} de ${MESES[+f.slice(5, 7) - 1]}`;

export function textoAviso(d: { admin_nombre: string; quincena: string; pago: string; limite: string }): { asunto: string; texto: string; push: string } {
  const q = nombreQuincena(d.quincena).replace(" quincena", "");
  return {
    asunto: `Quincena ${q} · se paga el ${dia(d.pago)} ${+d.pago.slice(8, 10)}`,
    texto: `Hola, ${d.admin_nombre || "buen día"}. La quincena se paga el ${largo(d.pago)}. Mándala en CHASEP Oficina antes del ${largo(d.limite)}: ${URL_APP}`,
    push: `Mándala antes del ${largo(d.limite)}.`,
  };
}

export function mimeAviso(r: { de: string; para: string; asunto: string; texto: string }): string {
  if (!correoValido(r.para)) throw new Error("destinatario inválido");
  return mimeRespuesta({ de: r.de, para: [r.para], cc: [], asunto: r.asunto, enRespuestaA: "", referencias: "", texto: r.texto });
}

export async function enviarAviso(env: Cloudflare.Env, r: { para: string; asunto: string; texto: string }): Promise<void> {
  if (!correoValido(r.para)) throw new Error("destinatario inválido");
  await enviarNuevo(env, (de) => mimeAviso({ de, ...r }));
}
