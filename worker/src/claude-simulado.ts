// Claude de mentira para Importantes y Reportes con explicación: solo con CLAUDE_SIMULADO = "1" (vista previa local y pruebas). Recibe la misma
// petición que mandaría el SDK a la API de Anthropic y contesta con un mensaje en el formato de la API, así se prueba
// el camino completo (SDK, salida estructurada, guardado y avisos) sin llamar a Anthropic ni gastar nada.
// Regla inventada: es importante si el correo habla de cargos, pagos, facturas, depósitos o pedidos.

const IMPORTANTE = /cargo|pago|factura|dep[oó]sito|pedido|estado de cuenta/i;

/** Lo que "pidió" el Worker: el cuerpo JSON de cada petición, para que las pruebas lo revisen. */
let PETICIONES: Record<string, unknown>[] = [];
/** Las cabeceras de cada petición (p. ej. `anthropic-beta`), en el mismo orden. */
let CABECERAS: Headers[] = [];
export const cabecerasClaude = () => CABECERAS;
/** Respuesta forzada para la siguiente petición (p. ej. una negativa o un error 500), y luego vuelve a lo normal. */
let FORZADA: Response | null = null;
export const peticionesClaude = () => PETICIONES;
export function forzarRespuestaClaude(r: Response): void {
  FORZADA = r;
}
export function reiniciarClaudeSimulado(): void {
  PETICIONES = [];
  CABECERAS = [];
  FORZADA = null;
  COLA = [];
}

/** Un mensaje del asistente tal como lo daría la API: bloques `text`, `thinking` y `tool_use`. */
export type BloqueSimulado =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string; signature?: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };
export type MensajeSimulado = {
  content: BloqueSimulado[];
  stop_reason?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
};
/** Un error de la API en su lugar de la cola (p. ej. `{ error: 500 }`). */
export type ErrorSimulado = { error: number };
let COLA: (MensajeSimulado | ErrorSimulado)[] = [];
/** Los siguientes pedidos a /v1/messages contestan estos mensajes, en orden (con o sin streaming). */
export function encolarClaude(...mensajes: (MensajeSimulado | ErrorSimulado)[]): void {
  COLA.push(...mensajes);
}

function mensajeDe(m: MensajeSimulado, n: number) {
  return {
    id: `msg_simulado_${n}`,
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: m.content,
    stop_reason: m.stop_reason ?? (m.content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn"),
    stop_sequence: null,
    usage: { input_tokens: 900, output_tokens: 60, ...m.usage },
  };
}

/** El mismo mensaje como eventos SSE de la API de Messages. */
function aSse(msg: { content: any[]; usage: Record<string, number>; stop_reason: string; stop_sequence: null } & Record<string, unknown>): Response {
  const ev: string[] = [];
  const evento = (tipo: string, datos: Record<string, unknown>) => ev.push(`event: ${tipo}\ndata: ${JSON.stringify({ type: tipo, ...datos })}\n\n`);
  const { content, stop_reason, stop_sequence, usage, ...base } = msg;
  evento("message_start", { message: { ...base, content: [], stop_reason: null, stop_sequence: null, usage: { ...usage, output_tokens: 0 } } });
  content.forEach((b, index) => {
    if (b.type === "text") {
      evento("content_block_start", { index, content_block: { type: "text", text: "" } });
      evento("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
    } else if (b.type === "thinking") {
      evento("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      evento("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } });
      evento("content_block_delta", { index, delta: { type: "signature_delta", signature: b.signature ?? "firma-simulada" } });
    } else if (b.type === "tool_use") {
      evento("content_block_start", { index, content_block: { type: "tool_use", id: b.id, name: b.name, input: {} } });
      evento("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.input ?? {}) } });
    }
    evento("content_block_stop", { index });
  });
  evento("message_delta", { delta: { stop_reason, stop_sequence }, usage: { output_tokens: usage.output_tokens } });
  evento("message_stop", {});
  return new Response(ev.join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

const json = (datos: unknown, status = 200) => new Response(JSON.stringify(datos), { status, headers: { "Content-Type": "application/json" } });

/** Un mensaje de la API con el texto dado. */
export function mensajeClaude(texto: string, stop_reason = "end_turn") {
  return json({
    id: `msg_simulado_${PETICIONES.length}`,
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content: texto ? [{ type: "text", text: texto }] : [],
    stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 900, output_tokens: 60 },
  });
}

export async function fetchClaudeSimulado(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const r = await contestarSimulado(entrada, init);
  if (!r.ok || !PIDIO_STREAM) return r;
  return aSse(await r.json());
}

let PIDIO_STREAM = false;
async function contestarSimulado(entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const pedido = entrada instanceof Request ? entrada : new Request(entrada, init);
  if (new URL(pedido.url).pathname !== "/v1/messages") return json({ type: "error", error: { type: "not_found_error", message: "simulado" } }, 404);
  const crudo = (await pedido.json()) as { system?: string | { type: string; text?: string }[]; messages?: { content: string | { type: string; text?: string }[] }[] };
  PETICIONES.push(crudo as Record<string, unknown>);
  CABECERAS.push(new Headers(pedido.headers));
  // El system puede venir en bloques (Pregúntale lo manda así, con caché): para reconocerlo basta su texto.
  const cuerpo = { ...crudo, system: typeof crudo.system === "string" ? crudo.system : crudo.system?.map((b) => b.text ?? "").join("\n") };
  PIDIO_STREAM = (cuerpo as { stream?: unknown }).stream === true;
  if (FORZADA) {
    const r = FORZADA;
    FORZADA = null;
    return r;
  }
  if (COLA.length) {
    const m = COLA.shift()!;
    if ("error" in m) return json({ type: "error", error: { type: "api_error", message: "simulado" } }, m.error);
    return json(mensajeDe(m, PETICIONES.length));
  }
  const ultimo = cuerpo.messages?.at(-1)?.content ?? "";
  const texto = typeof ultimo === "string" ? ultimo : ultimo.map((b) => b.text ?? "").join("\n");
  // Reportes con explicación: repite el KPI del reporte actual (y el del anterior, si viene).
  if (cuerpo.system?.startsWith("Explicas reportes")) {
    const kpis = [...texto.matchAll(/^KPI: (.+)$/gm)].map((m) => m[1]);
    if (!kpis.length) return mensajeClaude(JSON.stringify({ explicable: false, lineas: [], cifras: [] }));
    const lineas = [`El reporte dice: ${kpis[0]}.`, ...(kpis[1] ? [`En el corte anterior: ${kpis[1]}.`] : [])];
    return mensajeClaude(JSON.stringify({ explicable: true, lineas, cifras: kpis }));
  }
  // Entender el aviso: regla de budget si dice "si <EQUIPO> … abajo de N % del budget"; "clima" no se puede; lo demás es libre.
  if (cuerpo.system?.startsWith("Entiendes avisos")) {
    const pedido = /<aviso>\n([\s\S]*?)\n<\/aviso>/.exec(texto)?.[1] ?? "";
    const base = { concepto: "budget", por: "subterritorio", equipo: "", condicion: "abajo", cifra: 0, texto: "", entendido: "", razon: "" };
    const regla = /\bsi ([\p{L}\d]+) .*abajo de (\d+) ?% del budget/iu.exec(pedido);
    if (regla) return mensajeClaude(JSON.stringify({ ...base, clase: "regla", equipo: regla[1].toUpperCase(), cifra: Number(regla[2]) }));
    if (/clima/i.test(pedido)) return mensajeClaude(JSON.stringify({ ...base, clase: "no", razon: "Eso no está en tus reportes." }));
    return mensajeClaude(JSON.stringify({ ...base, clase: "libre", texto: pedido, entendido: `Te aviso: ${pedido}` }));
  }
  // Avisos libres: ningún veredicto; las pruebas que necesitan uno fuerzan la respuesta.
  if (cuerpo.system?.startsWith("Vigilas avisos")) return mensajeClaude(JSON.stringify({ avisos: [] }));
  if (cuerpo.system?.startsWith("Sigues correos")) return mensajeClaude(JSON.stringify({ seguimiento: null, titulo: "", que_paso: "", final: false }));
  // Resumen de las 6:00: una línea por reporte con su KPI (budget → budget, CHASEP interno → mes, HyCite → hycite).
  if (cuerpo.system?.startsWith("Escribes la sección de Ventas")) {
    const temas: Record<string, string> = { "Reporte de budget": "budget", "Reporte CHASEP interno": "mes", "Reporte HyCite": "hycite" };
    const lineas: { tema: string; texto: string }[] = [];
    const cifras: string[] = [];
    let tema = "";
    for (const renglon of texto.split("\n")) {
      const rotulo = /^(Reporte [^:]+):/.exec(renglon)?.[1];
      if (rotulo) tema = temas[rotulo] ?? "";
      const kpi = /^KPI: (.+)$/.exec(renglon)?.[1];
      if (kpi && tema) {
        lineas.push({ tema, texto: `${kpi}.` });
        cifras.push(kpi);
      }
    }
    return mensajeClaude(JSON.stringify({ lineas, cifras }));
  }
  // Pregúntale a Claude (sin cola): "reporte de X" entrega el archivo cuyo nombre trae X; la agenda contesta con la de hoy; si no, el KPI del primer reporte.
  if (cuerpo.system?.startsWith("Contestas preguntas")) {
    const pregunta = /<pregunta>\n([\s\S]*?)\n<\/pregunta>/.exec(texto)?.[1] ?? "";
    const base = { tablas: [], fuentes: [], entregas: [], sin_datos: false };
    const pide = /reporte de ([\p{L}]+)/iu.exec(pregunta)?.[1]?.toUpperCase();
    if (pide) {
      const a = [...texto.matchAll(/^\[(A\d+)\] Archivo: (.+) \(/gm)].find((m) => m[2].toUpperCase().includes(pide));
      if (a) return mensajeClaude(JSON.stringify({ ...base, respuesta: `Te entrego ${a[2]}.`, entregas: [a[1]] }));
    }
    if (/agenda|hoy tengo|qué tengo/i.test(pregunta)) {
      const hoy = /^\[AGENDA\] Hoy \([^)]+\): (.+)$/m.exec(texto)?.[1] ?? "sin eventos.";
      return mensajeClaude(JSON.stringify({ ...base, respuesta: `Hoy tienes: ${hoy}`, fuentes: ["AGENDA"] }));
    }
    const r = /^\[(R\d+)\] [^·]+· (.+) \(\d{4}-\d{2}-\d{2}\)\n(?:KPI: (.+))?/m.exec(texto);
    if (!r?.[3]) return mensajeClaude(JSON.stringify({ ...base, respuesta: "No tengo ese dato en tus reportes.", sin_datos: true }));
    return mensajeClaude(JSON.stringify({ ...base, respuesta: `Según ${r[2]}: ${r[3]}.`, fuentes: [r[1]] }));
  }
  // Repaso de pendientes: todo sigue siendo pendiente, sin fecha.
  const repaso = /<correos>([\s\S]*)<\/correos>/.exec(texto)?.[1];
  if (repaso !== undefined) {
    const n = (repaso.match(/^\[\d+\]/gm) ?? []).length;
    return mensajeClaude(JSON.stringify({ lista: Array.from({ length: n }, (_, i) => ({ n: i + 1, pide: true, que_pide: "", pago: false, vence: "", recordatorio: "" })) }));
  }
  const correo = /<correo>([\s\S]*)<\/correo>/.exec(texto)?.[1] ?? "";
  const importante = IMPORTANTE.test(correo);
  // Pendientes: el simulado nunca dice que un correo pide algo; las pruebas que lo necesitan fuerzan la respuesta.
  return mensajeClaude(JSON.stringify({ importante, razon: importante ? "Habla de dinero o de un pedido que te toca revisar" : "Aviso informativo", pide: false, que_pide: "", pago: false, vence: "", recordatorio: "" }));
}
