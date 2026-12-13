// Cliente IMAP mínimo (13-dic-2026) para leer el correo de iCloud desde el Worker: saludo, LOGIN, SELECT/EXAMINE,
// UID SEARCH, UID FETCH y UID STORE. Habla con un `Transporte` (un socket TLS de Cloudflare o el servidor simulado de
// las pruebas), así que el mismo código corre en producción, en `wrangler dev` y en vitest.

/** Un canal de bytes: el socket TLS (cloudflare:sockets) o un simulado. `leer` da null cuando el otro lado cierra. */
export interface Transporte {
  leer(): Promise<Uint8Array | null>;
  escribir(datos: Uint8Array): Promise<void>;
  cerrar(): Promise<void>;
}

/** La red o el protocolo fallaron (se cerró, respondió algo que no se entiende, tardó demasiado). */
export class ErrorImap extends Error {}
/** El servidor contestó NO o BAD a un comando (por ejemplo, LOGIN con una contraseña que ya no vale). */
export class RechazoImap extends Error {
  constructor(readonly estado: "NO" | "BAD", mensaje: string) {
    super(mensaje);
  }
}

/** Una respuesta del servidor: el texto con cada literal {n} cambiado por \u0000<i>\u0000, y los literales aparte. */
export type Respuesta = { texto: string; literales: Uint8Array[] };

const CRLF = new Uint8Array([13, 10]);
const utf8 = new TextDecoder("utf-8");
const codificar = (s: string) => new TextEncoder().encode(s);

function juntar(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const r = new Uint8Array(a.length + b.length);
  r.set(a);
  r.set(b, a.length);
  return r;
}

/** "texto" con comillas, para LOGIN: escapa \ y ". Rechaza saltos de línea (romperían el comando). */
export function entreComillas(s: string): string {
  if (/[\r\n\0]/.test(s)) throw new ErrorImap("texto no válido para IMAP");
  return `"${s.replace(/[\\"]/g, (x) => `\\${x}`)}"`;
}

export class ClienteImap {
  private buf: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private n = 0;

  constructor(private readonly t: Transporte) {}

  private async llenar(): Promise<void> {
    const d = await this.t.leer();
    if (!d) throw new ErrorImap("el servidor cerró la conexión");
    this.buf = juntar(this.buf, d);
  }

  /** Una línea hasta CRLF (sin él). */
  private async linea(): Promise<string> {
    for (;;) {
      for (let i = 0; i + 1 < this.buf.length; i++) {
        if (this.buf[i] === 13 && this.buf[i + 1] === 10) {
          const l = utf8.decode(this.buf.subarray(0, i));
          this.buf = this.buf.slice(i + 2);
          return l;
        }
      }
      await this.llenar();
    }
  }

  private async bytes(n: number): Promise<Uint8Array> {
    while (this.buf.length < n) await this.llenar();
    const r = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return r;
  }

  /** Una respuesta completa: la línea y sus literales {n} (que pueden traer saltos de línea). */
  async respuesta(): Promise<Respuesta> {
    let texto = "";
    const literales: Uint8Array[] = [];
    for (;;) {
      const l = await this.linea();
      const m = /\{(\d+)\+?\}$/.exec(l);
      if (!m) return { texto: texto + l, literales };
      texto += `${l.slice(0, m.index)}\u0000${literales.length}\u0000`;
      literales.push(await this.bytes(Number(m[1])));
    }
  }

  /** El saludo del servidor: "* OK …". */
  async saludo(): Promise<void> {
    const r = await this.respuesta();
    if (!/^\* (OK|PREAUTH)\b/i.test(r.texto)) throw new ErrorImap(`saludo inesperado: ${r.texto.slice(0, 60)}`);
  }

  /** Manda un comando y junta las respuestas sin etiqueta hasta la suya. NO/BAD lanzan RechazoImap. */
  async comando(cmd: string): Promise<Respuesta[]> {
    const etiqueta = `c${++this.n}`;
    await this.t.escribir(juntar(codificar(`${etiqueta} ${cmd}`), CRLF));
    const sueltas: Respuesta[] = [];
    for (;;) {
      const r = await this.respuesta();
      if (r.texto.startsWith(`${etiqueta} `)) {
        const [, estado, resto] = /^\S+ (\S+) ?(.*)$/.exec(r.texto) ?? [];
        const e = (estado ?? "").toUpperCase();
        if (e === "OK") return sueltas;
        if (e === "NO" || e === "BAD") throw new RechazoImap(e, resto ?? "");
        throw new ErrorImap(`respuesta inesperada: ${r.texto.slice(0, 60)}`);
      }
      sueltas.push(r);
    }
  }

  async cerrar(): Promise<void> {
    await this.t.cerrar().catch(() => {});
  }
}

// --- Leer las respuestas: SEARCH, UIDVALIDITY y FETCH.

/** "* SEARCH 4 8 15" → [4, 8, 15] (los UID si el comando fue UID SEARCH). */
export function uidsDeBusqueda(rs: Respuesta[]): number[] {
  const r: number[] = [];
  for (const x of rs) {
    const m = /^\* SEARCH\b(.*)$/i.exec(x.texto);
    if (m) for (const n of m[1].trim().split(/\s+/)) if (/^\d+$/.test(n)) r.push(Number(n));
  }
  return r;
}

/** "* OK [UIDVALIDITY 1712345678]" de SELECT/EXAMINE. */
export function uidValidity(rs: Respuesta[]): string | null {
  for (const x of rs) {
    const m = /\[UIDVALIDITY (\d+)\]/i.exec(x.texto);
    if (m) return m[1];
  }
  return null;
}

type Valor = string | Uint8Array | null | Valor[];

/** Parte la lista de un FETCH en átomos, textos entre comillas, literales y listas (con paréntesis anidados). */
function leerLista(texto: string, literales: Uint8Array[], desde: number): { valor: Valor[]; fin: number } {
  const lista: Valor[] = [];
  let i = desde;
  while (i < texto.length) {
    const c = texto[i];
    if (c === " ") { i++; continue; }
    if (c === ")") return { valor: lista, fin: i + 1 };
    if (c === "(") {
      const sub = leerLista(texto, literales, i + 1);
      lista.push(sub.valor);
      i = sub.fin;
      continue;
    }
    if (c === '"') {
      let s = "";
      i++;
      while (i < texto.length && texto[i] !== '"') {
        if (texto[i] === "\\" && i + 1 < texto.length) i++;
        s += texto[i++];
      }
      lista.push(s);
      i++;
      continue;
    }
    if (c === "\u0000") {
      const fin = texto.indexOf("\u0000", i + 1);
      lista.push(literales[Number(texto.slice(i + 1, fin))] ?? null);
      i = fin + 1;
      continue;
    }
    // Átomo; lo que va entre [ ] (BODY[HEADER.FIELDS (FROM)]) es parte de él, con espacios y paréntesis.
    let s = "";
    let corchetes = 0;
    while (i < texto.length) {
      const d = texto[i];
      if (d === "[") corchetes++;
      else if (d === "]") corchetes--;
      else if (corchetes === 0 && (d === " " || d === "(" || d === ")")) break;
      s += d;
      i++;
    }
    lista.push(s.toUpperCase() === "NIL" ? null : s);
  }
  return { valor: lista, fin: i };
}

export type DatosFetch = {
  uid: number;
  flags: string[];
  fecha: string | null; // INTERNALDATE tal cual
  tamano: number | null;
  /** Por sección pedida, sin el origen parcial: "BODY[]", "BODY[HEADER.FIELDS (FROM SUBJECT DATE)]", … */
  cuerpos: Map<string, Uint8Array>;
};

/** Las respuestas "* n FETCH (…)" de un UID FETCH. Las que no traen UID se ignoran. */
export function datosDeFetch(rs: Respuesta[]): DatosFetch[] {
  const salida: DatosFetch[] = [];
  for (const r of rs) {
    const m = /^\* \d+ FETCH \(/i.exec(r.texto);
    if (!m) continue;
    const { valor } = leerLista(r.texto, r.literales, m[0].length);
    const d: DatosFetch = { uid: 0, flags: [], fecha: null, tamano: null, cuerpos: new Map() };
    for (let i = 0; i + 1 < valor.length; i += 2) {
      const k = typeof valor[i] === "string" ? (valor[i] as string).toUpperCase() : "";
      const v = valor[i + 1];
      if (k === "UID") d.uid = Number(v);
      else if (k === "FLAGS" && Array.isArray(v)) d.flags = v.filter((x): x is string => typeof x === "string");
      else if (k === "INTERNALDATE" && typeof v === "string") d.fecha = v;
      else if (k === "RFC822.SIZE") d.tamano = Number(v);
      else if (k.startsWith("BODY[")) {
        const seccion = k.replace(/<\d+>$/, "");
        d.cuerpos.set(seccion, v instanceof Uint8Array ? v : codificar(typeof v === "string" ? v : ""));
      }
    }
    if (d.uid > 0) salida.push(d);
  }
  return salida;
}

const MESES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Fecha para SEARCH SINCE: "6-Dec-2026" (en UTC; IMAP compara solo el día). */
export function fechaImap(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCDate()}-${MESES[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** INTERNALDATE ("12-Dec-2026 10:05:00 -0600") → ISO; si no se entiende, null. */
export function isoDeInternal(s: string | null): string | null {
  const m = /^\s*(\d{1,2})-(\w{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(s ?? "");
  if (!m) return null;
  const mes = MESES.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mes < 0) return null;
  const desfase = (m[7] === "-" ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
  const ms = Date.UTC(Number(m[3]), mes, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - desfase * 60_000;
  return new Date(ms).toISOString();
}

/** Un buzón de LIST: su nombre (tal como lo usa el servidor) y sus marcas (\Noselect, \Sent, \Trash…). */
export type Buzon = { nombre: string; marcas: string[] };

/** `* LIST (\HasNoChildren \Sent) "/" "Sent Messages"` → [{ nombre: "Sent Messages", marcas: ["\\HasNoChildren", "\\Sent"] }]. */
export function buzonesDeLista(rs: Respuesta[]): Buzon[] {
  const r: Buzon[] = [];
  for (const x of rs) {
    const m = /^\* LIST \(([^)]*)\) (?:"(?:[^"\\]|\\.)*"|NIL) (.+)$/i.exec(x.texto);
    if (!m) continue;
    const marcas = m[1].trim() ? m[1].trim().split(/\s+/) : [];
    const crudo = m[2].trim();
    let nombre: string | null = null;
    if (crudo.startsWith('"') && crudo.endsWith('"')) nombre = crudo.slice(1, -1).replace(/\\(.)/g, "$1");
    else if (/^\u0000\d+\u0000$/.test(crudo)) {
      const b = x.literales[Number(crudo.slice(1, -1))];
      nombre = b ? new TextDecoder().decode(b) : null;
    } else if (!/\s/.test(crudo)) nombre = crudo;
    if (nombre) r.push({ nombre, marcas });
  }
  return r;
}
