ALTER TABLE cards ADD COLUMN version_archivos INTEGER NOT NULL DEFAULT 1;
ALTER TABLE cards ADD COLUMN cambio_tras_reenvio TEXT;
