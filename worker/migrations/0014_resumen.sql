-- Resumen de las 6:00 (13-dic-2026; docs/superpowers/specs/2026-12-13-resumen-6am-design.md): una fila por día de CDMX
-- con lo que salió en el aviso de la mañana (ventas, correo, agenda y urgente) en JSON. `error`: lo que falló al armarlo
-- (si falló todo, salió el resumen de conteos de antes).
CREATE TABLE resumen_diario (
  fecha TEXT PRIMARY KEY,
  contenido TEXT NOT NULL,
  generado TEXT NOT NULL,
  error TEXT
);

-- Los permisos que Alejandro dio a la conexión de Google (separados por espacio, como los dice Google). NULL en una
-- conexión de antes de la agenda: no tiene el de Calendar.
ALTER TABLE correo_cuenta ADD COLUMN permisos TEXT;
