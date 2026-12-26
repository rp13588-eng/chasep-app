-- Vigía de WhatsApp (25-dic-2026): cuando duda si algo es una cita, ya no crea nada: deja una tarjeta "¿Agendo esto?"
-- y Alejandro contesta Sí o No en la app. El vigía de la Mac mini lee las respuestas y, con Sí, lo agenda.
CREATE TABLE vigia_preguntas (
  card_id TEXT PRIMARY KEY,
  respuesta TEXT CHECK (respuesta IN ('si', 'no')),
  respondido TEXT,
  aplicado TEXT,
  creado TEXT NOT NULL
);
