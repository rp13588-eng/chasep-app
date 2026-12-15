-- Acciones Plaud (14-dic-2026; Alejandro: que la app haga con sus grabaciones de Plaud lo que hizo su asistente con la
-- reunión del 14-dic: ver lo que le pidieron y dejarle listo el entregable). Una columna y un tipo.
-- `acciones`: JSON del meta, [{ texto, pidio?, para?, estado: "listo"|"falta", entregables?, borrador?, falta? }].
-- NULL en las demás tarjetas. El Worker anterior sigue funcionando: no lee la columna.
ALTER TABLE cards ADD COLUMN acciones TEXT;

-- El tipo, de solo lectura (sin destinos ni Reenviar: los entregables se comparten uno por uno, si Alejandro quiere),
-- en su propio botón de la bandeja, justo antes de "Avisos para mí".
UPDATE config SET
  valor = (
    SELECT json_group_array(json(valor_tipo) ORDER BY orden) FROM (
      SELECT value AS valor_tipo, key * 2 AS orden FROM json_each(config.valor)
      UNION ALL
      SELECT '{"id":"plaud","nombre":"Acciones Plaud","destinos":[],"pie":"","aviso":true,"solo_lectura":true,"grupo":"Acciones Plaud"}',
             (SELECT key * 2 - 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'avisos')
    )
  ),
  actualizado = '2026-12-14T21:00:00Z'
WHERE clave = 'tipos'
  AND NOT EXISTS (SELECT 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'plaud');
