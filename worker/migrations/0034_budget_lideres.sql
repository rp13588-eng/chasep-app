-- Budget de líderes (2-ene-2027): cada líder captura lunes y jueves, por distribuidor, lo que lleva el mes (volumen y
-- compras en flujo y archivado, premiums). Cada guardado es un corte (uno por día) con la foto de todos sus distribuidores;
-- un mes nuevo empieza en cero y los anteriores quedan. Cantidades en centavos. Los distribuidores solo viven aquí (nunca en el repo).
CREATE TABLE budget_lideres (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  logo TEXT, -- archivo(s) de budget/logos, separados por coma (Forza y Matte lleva el de FORZA y el de ARLISSA)
  orden INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  ensayo INTEGER NOT NULL DEFAULT 0, -- 1: budget para ensayar; acepta X-Dia-Ensayo (simular el día) y se puede borrar
  clave_hash TEXT UNIQUE,
  clave_creada TEXT
);
INSERT INTO budget_lideres (id, nombre, logo, orden) VALUES
  ('damaro', 'DAMARO', 'damaro', 1),
  ('henkem', 'HENKEM', 'henkem', 2),
  ('forza-matte', 'Forza y Matte', 'forza,arlissa', 3),
  ('forza-fabel', 'Forza y Fabel & Co', 'forza,fabell', 4);

CREATE TABLE budget_dist (
  id INTEGER PRIMARY KEY,
  budget_id TEXT NOT NULL REFERENCES budget_lideres (id),
  numero TEXT NOT NULL DEFAULT '',
  nombre TEXT NOT NULL,
  compania TEXT NOT NULL DEFAULT '',
  emp INTEGER NOT NULL DEFAULT 0,
  rp INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  orden INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL
);
CREATE INDEX budget_dist_budget ON budget_dist (budget_id, activo);

CREATE TABLE budget_compromisos (
  budget_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  dist_id INTEGER NOT NULL,
  ini_vol INTEGER,
  ini_comp INTEGER,
  cie_vol INTEGER,
  cie_comp INTEGER,
  PRIMARY KEY (budget_id, mes, dist_id)
);

CREATE TABLE budget_cortes (
  id INTEGER PRIMARY KEY,
  budget_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  dia TEXT NOT NULL,
  guardado TEXT NOT NULL,
  UNIQUE (budget_id, dia)
);
CREATE INDEX budget_cortes_mes ON budget_cortes (budget_id, mes, dia);

CREATE TABLE budget_valores (
  corte_id INTEGER NOT NULL REFERENCES budget_cortes (id) ON DELETE CASCADE,
  dist_id INTEGER NOT NULL,
  vol_flujo INTEGER NOT NULL DEFAULT 0,
  vol_arch INTEGER NOT NULL DEFAULT 0,
  comp_flujo INTEGER NOT NULL DEFAULT 0,
  comp_arch INTEGER NOT NULL DEFAULT 0,
  prem INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (corte_id, dist_id)
);
