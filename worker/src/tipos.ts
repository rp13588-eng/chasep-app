// Contratos entre piezas (ver el plan de la Fase 1).

export type ArchivoIngest = { nombre: string; sha256: string; mime: string; bytes: number };

export type EntradaIngest = {
  id: string; // /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/
  tipo: string; // id de tipo de la config; si no existe → "otros"
  titulo: string; // 1..200
  fecha: string; // ISO con zona; se guarda en UTC
  generado: string; // ISO: el tiempo más antiguo del envío (`primer_tiempo`)
  archivos: ArchivoIngest[]; // 0..60, en orden de presentación
  miniatura?: { sha256: string } | null;
  pie?: string | null; // null → plantilla del tipo con `variables`
  texto_extra?: string | null;
  link?: string | null;
  link_boton?: string | null; // texto del botón del link ("Ver grabación"); con él, el pie no lleva la línea del dashboard
  kpi?: string | null;
  destinos?: string[] | null; // null → destinos del tipo (solo al crear)
  confirmacion?: boolean;
  variables?: Record<string, string>; // fecha, nombre, etiqueta, link, periodo
  importado?: boolean;
  estado_inicial?: "por_reenviar" | "reenviada"; // solo al crear
  en_bandeja?: boolean; // solo al crear; por defecto true
  reemplaza?: string[]; // ids de tarjetas automáticas que este envío sustituye
  acciones?: AccionPlaud[] | null; // Acciones Plaud: lo que le pidieron a Alejandro en una grabación
};

/**
 * Una acción de una grabación de Plaud (migración 0020): lo que le pidieron a Alejandro o quedó a su cargo.
 * `estado` "listo": su entregable ya está preparado para revisar (`entregables`, nombres de archivos de la misma
 * tarjeta, y/o `borrador`, texto listo para copiar). "falta": no se pudo preparar solo; `falta` dice qué hace falta.
 */
export type AccionPlaud = {
  texto: string; // 1..200
  pidio?: string | null; // quién lo pidió, ≤ 80
  para?: string | null; // AAAA-MM-DD o un texto corto ("esta semana"), ≤ 40
  estado: "listo" | "falta";
  entregables?: string[]; // nombres de `archivos` de la misma tarjeta, ≤ 10
  borrador?: string | null; // ≤ 4000
  falta?: string | null; // ≤ 200
  /** "pedido" (lo pidieron en la grabación; si no viene) o "prevista": nadie lo pidió, pero Claude ve que lo va a
   * necesitar y lo deja listo para lanzar. */
  origen?: "pedido" | "prevista";
  por_que?: string | null; // por qué Claude lo previó, ≤ 200
};
// 201 { id, creada: true } · 200 { id, creada: false } · 409 { error, faltan: string[] }

/**
 * `marcado_por`: `app` (se compartió desde la app, o "Marcar como hecha" en la del portal), `mano` ("Marcar como
 * enviado": el ✓ sin compartir nada), `importacion`, `corte` (llegó el corte) o `portal` (la relevó la tarjeta del
 * portal de otro día).
 */
export type Destino = { destino: string; marcado_en: string | null; marcado_por: string | null };

export type ResumenCard = {
  id: string;
  tipo: string;
  titulo: string;
  fecha: string;
  creado: string;
  kpi: string | null;
  resumen: string | null; // solo en un aviso sin `kpi`: las primeras líneas de su pie, para la bandeja (pie.ts)
  estado: "por_reenviar" | "reenviada" | "aviso";
  en_bandeja: boolean;
  nuevo: boolean;
  /** Solo avisos: ISO UTC de "Marcar como hecho" (sale de la bandeja); null si no. */
  hecho_en: string | null;
  roja: boolean;
  version_archivos: number; // sube en 1 cada vez que la tarjeta recibe un archivo (nombre, sha256) que no tenía
  cambio_tras_reenvio: string | null; // ISO UTC: recibió archivos nuevos teniendo algún ✓; null si ya se atendió o no aplica
  destinos: Destino[];
  miniatura: string | null; // URL absoluta /f/<token>
  archivos: { total: number; por_tipo: Record<string, number> }; // {"PNG":7,"PDF":2}
  /** Primera línea de la explicación de Claude (sin las marcadas "No es correcto"); null si no hay. */
  explicacion_breve: string | null;
  /** El dashboard de la tarjeta (el suyo o el de su tipo), solo http(s); null si no tiene o si su link es otra cosa. */
  dashboard: string | null;
  /** Tarjeta privada (Mis bonos) pedida sin la contraseña: sin KPI, resumen, miniatura ni dashboard. */
  cerrada?: boolean;
};

/** Tarjeta por reenviar que cambió después de reenviarse; `GET /cards` trae hasta 10 (primera página). */
export type Cambiada = { id: string; titulo: string; cambio_tras_reenvio: string };

export type DetalleCard = ResumenCard & {
  pie: string;
  pie_editado: boolean;
  texto_extra: string | null;
  link: string | null;
  /** Texto del botón del link; null = "Abrir dashboard". */
  link_boton: string | null;
  /** Acciones Plaud: lo que le pidieron en la grabación y su entregable; null en las demás tarjetas. */
  acciones: (AccionPlaud & { hecho?: boolean })[] | null;
  confirmacion: boolean;
  generado: string;
  actualizado: string;
  visto_en: string | null;
  lista_archivos: { nombre: string; mime: string; bytes: number; url: string }[];
  /** Link de la página de Vanessa (/q/<token>) de la versión actual; null si no pide confirmación. */
  link_confirmacion: string | null;
  /** Lo que respondió Vanessa a la versión actual; null si todavía no responde. */
  confirmacion_estado: { resultado: "ok" | "corregir"; en: string; comentario: string | null } | null;
  /** Lo que Claude dice que cambió (Reportes con explicación); null si no hay para esta versión de archivos. */
  explicacion: { lineas: string[]; generado: string; opinion: "no" | null } | null;
  /** Vigía de WhatsApp: la pregunta "¿Agendo esto?" y lo que contestó; null en las demás tarjetas. */
  vigia: { respuesta: "si" | "no" | null; aplicado: boolean } | null;
};

export type Tipo = {
  id: string;
  nombre: string;
  destinos: string[];
  pie: string;
  aviso: boolean;
  solo_lectura: boolean;
  /** Nombre del botón de la bandeja donde va (migración 0010). Sin él, "Otros". No se edita en Ajustes. */
  grupo?: string;
};

export type Config = {
  tipos: Tipo[];
  silencio: { activo: boolean; inicio: string; fin: string };
  actualizado: string;
};
