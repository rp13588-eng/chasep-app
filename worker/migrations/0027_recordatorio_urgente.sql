-- Recordatorio urgente (24-dic-2026, pedido de Apple): prioridad alta (1 = alta en Recordatorios) y hora del aviso
-- ("HH:MM", CDMX). Sin ellas, como antes: sin prioridad y a las 9:00.
ALTER TABLE recordatorios_orden ADD COLUMN prioridad INTEGER;
ALTER TABLE recordatorios_orden ADD COLUMN hora TEXT;
