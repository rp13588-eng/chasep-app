-- Correos de iCloud con su diseño (28-dic-2026): el HTML del correo, y `formato` = 1 si lo subió el watcher que ya manda
-- el HTML (aunque el correo no tenga: entonces `html` va NULL). Los de antes (formato NULL) se vuelven a pedir a Mail.
ALTER TABLE icloud_correos ADD COLUMN html TEXT;
ALTER TABLE icloud_correos ADD COLUMN formato INTEGER;
