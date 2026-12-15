import type { AccionPlaud, ArchivoIngest } from "./tipos";
import { nfc } from "./util";

const MAX_ARCHIVOS = 60;
const MAX_LINK_BOTON = 40; // cabe en el botón del detalle
export const SHA_VALIDO = /^[0-9a-f]{64}$/;
const ID_VALIDO = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const FECHA_CON_ZONA = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

export type Fallo = { error: string; campo: string };

/** La entrada ya revisada y normalizada (NFC, fechas en UTC, opcionales con su valor por defecto). */
export type Entrada = {
  id: string;
  tipo: string;
  titulo: string;
  fecha: string;
  generado: string;
  archivos: ArchivoIngest[];
  miniatura: string | null;
  pie: string | null;
  texto_extra: string | null;
  link: string | null;
  link_boton: string | null;
  kpi: string | null;
  destinos: string[] | null;
  confirmacion: boolean;
  variables: Record<string, string>;
  importado: boolean;
  reenviada: boolean;
  en_bandeja: boolean;
  reemplaza: string[];
  acciones: AccionPlaud[] | null;
};

const esTexto = (x: unknown): x is string => typeof x === "string";
const esSha = (x: unknown): x is string => esTexto(x) && SHA_VALIDO.test(x);
const esId = (x: unknown): x is string => esTexto(x) && ID_VALIDO.test(x);
const esFecha = (x: unknown) => esTexto(x) && FECHA_CON_ZONA.test(x) && !Number.isNaN(Date.parse(x));
export const esObjeto = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
// Un opcional puede faltar o venir en null.
const falta = (x: unknown) => x === undefined || x === null;

function esArchivo(a: unknown): a is ArchivoIngest {
  if (!esObjeto(a)) return false;
  const { nombre, sha256, mime, bytes } = a;
  return esTexto(nombre) && nombre.length > 0 && esSha(sha256) && esTexto(mime) && mime.length > 0 &&
    Number.isSafeInteger(bytes) && (bytes as number) >= 0;
}

const MAX_ACCIONES = 30;
const textoHasta = (x: unknown, max: number) => esTexto(x) && x.trim().length > 0 && x.length <= max;
const opcionalHasta = (x: unknown, max: number) => falta(x) || textoHasta(x, max);

/** Una acción de Plaud bien formada; sus `entregables` tienen que ser archivos de la misma tarjeta. */
function esAccion(x: unknown, archivos: Set<string>): boolean {
  if (!esObjeto(x)) return false;
  const { texto, pidio, para, estado, entregables, borrador } = x;
  if (!textoHasta(texto, 200) || !opcionalHasta(pidio, 80) || !opcionalHasta(para, 40)) return false;
  if (estado !== "listo" && estado !== "falta") return false;
  if (!opcionalHasta(borrador, 4000) || !opcionalHasta(x.falta, 200) || !opcionalHasta(x.por_que, 200)) return false;
  if (!falta(x.origen) && x.origen !== "pedido" && x.origen !== "prevista") return false;
  if (falta(entregables)) return true;
  return Array.isArray(entregables) && entregables.length <= 10 &&
    entregables.every((n) => esTexto(n) && archivos.has(nfc(n)));
}

/** Revisa el cuerpo contra `EntradaIngest`. Devuelve el primer campo que no cuadra, o null. */
export function validar(e: Record<string, unknown>): Fallo | null {
  const mal = (campo: string): Fallo => ({ error: `${campo} inválido`, campo });
  if (!esId(e.id)) return mal("id");
  if (!esTexto(e.tipo) || e.tipo.length === 0) return mal("tipo");
  if (!esTexto(e.titulo) || e.titulo.length < 1 || e.titulo.length > 200) return mal("titulo");
  if (!esFecha(e.fecha)) return mal("fecha");
  if (!esFecha(e.generado)) return mal("generado");
  const a = e.archivos;
  if (!Array.isArray(a) || a.length > MAX_ARCHIVOS || !a.every(esArchivo)) return mal("archivos");
  // Dos nombres iguales tras NFC chocarían en la llave (card_id, nombre).
  if (new Set(a.map((x) => nfc(x.nombre))).size !== a.length) return mal("archivos");
  if (!falta(e.miniatura) && !(esObjeto(e.miniatura) && esSha(e.miniatura.sha256))) return mal("miniatura");
  for (const campo of ["pie", "texto_extra", "link", "kpi"]) {
    if (!falta(e[campo]) && !esTexto(e[campo])) return mal(campo);
  }
  const boton = e.link_boton;
  if (!falta(boton) && !(esTexto(boton) && boton.trim().length <= MAX_LINK_BOTON)) return mal("link_boton");
  const d = e.destinos;
  if (!falta(d) && !(Array.isArray(d) && d.every((x) => esTexto(x) && x.length > 0))) return mal("destinos");
  for (const campo of ["confirmacion", "importado", "en_bandeja"]) {
    if (!falta(e[campo]) && typeof e[campo] !== "boolean") return mal(campo);
  }
  const v = e.variables;
  if (!falta(v) && !(esObjeto(v) && Object.values(v).every(esTexto))) return mal("variables");
  const inicial = e.estado_inicial;
  if (!falta(inicial) && inicial !== "por_reenviar" && inicial !== "reenviada") return mal("estado_inicial");
  const r = e.reemplaza;
  if (!falta(r) && !(Array.isArray(r) && r.every(esId))) return mal("reemplaza");
  const acc = e.acciones;
  const nombres = new Set(a.map((x) => nfc(x.nombre)));
  if (!falta(acc) && !(Array.isArray(acc) && acc.length <= MAX_ACCIONES && acc.every((x) => esAccion(x, nombres)))) {
    return mal("acciones");
  }
  return null;
}
