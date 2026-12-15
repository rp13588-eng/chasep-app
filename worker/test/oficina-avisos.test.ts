import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/index";
import { enviadosSimulados, reiniciarSimulado } from "../src/gmail-simulado";
import { fechasDeId } from "../src/oficina/calculo";
import { revisarOficina } from "../src/oficina/avisos";
import { sesionDePrueba } from "./ayudas";
import { espiarPush, limpiarOficina, silencioAlex } from "./oficina-ayudas";

const SIM = { ...env, CORREO_SIMULADO: "1" } as Cloudflare.Env;
const Q = "2026-12-2";
const F = fechasDeId(Q, 3, 5); // pago jueves 31, límite lunes 28
const cdmx = (dia: string, hora: number, min = 0) => Date.parse(`${dia}T00:00:00Z`) + (hora + 6) * 3_600_000 + min * 60_000;
const masDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ajustar = (sql: string) => env.DB.prepare(`UPDATE oficina_ajustes SET ${sql} WHERE id = 1`).run();
const cuantos = async (tabla: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).first<{ n: number }>())!.n;

async function conectarGmail() {
  const auth = { Authorization: `Bearer ${await sesionDePrueba()}` };
  const r = await app.request("https://worker.prueba/correo/conectar", { method: "POST", headers: auth }, SIM);
  const state = new URL(((await r.json()) as { url: string }).url).searchParams.get("state") as string;
  await app.request(`https://worker.prueba/correo/oauth/callback?state=${encodeURIComponent(state)}&code=simulado`, {}, SIM);
}

let push: Awaited<ReturnType<typeof espiarPush>>;
beforeEach(async () => {
  await limpiarOficina();
  await env.DB.batch([env.DB.prepare("DELETE FROM correo_cuenta"), env.DB.prepare("DELETE FROM correo_oauth")]);
  reiniciarSimulado();
  await silencioAlex(false);
  await conectarGmail();
  push = await espiarPush();
});
afterEach(() => vi.restoreAllMocks());

const a = (quien: "alex" | "ella") => push.llamadas.filter((l) => l.a === quien).length;

describe("aviso de 5 días", () => {
  it("de 9:00 en adelante: push a ella y un correo, una sola vez", async () => {
    expect(F.aviso).toBe(masDias(F.pago, -5));
    await revisarOficina(SIM, cdmx(F.aviso, 8, 50));
    expect(a("ella")).toBe(0);
    expect(enviadosSimulados()).toHaveLength(0);
    await revisarOficina(SIM, cdmx(F.aviso, 9));
    await revisarOficina(SIM, cdmx(F.aviso, 9, 10));
    expect(a("ella")).toBe(1);
    expect(enviadosSimulados()).toHaveLength(1);
    const raw = enviadosSimulados()[0].raw;
    expect(new TextDecoder().decode(Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))).toMatch(/To: admin@ejemplo\.test/);
  });
  it("con el correo apagado solo sale el push", async () => {
    await ajustar("correo_activo = 0");
    await revisarOficina(SIM, cdmx(F.aviso, 10));
    expect(a("ella")).toBe(1);
    expect(enviadosSimulados()).toHaveLength(0);
  });
  it("si Gmail falla, el push sale igual y el correo se reintenta sin repetir el push", async () => {
    await env.DB.prepare("DELETE FROM correo_cuenta").run();
    await revisarOficina(SIM, cdmx(F.aviso, 9));
    expect(a("ella")).toBe(1);
    expect(enviadosSimulados()).toHaveLength(0);
    await conectarGmail();
    await revisarOficina(SIM, cdmx(F.aviso, 9, 10));
    expect(a("ella")).toBe(1);
    expect(enviadosSimulados()).toHaveLength(1);
  });
  it("si ya la mandó, no hay aviso", async () => {
    await env.DB.prepare("INSERT INTO oficina_quincenas (id, inicio, fin, pago, limite, aviso, estado) VALUES (?, ?, ?, ?, ?, ?, 'enviada')").bind(Q, F.inicio, F.fin, F.pago, F.limite, F.aviso).run();
    await revisarOficina(SIM, cdmx(F.aviso, 9));
    expect(a("ella") + enviadosSimulados().length).toBe(0);
  });
});

describe("día límite y día siguiente", () => {
  it("recordatorio a ella a las 9:00 y a las 15:00", async () => {
    await revisarOficina(SIM, cdmx(F.limite, 9));
    await revisarOficina(SIM, cdmx(F.limite, 12));
    expect(a("ella")).toBe(1);
    await revisarOficina(SIM, cdmx(F.limite, 15));
    await revisarOficina(SIM, cdmx(F.limite, 15, 10));
    expect(a("ella")).toBe(2);
  });
  it("al día siguiente sin enviar: push a Alejandro y recordatorio en iCloud, una vez", async () => {
    const dia = masDias(F.limite, 1);
    await revisarOficina(SIM, cdmx(dia, 9));
    await revisarOficina(SIM, cdmx(dia, 9, 10));
    expect(a("alex")).toBe(1);
    expect(await cuantos("recordatorios_orden")).toBe(1);
  });
  it("con iCloud apagado, solo el push", async () => {
    await ajustar("icloud_activo = 0");
    await revisarOficina(SIM, cdmx(masDias(F.limite, 1), 9));
    expect(a("alex")).toBe(1);
    expect(await cuantos("recordatorios_orden")).toBe(0);
  });
  it("en el silencio de Alejandro el aviso espera y sale después de las 6:00", async () => {
    await silencioAlex(true);
    const dia = masDias(F.limite, 1);
    await revisarOficina(SIM, cdmx(dia, 23));
    expect(a("alex")).toBe(0);
    expect(await cuantos("oficina_avisos_cola")).toBe(1);
    await revisarOficina(SIM, cdmx(masDias(dia, 1), 6, 10));
    expect(a("alex")).toBe(1);
    expect(await cuantos("oficina_avisos_cola")).toBe(0);
  });
});

describe("recargos del día 1", () => {
  it("se ponen y se avisa a Alejandro una vez", async () => {
    const d = await env.DB.prepare("INSERT INTO oficina_distribuidores (numero, nombre, renta, alta) VALUES ('40218', 'Dist', 700000, '2026-01-01') RETURNING id").first<{ id: number }>();
    await env.DB.prepare("INSERT INTO oficina_cargos (distribuidor_id, mes, tipo, monto, mes_origen, creado) VALUES (?, '2026-12', 'renta', 700000, '', '')").bind(d!.id).run();
    await revisarOficina(SIM, cdmx("2027-01-01", 8));
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'recargo'").first("n")).toBe(0);
    await revisarOficina(SIM, cdmx("2027-01-01", 9));
    await revisarOficina(SIM, cdmx("2027-01-01", 9, 10));
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oficina_cargos WHERE tipo = 'recargo'").first("n")).toBe(1);
    expect(a("alex")).toBe(1);
  });
});

describe("modo ensayo", () => {
  it("no sale nada; los recargos sí se calculan, marcados como ensayo", async () => {
    await ajustar("ensayo = 1");
    await revisarOficina(SIM, cdmx(F.aviso, 9));
    await revisarOficina(SIM, cdmx(F.limite, 15));
    await revisarOficina(SIM, cdmx(masDias(F.limite, 1), 9));
    const d = await env.DB.prepare("INSERT INTO oficina_distribuidores (numero, nombre, renta, alta) VALUES ('40218', 'Dist', 700000, '2026-01-01') RETURNING id").first<{ id: number }>();
    await env.DB.prepare("INSERT INTO oficina_cargos (distribuidor_id, mes, tipo, monto, mes_origen, creado) VALUES (?, '2026-12', 'renta', 700000, '', '')").bind(d!.id).run();
    await revisarOficina(SIM, cdmx("2027-01-01", 9));
    expect(push.llamadas).toHaveLength(0);
    expect(enviadosSimulados()).toHaveLength(0);
    expect(await cuantos("recordatorios_orden")).toBe(0);
    expect(await env.DB.prepare("SELECT ensayo FROM oficina_cargos WHERE tipo = 'recargo'").first("ensayo")).toBe(1);
  });
});
