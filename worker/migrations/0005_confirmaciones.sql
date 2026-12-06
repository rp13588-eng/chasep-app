-- Fase 2: la página de Vanessa. Un token por versión de archivos de una tarjeta con confirmacion = 1;
-- vale 7 días y una sola vez. Una corrección (archivos nuevos) crea otro y deja sin valor al anterior.
CREATE TABLE confirmaciones (token TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  version_archivos INTEGER NOT NULL, creado TEXT NOT NULL, vence TEXT NOT NULL,
  usado_en TEXT, resultado TEXT CHECK (resultado IN ('ok','corregir')), comentario TEXT,
  UNIQUE (card_id, version_archivos));
ALTER TABLE cards ADD COLUMN confirmado_en TEXT;
ALTER TABLE cards ADD COLUMN confirmacion_resultado TEXT;
ALTER TABLE cards ADD COLUMN confirmacion_comentario TEXT;
