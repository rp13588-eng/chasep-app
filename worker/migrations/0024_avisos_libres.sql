-- Avisos libres (15-dic-2026): texto libre que Claude vigila. En un libre, concepto = 'libre' y por, equipo, condicion y cifra van vacíos.
-- motivo = el de la última revisión; motivo_aviso = lo que decía su último push, mientras Alejandro no opine ("No era esto" lo pasa a rechazos).
-- evento = se cumple por algo que llegó (no por un estado): la siguiente corrida sin nada nuevo lo regresa a "no se cumple", para que el próximo suene.
-- cumple = si la última revisión dijo que se cumple; callado = "No era esto" (no avisa hasta que deje de cumplirse); rechazos = JSON con hasta 5 motivos.
ALTER TABLE mis_avisos ADD COLUMN clase TEXT NOT NULL DEFAULT 'regla';
ALTER TABLE mis_avisos ADD COLUMN texto TEXT;
ALTER TABLE mis_avisos ADD COLUMN entendido TEXT;
ALTER TABLE mis_avisos ADD COLUMN cumple INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mis_avisos ADD COLUMN callado INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mis_avisos ADD COLUMN motivo TEXT;
ALTER TABLE mis_avisos ADD COLUMN motivo_aviso TEXT;
ALTER TABLE mis_avisos ADD COLUMN rechazos TEXT;
ALTER TABLE mis_avisos ADD COLUMN evento INTEGER NOT NULL DEFAULT 0;
