-- Parámetros financieros (14-dic-2026): lo que se lee de los correos de HyCite Servicios Financieros
-- (docs/financiero/contrato.md). Porcentajes en puntos (41.5 = 41.5 %); Mark Up tal cual.

-- Los indicadores oficiales del territorio por mes. fuente: excel (bloque de KPI del Excel 2026), calculado (2025,
-- de las órdenes), imagen (leído a mano de la imagen del correo cuando el Excel no sirve) o grafica (serie 2023–2025).
-- Una fila de imagen no la pisa una lectura posterior del Excel.
CREATE TABLE fin_territorio (
  red TEXT NOT NULL, periodo TEXT NOT NULL,
  financiamiento REAL, reserva REAL, mor030 REAL, mor31 REAL, cesiones REAL, markup REAL, aprobacion REAL,
  cxc REAL, ord_fin REAL, ord_tot REAL,
  fuente TEXT NOT NULL, dist_dudoso INTEGER NOT NULL DEFAULT 0, llego TEXT,
  PRIMARY KEY (red, periodo)
);

-- Una fila por distribuidor por mes. Del pivote de 2020–2025 solo viene financiamiento.
CREATE TABLE fin_dist (
  red TEXT NOT NULL, periodo TEXT NOT NULL, dist TEXT NOT NULL,
  cxc REAL, ord_fin REAL, ord_tot REAL,
  financiamiento REAL, reserva REAL, mor030 REAL, mor31 REAL, cesiones REAL, markup REAL,
  PRIMARY KEY (red, periodo, dist)
);

-- "Fortalecimiento de su red": una fila por distribuidor por correo. calculado = 1 si el Excel no traía "At Risk Status"
-- y se usó la regla de reserva < 15 %.
CREATE TABLE fin_riesgo (
  fecha TEXT NOT NULL, dist TEXT NOT NULL, rank TEXT,
  en_riesgo INTEGER NOT NULL, calculado INTEGER NOT NULL,
  cxc REAL, reserva_pct REAL, cb6 REAL,
  PRIMARY KEY (fecha, dist)
);

-- Cada correo ya visto (para no leerlo dos veces). estado: ok, error, sin_excel, anual o ajeno.
CREATE TABLE fin_correos (
  id TEXT PRIMARY KEY, tipo TEXT NOT NULL, red TEXT, periodo TEXT, llego TEXT NOT NULL,
  estado TEXT NOT NULL, detalle TEXT, leido_en TEXT NOT NULL
);
