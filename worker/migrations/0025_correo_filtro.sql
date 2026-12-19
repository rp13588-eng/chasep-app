-- Filtro de correos de Gmail (19-dic-2026): lo ya clasificado de un remitente que ya no entra a la app queda marcado
-- y no se lista en Importantes, Pendientes, el resumen, Pregúntale ni Mis avisos. El filtro vive en config.correo_filtro.
ALTER TABLE correo_importancia ADD COLUMN filtrado INTEGER NOT NULL DEFAULT 0;
