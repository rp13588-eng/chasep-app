/**
 * Organigrama desde el Drive (20-dic-2026; OK de Alejandro: "constrúyelo así en el Worker, cada lunes"). Sale del mismo
 * archivo de distribuidores que lee el padrón de Oficina (pestañas CHASEP y MEJAB; `leerHojas` en oficina/padron.ts), con
 * las columnas ID_Distribuidor, Nombre, Subterritorio y SPONSOR:
 * - el líder de un subterritorio es el miembro cuyo patrocinador está en otro subterritorio (o no tiene patrocinador);
 *   un patrocinador que no está en el archivo no cuenta (no se sabe de qué subterritorio es). Con varios, el de nivel más alto;
 * - el subterritorio "padre" es el del patrocinador de su líder; la línea de un líder es su subterritorio y todos los que
 *   cuelgan de él, a cualquier profundidad (por ejemplo SALUD → ALFA → BETA);
 * - la red de cada subterritorio es la pestaña donde están sus miembros.
 * Se guarda como texto para Claude en `config.organigrama_drive`, aparte de las notas de Alejandro (`config.organigrama`),
 * que nunca se pisan. Cada lunes desde las 7:00 de la CDMX (hasta 3 intentos si falla, uno por hora) y con "Actualizar
 * ahora" en Ajustes. Si la lectura falla, se queda el último bueno y el error se muestra en Ajustes.
 * Los nombres reales solo viven en D1: nada de esto va al repo.
 */
import { leerHojas, normal, PESTANAS } from "./oficina/padron";

export const CLAVE_ORGANIGRAMA_DRIVE = "organigrama_drive";
const DESFASE_CDMX_MS = 6 * 3_600_000;
const MAX_INTENTOS = 3;

export type MiembroArbol = { numero: string; nombre: string; sub: string; sponsor: string; nivel: string; red: string };
export type Subterritorio = { sub: string; red: string; lider: string | null; padre: string | null; linea: string[] };
/** Lo guardado: `texto` y `fecha` son del último bueno; `revisado`, `dia` e `intentos`, del último intento. */
export type OrganigramaDrive = { texto: string; fecha: string | null; subs: number; revisado: string; dia: string; intentos: number; error: string | null };

const RANGO_NIVEL: Record<string, number> = { PNL: 9, ROYAL: 8, BLUE: 7, N4: 4, N3: 3, N2: 2, N1: 1 };
const rango = (nivel: string) => RANGO_NIVEL[nivel] ?? 0;

/** Los miembros de una pestaña, por encabezado. Sin ID o sin subterritorio, la fila no cuenta. */
export function miembrosDeHoja(valores: string[][], red: string): MiembroArbol[] {
  const cab = (valores[0] ?? []).map((c) => normal(String(c ?? "")));
  const col = (n: string) => cab.indexOf(n);
  const [iId, iNombre, iSub, iSponsor, iNivel] = [col("ID_DISTRIBUIDOR"), col("NOMBRE"), col("SUBTERRITORIO"), col("SPONSOR"), col("NIVEL")];
  if (iId < 0 || iSub < 0 || iSponsor < 0) return [];
  const lista: MiembroArbol[] = [];
  for (const f of valores.slice(1)) {
    const numero = String(f[iId] ?? "").trim();
    const sub = normal(String(f[iSub] ?? "")).slice(0, 40);
    if (!/^\d{1,10}$/.test(numero) || !sub) continue;
    lista.push({
      numero,
      nombre: String(iNombre >= 0 ? f[iNombre] ?? "" : "").replace(/\s+/g, " ").trim().slice(0, 80),
      sub,
      sponsor: String(f[iSponsor] ?? "").trim(),
      nivel: normal(String(iNivel >= 0 ? f[iNivel] ?? "" : "")),
      red,
    });
  }
  return lista;
}

/** "ANA MARIA PEREZ & LUIS DE LA ROSA" → "Ana Maria Perez & Luis de la Rosa". */
export function nombrePropio(n: string): string {
  const menores = new Set(["de", "del", "la", "las", "los", "y"]);
  return n
    .toLowerCase()
    .split(" ")
    .map((p, i) => (i > 0 && menores.has(p) ? p : p.replace(/^(\p{L})/u, (l) => l.toUpperCase())))
    .join(" ");
}

/** El árbol de subterritorios. Los de arriba (sin padre) primero; los hijos, por nombre. */
export function armarArbol(miembros: MiembroArbol[]): Subterritorio[] {
  const porNumero = new Map<string, MiembroArbol>();
  for (const m of miembros) if (!porNumero.has(m.numero)) porNumero.set(m.numero, m);
  const porSub = new Map<string, MiembroArbol[]>();
  for (const m of porNumero.values()) porSub.set(m.sub, [...(porSub.get(m.sub) ?? []), m]);

  const datos = new Map<string, { red: string; lider: MiembroArbol | null; padre: string | null }>();
  for (const [sub, lista] of porSub) {
    const cabezas = lista.filter((m) => {
      if (!m.sponsor) return true;
      const s = porNumero.get(m.sponsor);
      return s !== undefined && s.sub !== sub;
    });
    // Con varios, el de nivel más alto (el primero del archivo si empatan); sin ninguno, el de nivel más alto del subterritorio.
    const elegir = (xs: MiembroArbol[]) => xs.reduce<MiembroArbol | null>((a, b) => (a === null || rango(b.nivel) > rango(a.nivel) ? b : a), null);
    const lider = elegir(cabezas) ?? elegir(lista);
    const patrocinador = lider?.sponsor ? porNumero.get(lider.sponsor) : undefined;
    const padre = cabezas.length && patrocinador && patrocinador.sub !== sub ? patrocinador.sub : null;
    const redes = new Map<string, number>();
    for (const m of lista) redes.set(m.red, (redes.get(m.red) ?? 0) + 1);
    const red = [...redes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
    datos.set(sub, { red, lider, padre });
  }

  // Un ciclo (A cuelga de B y B de A) no debe colgar el árbol: el que cierra el ciclo queda arriba.
  for (const sub of datos.keys()) {
    const vistos = new Set([sub]);
    let p = datos.get(sub)?.padre ?? null;
    while (p) {
      if (vistos.has(p)) {
        datos.get(sub)!.padre = null;
        break;
      }
      vistos.add(p);
      p = datos.get(p)?.padre ?? null;
    }
  }

  const hijos = new Map<string, string[]>();
  for (const [sub, d] of datos) if (d.padre) hijos.set(d.padre, [...(hijos.get(d.padre) ?? []), sub]);
  for (const l of hijos.values()) l.sort((a, b) => a.localeCompare(b, "es"));
  const linea = (sub: string): string[] => [sub, ...(hijos.get(sub) ?? []).flatMap(linea)];

  const raices = [...datos.keys()].filter((s) => !datos.get(s)!.padre).sort((a, b) => linea(b).length - linea(a).length || a.localeCompare(b, "es"));
  return raices.flatMap(linea).map((sub) => {
    const d = datos.get(sub)!;
    return { sub, red: d.red, lider: d.lider ? nombrePropio(d.lider.nombre) || null : null, padre: d.padre, linea: linea(sub) };
  });
}

/** El texto que lee Claude: un renglón por subterritorio, las redes y cómo usarlo. */
export function textoOrganigrama(arbol: Subterritorio[]): string {
  const renglones = arbol.map((s) => {
    const quien = s.lider ? `${s.sub}: líder ${s.lider}` : s.sub;
    const de = s.padre ? ` Depende de ${s.padre}.` : "";
    const abajo = s.linea.length > 1 ? ` Su línea (este subterritorio y los que cuelgan de él): ${s.linea.join(", ")}.` : " Sin subterritorios debajo.";
    return `- ${quien}.${de}${abajo}`;
  });
  const redes = [...new Set(arbol.map((s) => s.red).filter(Boolean))].map((r) => `${r} = ${arbol.filter((s) => s.red === r).map((s) => s.sub).join(", ")}`);
  return [
    "Por quién patrocinó a quién, de las pestañas del archivo. Cada renglón: subterritorio, su líder y su línea.",
    ...renglones,
    redes.length ? `Redes (por pestaña del archivo): ${redes.join("; ")}. CHASEP Global = todas juntas.` : "",
    'Si pregunta por un líder "con sus subterritorios", "con su línea" o "con su equipo", son los de su línea: pide todos en una consulta y da el total. Si solo dice el nombre del líder, es su subterritorio directo.',
  ]
    .filter(Boolean)
    .join("\n");
}

export async function leerOrganigramaDrive(db: D1Database): Promise<OrganigramaDrive | null> {
  const f = await db.prepare("SELECT valor FROM config WHERE clave = ?").bind(CLAVE_ORGANIGRAMA_DRIVE).first<{ valor: string }>();
  return interpretar(f?.valor ?? null);
}

export function interpretar(valor: string | null): OrganigramaDrive | null {
  if (!valor) return null;
  try {
    const v = JSON.parse(valor) as OrganigramaDrive;
    return typeof v?.texto === "string" ? v : null;
  } catch {
    return null;
  }
}

const diaCdmx = (ms: number) => new Date(ms - DESFASE_CDMX_MS).toISOString().slice(0, 10);

/** Lee el archivo y guarda el organigrama. Nunca lanza: si falla, se queda el texto anterior con el error. */
export async function actualizarOrganigrama(env: Cloudflare.Env, ahoraMs = Date.now(), pedir?: Parameters<typeof leerHojas>[1]): Promise<OrganigramaDrive> {
  const db = env.DB;
  const anterior = await leerOrganigramaDrive(db);
  const dia = diaCdmx(ahoraMs);
  const base = { revisado: new Date(ahoraMs).toISOString(), dia, intentos: anterior?.dia === dia ? anterior.intentos + 1 : 1 };
  let nuevo: OrganigramaDrive;
  const hojas = await leerHojas(env, pedir);
  if (!hojas.ok) nuevo = { texto: anterior?.texto ?? "", fecha: anterior?.fecha ?? null, subs: anterior?.subs ?? 0, ...base, error: hojas.error };
  else {
    const arbol = armarArbol(hojas.rangos.flatMap((v, i) => miembrosDeHoja(v, PESTANAS[i] ?? "")));
    nuevo = arbol.length
      ? { texto: textoOrganigrama(arbol), fecha: base.revisado, subs: arbol.length, ...base, error: null }
      : { texto: anterior?.texto ?? "", fecha: anterior?.fecha ?? null, subs: anterior?.subs ?? 0, ...base, error: "sin_filas" };
  }
  await db
    .prepare("INSERT INTO config (clave, valor, actualizado) VALUES (?1, ?2, ?3) ON CONFLICT (clave) DO UPDATE SET valor = ?2, actualizado = ?3")
    .bind(CLAVE_ORGANIGRAMA_DRIVE, JSON.stringify(nuevo), base.revisado)
    .run();
  if (nuevo.error) console.error("organigrama drive", nuevo.error);
  return nuevo;
}

/**
 * Los lunes, en el disparo del minuto 5 de las 7, 8 y 9 de la CDMX (segundo cron): lee el archivo si hoy no se ha leído
 * bien y van menos de 3 intentos. Devuelve si lo intentó (ese disparo ya no corre los avisos libres, por el tope de D1).
 */
export async function revisarOrganigramaLunes(env: Cloudflare.Env, programadoMs: number): Promise<boolean> {
  const local = new Date(programadoMs - DESFASE_CDMX_MS);
  const hora = local.getUTCHours();
  if (local.getUTCDay() !== 1 || hora < 7 || hora > 9 || local.getUTCMinutes() >= 10) return false;
  const actual = await leerOrganigramaDrive(env.DB);
  const dia = diaCdmx(programadoMs);
  if (actual?.dia === dia && (actual.error === null || actual.intentos >= MAX_INTENTOS)) return false;
  await actualizarOrganigrama(env, programadoMs);
  return true;
}
