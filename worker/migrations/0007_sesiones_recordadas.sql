-- Equipo recordado (7-dic-2026): una sesión ya no vence sola; se cierra desde Ajustes › Dispositivos.
-- Cada sesión guarda su equipo y su último uso. Solo agrega columnas: el Worker anterior sigue funcionando.
-- Las sesiones de 12 h abiertas al publicar no se tocan aquí: la que se use pasa a no vencer (auth.ts) y la que no, vence sola.
ALTER TABLE sesiones ADD COLUMN equipo TEXT;
ALTER TABLE sesiones ADD COLUMN ultimo_uso TEXT;
