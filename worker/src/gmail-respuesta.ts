// Correo parte 4: armar una respuesta. A quién va (Responder / Responder a todos), el asunto "Re: …" y el mensaje MIME
// que se manda a Gmail (`messages/send`, en la misma conversación). Solo texto, sin adjuntos ni el correo citado.
// La app muestra estos mismos destinatarios y el texto completo, y se envía solo cuando Alejandro confirma.

const CORREO = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;

/** Las direcciones de un encabezado ("Ana <ana@x.com>, b@y.com"), en minúsculas y sin repetir. */
export function direcciones(valor: string): string[] {
  return [...new Set((valor.match(CORREO) ?? []).map((d) => d.toLowerCase()))];
}

export type Destinatarios = { para: string[]; cc: string[] };

/**
 * Responder: a Reply-To si viene, si no al remitente. Responder a todos agrega en Cc a los demás de Para y Cc del
 * original (y al remitente si no hay Reply-To). Nunca a la propia cuenta: si el original lo mandó Alejandro, la
 * respuesta va a los de Para.
 */
export function destinatarios(cab: (n: string) => string, propio: string, todos: boolean): Destinatarios {
  const yo = propio.toLowerCase();
  const fuera = (lista: string[], tambien: string[] = []) => lista.filter((d) => d !== yo && !tambien.includes(d));
  const remitente = direcciones(cab("from"));
  const responderA = direcciones(cab("reply-to"));
  const delOriginal = [...direcciones(cab("to")), ...direcciones(cab("cc"))];
  let para = fuera(responderA.length ? responderA : remitente);
  if (!para.length) para = fuera(direcciones(cab("to")));
  // Como Gmail: con Reply-To, "a todos" no agrega al remitente (el boletín que pide respuesta en otra dirección).
  const cc = todos ? [...new Set(fuera([...(responderA.length ? [] : remitente), ...delOriginal], para))] : [];
  return { para, cc };
}

/** "Re: Asunto" sin repetir el "Re:"; sin saltos de línea (un salto en un encabezado abriría otro). */
export function asuntoRespuesta(asunto: string): string {
  const limpio = asunto.replace(/[\r\n]+/g, " ").trim() || "(sin asunto)";
  return /^re:/i.test(limpio) ? limpio : `Re: ${limpio}`;
}

const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const utf8 = (t: string) => new TextEncoder().encode(t);
/** Encabezado con acentos en RFC 2047 (=?UTF-8?B?…?=); en ASCII va tal cual. */
const encabezado = (t: string) => (/^[\x20-\x7e]*$/.test(t) ? t : `=?UTF-8?B?${b64(utf8(t))}?=`);
const idMensaje = (v: string) => (/^<[^<>\s]+>$/.test(v.trim()) ? v.trim() : "");

/** El mensaje completo (RFC 5322) en base64url, listo para `{ raw }` de Gmail. */
export function mimeRespuesta(r: {
  de: string;
  para: string[];
  cc: string[];
  asunto: string;
  enRespuestaA: string;
  referencias: string;
  texto: string;
}): string {
  const original = idMensaje(r.enRespuestaA);
  const refs = [...r.referencias.split(/\s+/).map(idMensaje).filter(Boolean), ...(original ? [original] : [])];
  const cuerpo = b64(utf8(r.texto.replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n"))).replace(/.{76}/g, "$&\r\n");
  const lineas = [
    `From: ${r.de}`,
    `To: ${r.para.join(", ")}`,
    ...(r.cc.length ? [`Cc: ${r.cc.join(", ")}`] : []),
    `Subject: ${encabezado(r.asunto)}`,
    ...(original ? [`In-Reply-To: ${original}`] : []),
    ...(refs.length ? [`References: ${[...new Set(refs)].join(" ")}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    cuerpo,
  ];
  return b64(utf8(lineas.join("\r\n"))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
