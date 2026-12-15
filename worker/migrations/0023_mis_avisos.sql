-- Mis avisos (15-dic-2026): reglas que pone Alejandro ("avísame si ALFA va abajo de 70 % del budget").
-- ultimo_dato = el corte o mes del último aviso enviado (avisa una vez por dato).
CREATE TABLE mis_avisos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  concepto TEXT NOT NULL,
  por TEXT NOT NULL,
  equipo TEXT NOT NULL,
  condicion TEXT NOT NULL,
  cifra REAL NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  creado TEXT NOT NULL,
  ultimo_dato TEXT,
  ultimo_valor REAL,
  ultimo_aviso TEXT,
  nota TEXT
);
