-- Grupos de la bandeja (12-dic-2026): cada tipo dice en qué botón de la bandeja va (`grupo`, el nombre del botón).
-- Un tipo sin `grupo` va en "Otros". El Worker anterior sigue funcionando: no lee el campo y Ajustes lo conserva.
UPDATE config SET
  valor = (
    SELECT json_group_array(json(valor_tipo) ORDER BY orden) FROM (
      SELECT json_set(value, '$.grupo',
               CASE json_extract(value, '$.id')
                 WHEN 'smartick' THEN 'Smartick'
                 WHEN 'budget' THEN 'Reportes CHASEP'
                 WHEN 'compras' THEN 'Reportes CHASEP'
                 WHEN 'chasep_interno' THEN 'Reportes CHASEP'
                 WHEN 'icebreakers' THEN 'Reportes CHASEP'
                 WHEN 'radiografia' THEN 'Reportes CHASEP'
                 WHEN 'quincena' THEN 'Reportes CHASEP'
                 WHEN 'hycite' THEN 'Reportes HyCite'
                 WHEN 'portal' THEN 'Reportes HyCite'
                 WHEN 'tmr_flyer' THEN 'TMR'
                 WHEN 'tmr_recordatorio' THEN 'TMR'
                 WHEN 'tmr_resumen' THEN 'TMR'
                 WHEN 'tmr_ponentes' THEN 'TMR'
                 WHEN 'bootcamp_corte' THEN 'Bootcamp'
                 WHEN 'bootcamp_registrados' THEN 'Bootcamp'
                 WHEN 'zoom' THEN 'Grabaciones Zoom'
                 WHEN 'invitaciones' THEN 'Invitaciones'
                 WHEN 'avisos' THEN 'Avisos para mí'
                 ELSE 'Otros'
               END) AS valor_tipo,
             key AS orden
        FROM json_each(config.valor)
    )
  ),
  actualizado = '2026-12-12T18:00:00Z'
WHERE clave = 'tipos'
  AND NOT EXISTS (SELECT 1 FROM json_each(config.valor) WHERE json_extract(value, '$.grupo') IS NOT NULL);
