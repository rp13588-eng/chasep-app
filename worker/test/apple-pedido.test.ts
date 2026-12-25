import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAVE, cargar, cuandoCdmx, etapaApple, revisarPedidoApple } from "../src/apple-pedido";
import { agregarIcloudSimulado, reiniciarIcloudSimulado } from "../src/icloud";
import { contarConsultas, pedir, sesionDePrueba, suscripcionDePrueba } from "./ayudas";

const E = { ...env, ICLOUD_SIMULADO: "1" } as Cloudflare.Env;
const AHORA = Date.parse("2026-12-24T18:00:00Z");
const APPLE = "Apple <order_acknowledgment@orders.apple.com>";
const json = (h: Record<string, string>) => ({ ...h, "Content-Type": "application/json" });
let pushes: string[];
const ordenes = async () =>
  (await env.DB.prepare("SELECT uid, titulo, vence, hora, prioridad FROM recordatorios_orden ORDER BY uid").all<any>()).results;

beforeEach(async () => {
  reiniciarIcloudSimulado(AHORA);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM config WHERE clave = ?").bind(CLAVE),
    env.DB.prepare("DELETE FROM recordatorios_orden"),
    env.DB.prepare("DELETE FROM suscripciones"),
  ]);
  // Silencio todo el día: el aviso de Apple suena igual.
  await env.DB.prepare("UPDATE config SET valor = ? WHERE clave = 'silencio'").bind(JSON.stringify({ activo: true, inicio: "00:00", fin: "23:59" })).run();
  pushes = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    pushes.push(String(url));
    return new Response(null, { status: 201 });
  });
  const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  const r = await pedir("/subscribe", { method: "POST", headers: json(auth), body: JSON.stringify(await suscripcionDePrueba("https://web.push.apple.com/iphone")) });
  expect(r.status).toBe(201);
});
afterEach(() => vi.restoreAllMocks());

describe("etapaApple", () => {
  it("lee la etapa del asunto, en español y en inglés", () => {
    expect(etapaApple("Recibimos tu pedido W1234567890", "")).toBe("confirmacion");
    expect(etapaApple("Gracias por tu pedido", "Número de pedido W1234567890. Entrega estimada: 30 dic")).toBe("confirmacion");
    expect(etapaApple("Tu pedido ya fue enviado", "Pedido W1234567890")).toBe("envio");
    expect(etapaApple("Your order has shipped", "Order W1234567890")).toBe("envio");
    expect(etapaApple("Tu pedido está listo para recoger", "Pedido W1")).toBe("recoger");
    expect(etapaApple("Tu pedido fue entregado", "Pedido W1234567890")).toBe("entregado");
    expect(etapaApple("Your order has been delivered", "order")).toBe("entregado");
    expect(etapaApple("Tu pedido W1234567890 fue cancelado", "")).toBe("cancelado");
    expect(etapaApple("Actualización de tu pedido", "Nueva fecha de entrega para tu pedido W1234567890")).toBe("cambio");
  });

  it("la confirmación que habla de la entrega estimada no cuenta como entregado", () => {
    expect(etapaApple("Recibimos tu pedido", "Tu pedido será entregado entre el 29 y el 31 de diciembre.")).toBe("confirmacion");
  });

  it("lo que no es un pedido de la tienda no avisa: recibos, cuenta, códigos", () => {
    expect(etapaApple("Tu recibo de Apple", "App Store. Número de pedido: MXKT4B9")).toBeNull();
    expect(etapaApple("Tu código de verificación", "")).toBeNull();
    expect(etapaApple("Inicio de sesión en tu cuenta de Apple", "")).toBeNull();
    expect(etapaApple("Novedades de Apple TV+", "")).toBeNull();
  });
});

describe("revisarPedidoApple", () => {
  it("cada correo de Apple da un push urgente (aun en el silencio) y un recordatorio con prioridad alta, una sola vez", async () => {
    agregarIcloudSimulado("INBOX", APPLE, "Recibimos tu pedido W1234567890", "Gracias. Pedido W1234567890.", AHORA - 3_600_000);
    const avisos = await revisarPedidoApple(E, AHORA);
    expect(avisos.map((a) => a.etapa)).toEqual(["confirmacion"]);
    expect(pushes).toHaveLength(1);
    const o = await ordenes();
    expect(o).toHaveLength(1);
    expect(o[0]).toMatchObject({ prioridad: 1, ...(() => { const c = cuandoCdmx(AHORA); return { vence: c.dia, hora: c.hora }; })() });
    expect(o[0].titulo).toContain("Apple recibió tu pedido");
    // La siguiente vuelta no repite nada.
    expect(await revisarPedidoApple(E, AHORA + 600_000)).toEqual([]);
    expect(pushes).toHaveLength(1);
  });

  it("solo Apple: otros remitentes no cuentan, aunque digan 'pedido'", async () => {
    agregarIcloudSimulado("INBOX", "Tienda <pedidos@tienda.example>", "Tu pedido fue enviado", "Pedido 55", AHORA - 60_000);
    agregarIcloudSimulado("INBOX", "Phishing <apple.com@estafa.example>", "Tu pedido fue enviado", "Pedido W1234567890", AHORA - 60_000);
    expect(await revisarPedidoApple(E, AHORA)).toEqual([]);
    expect(pushes).toHaveLength(0);
  });

  it("también lee las otras carpetas y no marca leído el correo", async () => {
    agregarIcloudSimulado("Familia", APPLE, "Tu pedido ya fue enviado", "Pedido W1234567890", AHORA - 60_000);
    const [a] = await revisarPedidoApple(E, AHORA);
    expect(a.etapa).toBe("envio");
    expect(a.id.startsWith("ic-x")).toBe(true);
  });

  it("con el correo de entrega avisa y se apaga sola", async () => {
    agregarIcloudSimulado("INBOX", APPLE, "Tu pedido ya fue enviado", "Pedido W1234567890", AHORA - 7_200_000);
    agregarIcloudSimulado("INBOX", APPLE, "Tu pedido fue entregado", "Pedido W1234567890", AHORA - 60_000);
    const avisos = await revisarPedidoApple(E, AHORA);
    expect(avisos.map((a) => a.etapa)).toEqual(["envio", "entregado"]);
    expect(pushes).toHaveLength(2);
    const e = await cargar(env.DB, AHORA);
    expect(e.activo).toBe(false);
    agregarIcloudSimulado("INBOX", APPLE, "Recibimos tu pedido W9999999999", "", AHORA + 60_000);
    expect(await revisarPedidoApple(E, AHORA + 600_000)).toEqual([]);
    expect(pushes).toHaveLength(2);
  });

  it("lo de antes de 3 días no avisa la primera vez; a los 45 días se apaga", async () => {
    agregarIcloudSimulado("INBOX", APPLE, "Recibimos tu pedido", "Pedido W1234567890", AHORA - 5 * 86_400_000);
    expect(await revisarPedidoApple(E, AHORA)).toEqual([]);
    expect(await revisarPedidoApple(E, AHORA + 46 * 86_400_000)).toEqual([]);
    expect((await cargar(env.DB, AHORA)).activo).toBe(false);
  });

  it("sin iCloud no hace nada ni gasta consultas", async () => {
    const c = contarConsultas(env.DB);
    expect(await revisarPedidoApple({ ...env, DB: c.db } as Cloudflare.Env, AHORA)).toEqual([]);
    expect(c.n()).toBe(0);
  });

  it("una vuelta sin correos nuevos gasta una sola consulta", async () => {
    await revisarPedidoApple(E, AHORA);
    const c = contarConsultas(env.DB);
    await revisarPedidoApple({ ...E, DB: c.db } as Cloudflare.Env, AHORA);
    expect(c.n()).toBe(1);
  });
});
