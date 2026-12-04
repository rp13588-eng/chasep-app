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
  kpi?: string | null;
  destinos?: string[] | null; // null → destinos del tipo (solo al crear)
  confirmacion?: boolean;
  variables?: Record<string, string>; // fecha, nombre, etiqueta, link, periodo
  importado?: boolean;
  estado_inicial?: "por_reenviar" | "reenviada"; // solo al crear
  en_bandeja?: boolean; // solo al crear; por defecto true
  reemplaza?: string[]; // ids de tarjetas automáticas que este envío sustituye
};
// 201 { id, creada: true } · 200 { id, creada: false } · 409 { error, faltan: string[] }

export type Destino = { destino: string; marcado_en: string | null };

export type ResumenCard = {
  id: string;
  tipo: string;
  titulo: string;
  fecha: string;
  creado: string;
  kpi: string | null;
  estado: "por_reenviar" | "reenviada" | "aviso";
  en_bandeja: boolean;
  nuevo: boolean;
  roja: boolean;
  destinos: Destino[];
  miniatura: string | null; // URL absoluta /f/<token>
  archivos: { total: number; por_tipo: Record<string, number> }; // {"PNG":7,"PDF":2}
};

export type DetalleCard = ResumenCard & {
  pie: string;
  pie_editado: boolean;
  texto_extra: string | null;
  link: string | null;
  confirmacion: boolean;
  generado: string;
  actualizado: string;
  visto_en: string | null;
  lista_archivos: { nombre: string; mime: string; bytes: number; url: string }[];
};

export type Tipo = {
  id: string;
  nombre: string;
  destinos: string[];
  pie: string;
  aviso: boolean;
  solo_lectura: boolean;
};

export type Config = {
  tipos: Tipo[];
  silencio: { activo: boolean; inicio: string; fin: string };
  actualizado: string;
};
