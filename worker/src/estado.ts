/**
 * Estado según las reglas de la tarjeta: `aviso` si su tipo es de solo lectura (en la config);
 * `reenviada` si todos sus destinos llevan ✓; si no, `por_reenviar`. Al quedar `reenviada`, el cambio
 * después de reenviar ya se atendió: `cambio_tras_reenvio` vuelve a NULL.
 */
export function recalcularEstado(db: D1Database, id: string): D1PreparedStatement {
  // Las expresiones de un SET ven la fila vieja: el estado nuevo se escribe una vez para cada columna.
  const nuevo = `CASE
         WHEN EXISTS (SELECT 1 FROM config, json_each(config.valor) AS t
                      WHERE config.clave = 'tipos' AND json_extract(t.value, '$.id') = cards.tipo
                        AND json_extract(t.value, '$.solo_lectura') = 1) THEN 'aviso'
         WHEN NOT EXISTS (SELECT 1 FROM card_destinos WHERE card_id = cards.id AND marcado_en IS NULL) THEN 'reenviada'
         ELSE 'por_reenviar' END`;
  return db
    .prepare(
      `UPDATE cards SET estado = ${nuevo},
         cambio_tras_reenvio = CASE WHEN ${nuevo} = 'reenviada' THEN NULL ELSE cambio_tras_reenvio END
       WHERE id = ?`,
    )
    .bind(id);
}
