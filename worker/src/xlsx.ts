// Lector mínimo de Excel (.xlsx) para Parámetros financieros (14-dic-2026): solo la primera hoja, como una tabla de
// celdas (texto, número o null). Un .xlsx es un ZIP de XML: se lee el directorio central del ZIP, se descomprimen con
// DecompressionStream("deflate-raw") solo las partes que hacen falta y el XML se recorre con expresiones simples.
// No entiende fórmulas (usa el valor guardado), fechas (quedan como número) ni estilos.

export type Celda = string | number | null;

/** Un archivo del ZIP: nombre y cómo sacar sus bytes. */
type Entrada = { nombre: string; metodo: number; comprimido: number; inicio: number };

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

function entradas(zip: Uint8Array): Map<string, Entrada> {
  // Fin del directorio central: firma 0x06054b50 en los últimos 64 KB + 22 bytes.
  let fin = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i--) {
    if (u32(zip, i) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new Error("no es un xlsx (sin directorio ZIP)");
  const total = u16(zip, fin + 10);
  let p = u32(zip, fin + 16);
  const lista = new Map<string, Entrada>();
  const dec = new TextDecoder();
  for (let n = 0; n < total; n++) {
    if (u32(zip, p) !== 0x02014b50) throw new Error("directorio ZIP dañado");
    const metodo = u16(zip, p + 10);
    const comprimido = u32(zip, p + 20);
    const largoNombre = u16(zip, p + 28);
    const largoExtra = u16(zip, p + 30);
    const largoComentario = u16(zip, p + 32);
    const local = u32(zip, p + 42);
    const nombre = dec.decode(zip.subarray(p + 46, p + 46 + largoNombre));
    if (u32(zip, local) !== 0x04034b50) throw new Error("cabecera ZIP dañada");
    const inicio = local + 30 + u16(zip, local + 26) + u16(zip, local + 28);
    lista.set(nombre, { nombre, metodo, comprimido, inicio });
    p += 46 + largoNombre + largoExtra + largoComentario;
  }
  return lista;
}

async function bytesDe(zip: Uint8Array, e: Entrada): Promise<Uint8Array> {
  const datos = zip.subarray(e.inicio, e.inicio + e.comprimido);
  if (e.metodo === 0) return datos;
  if (e.metodo !== 8) throw new Error(`compresión ZIP ${e.metodo} no soportada`);
  const salida = new Blob([datos]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(salida).arrayBuffer());
}

const ENTIDADES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function texto(xml: string): string {
  return xml.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENTIDADES[e] ?? m;
  });
}

/** Lo que hay entre las etiquetas <t> de un trozo (un texto compartido puede venir en varias "corridas"). */
function textoDeT(xml: string): string {
  let r = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) r += m[1];
  return texto(r);
}

/** Columna de una referencia ("AB12" → 27, base 0). */
function columna(ref: string): number {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0);
    if (c < 65 || c > 90) break;
    n = n * 26 + (c - 64);
  }
  return n - 1;
}

/** La primera hoja del libro (en el orden de workbook.xml) como filas de celdas. Filas vacías quedan como []. */
export async function leerXlsx(archivo: ArrayBuffer | Uint8Array): Promise<Celda[][]> {
  const zip = archivo instanceof Uint8Array ? archivo : new Uint8Array(archivo);
  const lista = entradas(zip);
  const leerTexto = async (nombre: string) => {
    const e = lista.get(nombre);
    // Algunos libros (los de 2025) escriben las etiquetas con prefijo (<x:row>, <x:c>): se quitan para leer igual.
    return e ? new TextDecoder().decode(await bytesDe(zip, e)).replace(/<(\/?)[A-Za-z][\w.-]*:(?=[A-Za-z])/g, "<$1") : null;
  };

  // Ruta de la primera hoja: workbook.xml (primer <sheet>) → su r:id en los rels. Si algo falta, la primera worksheets/*.xml.
  let ruta: string | null = null;
  const libro = await leerTexto("xl/workbook.xml");
  const rels = await leerTexto("xl/_rels/workbook.xml.rels");
  const id = libro ? /<sheet\b[^>]*\br:id="([^"]+)"/.exec(libro)?.[1] : undefined;
  if (id && rels) {
    const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${id}"`));
    const destino = rel ? /Target="([^"]+)"/.exec(rel)?.[1] : undefined;
    if (destino) ruta = destino.startsWith("/") ? destino.slice(1) : `xl/${destino}`;
  }
  if (!ruta || !lista.has(ruta)) {
    ruta = [...lista.keys()].filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()[0] ?? null;
  }
  if (!ruta) throw new Error("el xlsx no trae hojas");

  const compartidos: string[] = [];
  const ss = await leerTexto("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) compartidos.push(textoDeT(m[1]));

  const hoja = (await leerTexto(ruta)) ?? "";
  const filas: Celda[][] = [];
  for (const fm of hoja.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(/\br="(\d+)"/.exec(fm[1])?.[1] ?? filas.length + 1) - 1;
    const fila: Celda[] = [];
    for (const cm of (fm[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const atrib = cm[1];
      const ref = /\br="([A-Z]+)\d+"/.exec(atrib)?.[1];
      const col = ref ? columna(ref) : fila.length;
      const tipo = /\bt="([^"]+)"/.exec(atrib)?.[1] ?? "n";
      const dentro = cm[2] ?? "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(dentro)?.[1];
      let valor: Celda = null;
      if (tipo === "s") valor = v === undefined ? null : (compartidos[Number(v)] ?? null);
      else if (tipo === "inlineStr") valor = textoDeT(dentro);
      else if (tipo === "str" || tipo === "e") valor = v === undefined ? null : texto(v);
      else if (tipo === "b") valor = v === undefined ? null : Number(v);
      else if (v !== undefined && v !== "") {
        const n = Number(v);
        valor = Number.isFinite(n) ? n : texto(v);
      }
      while (fila.length < col) fila.push(null);
      fila[col] = valor;
    }
    while (filas.length < r) filas.push([]);
    filas[r] = fila;
  }
  return filas;
}
