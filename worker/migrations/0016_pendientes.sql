-- Pendientes del día (13-dic-2026; docs/superpowers/specs/2026-12-13-pendientes-del-dia-design.md).
-- A mano, de WhatsApp (tarjeta `pendientes`) y, calculados al pedir la lista, de correo. Los textos viven solo aquí.
CREATE TABLE pendientes (
  id INTEGER PRIMARY KEY,
  texto TEXT NOT NULL,
  fecha_limite TEXT,
  origen TEXT NOT NULL CHECK (origen IN ('mano','whatsapp','correo')),
  origen_id TEXT,
  cuenta TEXT,
  creado TEXT NOT NULL,
  hecho TEXT,
  descartado TEXT,
  UNIQUE (origen, origen_id, texto)
);
CREATE INDEX pendientes_abiertos ON pendientes (hecho, descartado);

-- Lo que Importantes ya sabe de cada correo: si pide algo, qué pide y si ya se avisó.
ALTER TABLE correo_importancia ADD COLUMN pide INTEGER;
ALTER TABLE correo_importancia ADD COLUMN que_pide TEXT;
ALTER TABLE correo_importancia ADD COLUMN aviso INTEGER;
-- Cuándo GET /pendientes vio que ya no pide nada: contestado (Gmail, SENT después; iCloud, \Answered) o archivado.
-- Pregúntale y el resumen de las 6:00 leen solo D1 y no lo vuelven a listar.
ALTER TABLE correo_importancia ADD COLUMN resuelto TEXT;
