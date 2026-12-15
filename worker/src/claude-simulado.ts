// Claude de mentira para Importantes y Reportes con explicación: solo con CLAUDE_SIMULADO = "1" (vista previa local y pruebas). Recibe la misma
// petición que mandaría el SDK a la API de Anthropic y contesta con un mensaje en el formato de la API, así se prueba
// el camino completo (SDK, salida estructurada, guardado y avisos) sin llamar a Anthropic ni gastar nada.
// Regla inventada: es importante si el correo habla de cargos, pagos, facturas, depósitos o pedidos.

const IMPORTANTE = /cargo|pago|factura|dep[oó]sito|pedido|estado de cuenta/i;

/** Lo que "pidió" el Worker: el cuerpo JSON de cada petición, para que las pruebas lo revisen. */
let PETICIONES: Record<string, unknown>[] = [];
/** Respuesta forzada para la siguiente petición (p. ej. una negativa o un error 500), y luego vuelve a lo normal. */
let FORZADA: Response | null = null;
export const peticionesClaude = () => PETICIONES;
export function forzarRespuestaClaude(r: Response): void {
  FORZADA = r;
}
export function reiniciarClaudeSimulado(): void {
  PETICIONES = [];
  FORZADA = null;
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
  const pedido = entrada instanceof Request ? entrada : new Request(entrada, init);
  if (new URL(pedido.url).pathname !== "/v1/messages") return json({ type: "error", error: { type: "not_found_error", message: "simulado" } }, 404);
  const cuerpo = (await pedido.json()) as { system?: string; messages?: { content: string | { type: string; text?: string }[] }[] };
  PETICIONES.push(cuerpo as Record<string, unknown>);
  if (FORZADA) {
    const r = FORZADA;
    FORZADA = null;
    return r;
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
  const SIN_COMPARATIVO = { pedido: false, fuente: "compras", por: "subterritorio", grupos: [], periodos: [] };
  // Pregúntale a Claude: "reporte de X" entrega el archivo cuyo nombre trae X; la agenda contesta con la de hoy; si no, el KPI del primer reporte.
  if (cuerpo.system?.startsWith("Contestas preguntas")) {
    const pregunta = /<pregunta>\n([\s\S]*?)\n<\/pregunta>/.exec(texto)?.[1] ?? "";
    // "A contra B" (subterritorios en mayúsculas en HISTÓRICO): comparativo de compras del último mes.
    const contra = /([\p{L}]+) contra ([\p{L}]+)/iu.exec(pregunta);
    if (contra && /HISTÓRICO \(/.test(texto)) {
      const comparativo = { pedido: true, fuente: "compras", por: "subterritorio", grupos: [contra[1], contra[2]], periodos: [] };
      return mensajeClaude(JSON.stringify({ respuesta: `Comparo ${contra[1]} contra ${contra[2]}.`, fuentes: [], entregas: [], comparativo, sin_datos: false }));
    }
    const pide = /reporte de ([\p{L}]+)/iu.exec(pregunta)?.[1]?.toUpperCase();
    if (pide) {
      const a = [...texto.matchAll(/^\[(A\d+)\] Archivo: (.+) \(/gm)].find((m) => m[2].toUpperCase().includes(pide));
      if (a) return mensajeClaude(JSON.stringify({ respuesta: `Te entrego ${a[2]}.`, fuentes: [], entregas: [a[1]], comparativo: SIN_COMPARATIVO, sin_datos: false }));
    }
    if (/agenda|hoy tengo|qué tengo/i.test(pregunta)) {
      const hoy = /^\[AGENDA\] Hoy \([^)]+\): (.+)$/m.exec(texto)?.[1] ?? "sin eventos.";
      return mensajeClaude(JSON.stringify({ respuesta: `Hoy tienes: ${hoy}`, fuentes: ["AGENDA"], entregas: [], comparativo: SIN_COMPARATIVO, sin_datos: false }));
    }
    const r = /^\[(R\d+)\] [^·]+· (.+) \(\d{4}-\d{2}-\d{2}\)\n(?:KPI: (.+))?/m.exec(texto);
    if (!r?.[3]) return mensajeClaude(JSON.stringify({ respuesta: "No tengo ese dato en tus reportes.", fuentes: [], entregas: [], comparativo: SIN_COMPARATIVO, sin_datos: true }));
    return mensajeClaude(JSON.stringify({ respuesta: `Según ${r[2]}: ${r[3]}.`, fuentes: [r[1]], entregas: [], comparativo: SIN_COMPARATIVO, sin_datos: false }));
  }
  const correo = /<correo>([\s\S]*)<\/correo>/.exec(texto)?.[1] ?? "";
  const importante = IMPORTANTE.test(correo);
  // Pendientes: el simulado nunca dice que un correo pide algo; las pruebas que lo necesitan fuerzan la respuesta.
  return mensajeClaude(JSON.stringify({ importante, razon: importante ? "Habla de dinero o de un pedido que te toca revisar" : "Aviso informativo", pide: false, que_pide: "" }));
}
