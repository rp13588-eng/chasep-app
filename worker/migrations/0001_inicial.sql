CREATE TABLE cards (id TEXT PRIMARY KEY, tipo TEXT NOT NULL, titulo TEXT NOT NULL,
  fecha TEXT NOT NULL, generado TEXT NOT NULL, pie TEXT NOT NULL DEFAULT '',
  pie_editado INTEGER NOT NULL DEFAULT 0, texto_extra TEXT, link TEXT, kpi TEXT,
  confirmacion INTEGER NOT NULL DEFAULT 0,
  estado TEXT NOT NULL CHECK (estado IN ('por_reenviar','reenviada','aviso')),
  en_bandeja INTEGER NOT NULL DEFAULT 1, visto_en TEXT, miniatura_sha TEXT,
  miniatura_token TEXT UNIQUE, importado INTEGER NOT NULL DEFAULT 0,
  busqueda TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL, actualizado TEXT NOT NULL);
CREATE INDEX cards_orden ON cards (fecha DESC, id DESC);
CREATE INDEX cards_estado ON cards (estado, en_bandeja);
CREATE TABLE card_archivos (card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL, sha256 TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
  r2_key TEXT NOT NULL, token_url TEXT NOT NULL UNIQUE, orden INTEGER NOT NULL,
  PRIMARY KEY (card_id, nombre));
CREATE INDEX card_archivos_sha ON card_archivos (sha256);
CREATE TABLE card_destinos (card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  destino TEXT NOT NULL, orden INTEGER NOT NULL, marcado_en TEXT, marcado_por TEXT,
  PRIMARY KEY (card_id, destino));
CREATE TABLE objetos (sha256 TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes INTEGER NOT NULL, subido TEXT NOT NULL);
CREATE TABLE config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL, actualizado TEXT NOT NULL);
CREATE TABLE passkeys (id TEXT PRIMARY KEY, clave_publica TEXT NOT NULL, contador INTEGER NOT NULL,
  transportes TEXT, equipo TEXT NOT NULL, creado TEXT NOT NULL, ultimo_uso TEXT);
CREATE TABLE sesiones (token_hash TEXT PRIMARY KEY,
  passkey_id TEXT NOT NULL REFERENCES passkeys(id) ON DELETE CASCADE,
  creado TEXT NOT NULL, expira TEXT NOT NULL);
CREATE TABLE retos (reto TEXT PRIMARY KEY, tipo TEXT NOT NULL CHECK (tipo IN ('registro','entrada')),
  codigo_hash TEXT, expira TEXT NOT NULL);
CREATE TABLE alta_codigos (codigo_hash TEXT PRIMARY KEY, creado TEXT NOT NULL,
  expira TEXT NOT NULL, usado_en TEXT);
