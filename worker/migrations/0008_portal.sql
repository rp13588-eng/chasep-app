-- Tarjeta "Entrar al portal" (8-dic-2026): una pendiente para Alejandro, no un envío. Solo agrega una columna y un
-- tipo: el Worker anterior sigue funcionando (trata al tipo nuevo como a cualquier otro).

-- Cuántos recordatorios (60 min y 3 h) ya se dieron de una tarjeta del portal que sigue pendiente.
ALTER TABLE cards ADD COLUMN recordatorios INTEGER NOT NULL DEFAULT 0;

-- El tipo, justo antes de "Avisos para mí" (las claves pares son los tipos que ya estaban; la impar, el nuevo).
-- Su único "destino" es el paso por hacer: con ✓ la tarjeta queda hecha. No es de solo lectura.
UPDATE config SET
  valor = (
    SELECT json_group_array(json(valor_tipo) ORDER BY orden) FROM (
      SELECT value AS valor_tipo, key * 2 AS orden FROM json_each(config.valor)
      UNION ALL
      SELECT '{"id":"portal","nombre":"Entrar al portal","destinos":["Portal Hycite"],"pie":"","aviso":true,"solo_lectura":false}',
             (SELECT key * 2 - 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'avisos')
    )
  ),
  actualizado = '2026-12-08T06:30:00Z'
WHERE clave = 'tipos'
  AND NOT EXISTS (SELECT 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'portal');
