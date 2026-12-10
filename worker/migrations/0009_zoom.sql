-- Grabaciones de Zoom (10-dic-2026): una columna y un tipo. El Worker anterior sigue funcionando (no lee la
-- columna y trata al tipo nuevo como a cualquier otro).

-- El texto del botón del link (`link_boton` del meta, p. ej. "Ver grabación"). Con él, el pie sugerido no lleva
-- la línea "🔎 Dashboard interactivo: <link>". NULL = "Abrir dashboard".
ALTER TABLE cards ADD COLUMN link_boton TEXT;

-- El tipo, justo antes de "Avisos para mí" (las claves pares son los tipos que ya estaban; la impar, el nuevo).
-- Sin destinos: el Worker le pone "Elegir al reenviar" y Alejandro elige a quién al compartir.
UPDATE config SET
  valor = (
    SELECT json_group_array(json(valor_tipo) ORDER BY orden) FROM (
      SELECT value AS valor_tipo, key * 2 AS orden FROM json_each(config.valor)
      UNION ALL
      SELECT '{"id":"zoom","nombre":"Grabaciones Zoom","destinos":[],"pie":"","aviso":true,"solo_lectura":false}',
             (SELECT key * 2 - 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'avisos')
    )
  ),
  actualizado = '2026-12-10T18:00:00Z'
WHERE clave = 'tipos'
  AND NOT EXISTS (SELECT 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'zoom');
