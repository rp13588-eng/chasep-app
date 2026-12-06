-- Fase 2: un equipo = una suscripción de Web Push, ligada a la passkey con que se dio de alta.
CREATE TABLE suscripciones (endpoint TEXT PRIMARY KEY, endpoint_hash TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  passkey_id TEXT REFERENCES passkeys(id) ON DELETE CASCADE, equipo TEXT NOT NULL,
  creado TEXT NOT NULL, ultimo_ok TEXT, ultimo_error TEXT);
-- Avisos que cayeron en el silencio; el resumen de las 7:00 los junta y vacía la tabla.
CREATE TABLE avisos_pendientes (card_id TEXT PRIMARY KEY,
  motivo TEXT NOT NULL CHECK (motivo IN ('nueva','cambio')), creado TEXT NOT NULL);
