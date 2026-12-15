-- Recordatorios de iCloud en la app (14-dic-2026; maqueta docs/diseno/recordatorios.html, punto 5 de la Fila).
-- La Mac mini lee la app Recordatorios cada 5 min y sube los que no están completados y tienen fecha hasta dentro de 4
-- días: la tabla es esa foto (se reemplaza completa en cada lectura).
CREATE TABLE icloud_recordatorios (
  rid TEXT PRIMARY KEY,
  titulo TEXT NOT NULL,
  lista TEXT,
  vence TEXT NOT NULL,
  todo_el_dia INTEGER NOT NULL DEFAULT 0
);
-- Cuándo fue la última lectura y cuántos traía (una sola fila).
CREATE TABLE icloud_recordatorios_lectura (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  leido TEXT NOT NULL,
  n INTEGER NOT NULL
);
-- Lo que se palomea en la app: el watcher lo completa (o lo reabre) en Recordatorios. Guarda el título y la fecha para
-- que la fila siga en "Hechos" aunque la siguiente lectura ya no la traiga.
CREATE TABLE icloud_recordatorios_accion (
  id INTEGER PRIMARY KEY,
  rid TEXT NOT NULL,
  accion TEXT NOT NULL CHECK (accion IN ('completar','reabrir')),
  titulo TEXT NOT NULL,
  lista TEXT,
  vence TEXT NOT NULL,
  todo_el_dia INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL,
  hecho TEXT,
  error TEXT
);
CREATE INDEX icloud_recordatorios_accion_rid ON icloud_recordatorios_accion (rid, id);
