-- Mis bonos y fondo NL (14-dic-2026; Alejandro: "quiero que mis bonos y mi fdt estén en un archivo y html aparte y que
-- sea privado. Ese nunca quiero que se comparta con los equipos en ningún reporte"). Un tipo de solo lectura (sin
-- destinos ni Reenviar), en su propio botón de la bandeja, justo antes de "Avisos para mí". Lo privado lo marca el código
-- (`TIPOS_PRIVADOS` en worker/src/privado.ts y app/js/logica.js), no la config: Ajustes no lo puede apagar.
UPDATE config SET
  valor = (
    SELECT json_group_array(json(valor_tipo) ORDER BY orden) FROM (
      SELECT value AS valor_tipo, key * 2 AS orden FROM json_each(config.valor)
      UNION ALL
      SELECT '{"id":"bonos","nombre":"Mis bonos y fondo NL","destinos":[],"pie":"","aviso":true,"solo_lectura":true,"grupo":"Mis bonos y fondo NL"}',
             (SELECT key * 2 - 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'avisos')
    )
  ),
  actualizado = '2026-12-14T20:00:00Z'
WHERE clave = 'tipos'
  AND NOT EXISTS (SELECT 1 FROM json_each(config.valor) WHERE json_extract(value, '$.id') = 'bonos');
