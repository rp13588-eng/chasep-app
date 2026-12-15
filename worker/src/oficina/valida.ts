/** Validaciones comunes de CHASEP Oficina. */
import { fechaValida } from "../pendientes-datos";

export { fechaValida };

export const texto = (v: unknown, max = 80): string | null => (typeof v === "string" && v.trim() && v.trim().length <= max ? v.trim() : null);
export const textoOpcional = (v: unknown, max = 200): string | null | undefined =>
  v === undefined || v === null || v === "" ? null : typeof v === "string" && v.trim().length <= max ? v.trim() : undefined;
/** Centavos enteros, de 0 a mil millones de pesos. */
export const monto = (v: unknown): number | null => (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 100_000_000_000 ? (v as number) : null);
/** Centavos enteros con signo (ajustes de nómina). */
export const montoConSigno = (v: unknown): number | null => (Number.isSafeInteger(v) && Math.abs(v as number) <= 100_000_000_000 ? (v as number) : null);
export const idNum = (v: string): number | null => (/^\d{1,12}$/.test(v) ? Number(v) : null);

export async function cuerpo(req: Request): Promise<Record<string, unknown>> {
  try {
    const v = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
