-- Correo (12-dic-2026): la cuenta de Gmail conectada, los "state" de la conexión con Google y la lista de Trabajo.
-- El permiso de Gmail (refresh token) y el acceso del momento se guardan cifrados con AES-GCM (secreto CORREO_CLAVE):
-- sin ese secreto, lo que hay en D1 no sirve. Una sola cuenta (id = 1).
CREATE TABLE correo_cuenta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  correo TEXT NOT NULL,
  refresh_cifrado TEXT NOT NULL,
  acceso_cifrado TEXT,
  acceso_expira TEXT,
  conectado TEXT NOT NULL
);
-- Cada "Conectar Gmail" deja un state de un solo uso (10 min) y su code_verifier (PKCE). Se guarda el hash del state.
CREATE TABLE correo_oauth (
  state_hash TEXT PRIMARY KEY,
  verificador TEXT NOT NULL,
  expira TEXT NOT NULL
);
-- Remitentes y dominios de la sección Trabajo. Vacía en el repo (es público): la lista real se carga en D1 y se edita en Ajustes.
INSERT INTO config (clave, valor, actualizado)
VALUES ('correo_trabajo', '{"dominios":[],"remitentes":[]}', '2026-12-12T23:00:00Z')
ON CONFLICT (clave) DO NOTHING;
