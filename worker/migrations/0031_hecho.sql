-- "Marcar como hecho" (28-dic-2026): un aviso hecho sale de la bandeja; las acciones Plaud palomeadas, por su texto.
ALTER TABLE cards ADD COLUMN hecho_en TEXT;
ALTER TABLE cards ADD COLUMN acciones_hechas TEXT; -- JSON: lista de textos de acciones palomeadas
