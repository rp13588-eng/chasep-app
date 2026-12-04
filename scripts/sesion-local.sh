#!/bin/bash
# Crea en el D1 LOCAL una passkey de prueba y una sesión con un token que solo vale en local,
# para revisar la app sin Face ID. Nunca toca producción (usa --local, jamás --remote).
set -euo pipefail
cd "$(dirname "$0")/../worker"

TOKEN="sesion-local-de-prueba"
HASH="$(printf '%s' "$TOKEN" | shasum -a 256 | cut -d' ' -f1)"
EXPIRA="2099-01-01T00:00:00.000Z"
AHORA="$(date -u +%Y-%m-%dT%H:%M:%S.000Z)"

npx wrangler d1 execute chasep-reportes --local --command "
INSERT OR REPLACE INTO passkeys (id, clave_publica, contador, transportes, equipo, creado)
  VALUES ('passkey-local-de-prueba', 'sin-clave', 0, NULL, 'Prueba local', '$AHORA');
INSERT OR REPLACE INTO sesiones (token_hash, passkey_id, creado, expira)
  VALUES ('$HASH', 'passkey-local-de-prueba', '$AHORA', '$EXPIRA');" >/dev/null

echo "Sesión local lista (solo vale con el Worker local en http://localhost:8787)."
echo "Pega esto en la consola del navegador, en http://localhost:8788, y recarga:"
echo
echo "sessionStorage.setItem(\"chasep.sesion\", JSON.stringify({token: \"$TOKEN\", expira: \"$EXPIRA\"}))"
