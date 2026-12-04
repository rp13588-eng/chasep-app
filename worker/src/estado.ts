/**
 * Estado según las reglas de la tarjeta: `aviso` si su tipo es de solo lectura (en la config);
 * `reenviada` si todos sus destinos llevan ✓; si no, `por_reenviar`.
 */
export function recalcularEstado(db: D1Database, id: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE cards SET estado = CASE
         WHEN EXISTS (SELECT 1 FROM config, json_each(config.valor) AS t
                      WHERE config.clave = 'tipos' AND json_extract(t.value, '$.id') = cards.tipo
                        AND json_extract(t.value, '$.solo_lectura') = 1) THEN 'aviso'
         WHEN NOT EXISTS (SELECT 1 FROM card_destinos WHERE card_id = cards.id AND marcado_en IS NULL) THEN 'reenviada'
         ELSE 'por_reenviar' END
       WHERE id = ?`,
    )
    .bind(id);
}
