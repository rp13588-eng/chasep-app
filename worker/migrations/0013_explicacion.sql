-- Reportes con explicación (13-dic-2026): 2 o 3 líneas de Claude Haiku que dicen qué cambió en un reporte, con las
-- cifras que trae y el corte anterior del mismo tipo. Una fila por tarjeta; `version` es la `version_archivos` de la
-- tarjeta que se explicó (si llegan archivos nuevos, se vuelve a explicar).
-- `lineas`: arreglo JSON; null mientras no hay explicación. `explicable` = 0: Claude dijo que no había qué explicar
-- (o no pudo leer las cifras) y no se reintenta. `opinion` = 'no': Alejandro tocó "No es correcto" (se oculta y viaja
-- como ejemplo de lo que no debe repetir).
CREATE TABLE card_explicacion (
  card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  lineas TEXT,
  explicable INTEGER,
  archivo TEXT,
  anterior TEXT,
  modelo TEXT,
  generado TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  opinion TEXT CHECK (opinion IN ('no')),
  opinion_en TEXT
);
