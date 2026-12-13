-- Correo › Importantes (13-dic-2026): lo que Claude decidió de cada correo nuevo del Recibidos (sin Promociones ni
-- Redes sociales) y lo que Alejandro opinó ("Sí era" / "No era"). El texto del correo no se guarda: solo remitente,
-- asunto, el veredicto y su razón de una línea. `importante` NULL = todavía sin clasificar (reintenta hasta 3 veces).
-- `avisado`: cuándo salió su aviso; 'inicial' = la primera vuelta, que solo clasifica lo que ya estaba y no avisa.
CREATE TABLE correo_importancia (
  mensaje TEXT PRIMARY KEY,
  hilo TEXT NOT NULL,
  de_nombre TEXT NOT NULL,
  de_correo TEXT NOT NULL,
  asunto TEXT NOT NULL,
  recibido TEXT NOT NULL,
  importante INTEGER,
  razon TEXT,
  modelo TEXT,
  clasificado TEXT,
  intentos INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  opinion TEXT CHECK (opinion IN ('si', 'no')),
  opinion_en TEXT,
  avisado TEXT
);
CREATE INDEX correo_importancia_recibido ON correo_importancia (recibido);
