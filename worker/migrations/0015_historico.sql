-- Histórico para comparativos (13-dic-2026). Lo sube la Mac mini con PUT /ingest/historico. Los nombres viven solo aquí.
CREATE TABLE hist_sub (sub TEXT PRIMARY KEY, red TEXT NOT NULL, lider TEXT);
CREATE TABLE hist_compania (id TEXT PRIMARY KEY, nombre TEXT NOT NULL, sub TEXT, lider TEXT);
CREATE TABLE hist_dist (dist TEXT PRIMARY KEY, nombre TEXT, sub TEXT, compania TEXT);
-- Un mes del portal: compras = m + p (mercancía + premiums); p* = mismo mes del año anterior. ventas = v.
CREATE TABLE hist_hycite (mes TEXT NOT NULL, dist TEXT NOT NULL, m REAL NOT NULL DEFAULT 0, p REAL NOT NULL DEFAULT 0,
  pm REAL NOT NULL DEFAULT 0, pp REAL NOT NULL DEFAULT 0, v REAL NOT NULL DEFAULT 0, pv REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (mes, dist));
-- Qué meses hay y hasta qué día llega cada uno (el mes en curso es parcial).
CREATE TABLE hist_mes (mes TEXT PRIMARY KEY, al TEXT NOT NULL, parcial INTEGER NOT NULL DEFAULT 0);
-- Una fila por subterritorio (o total) por corte de budget, como el Sheet del corte.
CREATE TABLE hist_budget (corte TEXT NOT NULL, fecha TEXT NOT NULL, sub TEXT NOT NULL, banda TEXT, lider TEXT,
  meta REAL, archivado REAL, avance REAL, compras REAL, pronostico REAL, delta REAL, volumen REAL, conversion REAL,
  semaforo TEXT, PRIMARY KEY (fecha, corte, sub));
CREATE TABLE hist_carga (fuente TEXT PRIMARY KEY, actualizado TEXT NOT NULL, resumen TEXT NOT NULL);
