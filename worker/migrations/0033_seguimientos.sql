-- Seguir correos (30-dic-2026): lo que Alejandro pide seguir en sus correos desde Mis avisos, y cada correo nuevo de
-- Gmail o iCloud que ya se revisó contra ellos (una fila por correo: así ninguno se revisa ni avisa dos veces).
CREATE TABLE seguimientos (
  id INTEGER PRIMARY KEY,
  texto TEXT NOT NULL,
  creado TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  termino TEXT,
  motivo_fin TEXT,
  vence TEXT NOT NULL
);
CREATE TABLE seguimiento_correos (
  mensaje TEXT PRIMARY KEY,
  cuenta TEXT NOT NULL,
  recibido TEXT,
  asunto TEXT,
  revisado TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  seguimiento_id INTEGER,
  titulo TEXT,
  que_paso TEXT,
  final INTEGER NOT NULL DEFAULT 0,
  avisado TEXT
);
CREATE INDEX seguimiento_correos_seg ON seguimiento_correos (seguimiento_id);
