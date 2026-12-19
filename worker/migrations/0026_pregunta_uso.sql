-- Uso diario de Pregúntale a Claude (Opus 5.5): preguntas, tokens y costo en US$ por día de CDMX.
CREATE TABLE pregunta_uso (
  dia TEXT PRIMARY KEY,
  preguntas INTEGER NOT NULL DEFAULT 0,
  entrada INTEGER NOT NULL DEFAULT 0,
  cache_lectura INTEGER NOT NULL DEFAULT 0,
  cache_escritura INTEGER NOT NULL DEFAULT 0,
  salida INTEGER NOT NULL DEFAULT 0,
  costo REAL NOT NULL DEFAULT 0
);
