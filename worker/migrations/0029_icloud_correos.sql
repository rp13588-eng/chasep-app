-- iCloud desde la app Mail de la Mac mini (26-dic-2026): el watcher sube los correos de iCloud de los últimos 14 días
-- (de quién, asunto, fecha, leído y el texto) y la app los lee de aquí. Solo lectura: nada vuelve a iCloud.
CREATE TABLE icloud_correos (
  id TEXT PRIMARY KEY,          -- "ic-0-<id de Mail>"
  message_id TEXT,
  buzon TEXT NOT NULL,
  de_nombre TEXT NOT NULL,
  de_correo TEXT NOT NULL,
  para TEXT NOT NULL DEFAULT '',
  cc TEXT NOT NULL DEFAULT '',
  asunto TEXT NOT NULL,
  fecha TEXT NOT NULL,
  leido INTEGER NOT NULL DEFAULT 0,      -- lo que dice Mail
  respondido INTEGER NOT NULL DEFAULT 0,
  leido_app INTEGER NOT NULL DEFAULT 0,  -- "Marcar leído" en la app (no cambia nada en iCloud)
  texto TEXT,
  adjuntos TEXT NOT NULL DEFAULT '[]',
  subido TEXT NOT NULL
);
CREATE INDEX icloud_correos_fecha ON icloud_correos (fecha);
