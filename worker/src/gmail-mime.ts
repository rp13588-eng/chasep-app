// Leer un correo (Correo, parte 2): sacar el cuerpo del árbol MIME de Gmail y armar la página que lo muestra aislado.
// La página la sirve el Worker en un iframe con su propia CSP: sin scripts, sin formularios, estilos en línea sí, e
// imágenes de internet solo si Alejandro toca "Mostrar imágenes" (así el remitente no sabe que lo abrió).
import { deBase64Url } from "./util";

export type ParteGmail = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: ParteGmail[];
};

export type Cuerpo = { tipo: "html" | "texto"; parte: ParteGmail; charset: string } | null;

const cabecera = (p: ParteGmail, n: string) => p.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? "";
const esAdjunto = (p: ParteGmail) => Boolean(p.filename) || /^\s*attachment/i.test(cabecera(p, "content-disposition"));

function charsetDe(p: ParteGmail): string {
  return (/charset="?([^";\s]+)"?/i.exec(cabecera(p, "content-type"))?.[1] ?? "utf-8").toLowerCase();
}

function recorrer(p: ParteGmail, f: (x: ParteGmail) => void) {
  f(p);
  for (const h of p.parts ?? []) recorrer(h, f);
}

/** El cuerpo que se muestra: el primer text/html que no sea adjunto; si no hay, el primer text/plain. */
export function cuerpoDe(payload: ParteGmail): Cuerpo {
  let html: ParteGmail | null = null;
  let texto: ParteGmail | null = null;
  recorrer(payload, (p) => {
    if (esAdjunto(p)) return;
    if (!html && p.mimeType === "text/html") html = p;
    if (!texto && p.mimeType === "text/plain") texto = p;
  });
  const elegido = html ?? texto;
  if (!elegido) return null;
  return { tipo: html ? "html" : "texto", parte: elegido, charset: charsetDe(elegido) };
}

/** Los adjuntos (nombre y tamaño), en orden. */
export function adjuntosDe(payload: ParteGmail): { nombre: string; tamano: number }[] {
  const lista: { nombre: string; tamano: number }[] = [];
  recorrer(payload, (p) => {
    if (p.filename) lista.push({ nombre: p.filename, tamano: p.body?.size ?? 0 });
  });
  return lista;
}

/** Los bytes de una parte (base64url de Gmail) como texto, en su charset. Lo que no se conoce se lee como latin-1. */
export function decodificar(datos: string, charset: string): string {
  const bytes = deBase64Url(datos);
  try {
    return new TextDecoder(charset === "us-ascii" ? "utf-8" : charset).decode(bytes);
  } catch {
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return s;
  }
}

/** Fuera lo que no debe correr ni mover la página: scripts, meta refresh, base y marcos. La CSP lo bloquea de todos modos. */
export function limpiarHtml(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<(script|iframe|frame|frameset|object|embed)\b[^>]*>/gi, "")
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi, "")
    .replace(/<base\b[^>]*>/gi, "");
}

/** ¿Trae imágenes o fondos de internet? (para ofrecer "Mostrar imágenes"). */
export function tieneImagenesRemotas(html: string): boolean {
  return /<img\b[^>]*\ssrc\s*=\s*["']?\s*(https?:)?\/\//i.test(html) || /url\(\s*["']?\s*(https?:)?\/\//i.test(html) || /\sbackground\s*=\s*["']?https?:/i.test(html);
}

const escapar = (s: string) => s.replace(/[&<>"]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[x] as string);

/** La página del iframe. Los links abren aparte (base target). El texto plano va tal cual, con sus saltos de línea. */
export function paginaCorreo(cuerpo: { tipo: "html" | "texto"; contenido: string } | null): string {
  const estilo = `<style>
html{background:#fff}body{margin:0;padding:14px 16px;font:15px/1.5 -apple-system,system-ui,sans-serif;color:#0F1B33;overflow-wrap:anywhere}
img{max-width:100%;height:auto}table{max-width:100%}pre.texto{margin:0;white-space:pre-wrap;font:inherit}
.vacio{color:#5B6880}</style>`;
  const contenido = !cuerpo
    ? `<p class="vacio">Este correo no trae texto.</p>`
    : cuerpo.tipo === "html"
      ? limpiarHtml(cuerpo.contenido)
      : `<pre class="texto">${escapar(cuerpo.contenido)}</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base target="_blank">${estilo}</head><body>${contenido}</body></html>`;
}

/** La CSP de la página: sin scripts ni formularios; imágenes de internet solo con `imagenes`. Solo la app la puede enmarcar. */
export function cspCorreo(appOrigin: string, imagenes: boolean): string {
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src data: cid:${imagenes ? " https: http:" : ""}`,
    "font-src data:",
    "form-action 'none'",
    `frame-ancestors ${appOrigin}`,
    "sandbox allow-popups allow-popups-to-escape-sandbox",
  ].join("; ");
}
