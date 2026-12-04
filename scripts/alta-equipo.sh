#!/bin/bash
# Pide al Worker un código de alta de un solo uso (vence en 15 min) para registrar un equipo nuevo.
# El token de ingesta sale del Llavero y viaja solo por tuberías: nunca en argumentos ni archivos.
set -euo pipefail

URL="https://chasep-reportes.chasep13588.workers.dev/auth/alta-codigo"

if ! security find-generic-password -s chasep-reportes -a ingest -w >/dev/null 2>&1; then
  echo "Error: no encontré el token de ingesta en el Llavero (servicio chasep-reportes, cuenta ingest)." >&2
  exit 1
fi

cuerpo="$(mktemp)"
trap 'rm -f "$cuerpo"' EXIT

estado="$(security find-generic-password -s chasep-reportes -a ingest -w \
  | sed 's/^/Authorization: Bearer /' \
  | curl -sS -X POST -A chasep-alta/1.0 -H @- -o "$cuerpo" -w '%{http_code}' "$URL")" || {
  echo "Error: no pude conectar con el Worker." >&2
  exit 1
}

if [ "$estado" != "200" ]; then
  echo "Error: el Worker respondió HTTP $estado al pedir el código de alta." >&2
  [ "$estado" = "401" ] && echo "El token del Llavero no coincide con el del Worker." >&2
  exit 1
fi

codigo="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["codigo"])' < "$cuerpo")"
if [ -z "$codigo" ]; then
  echo "Error: la respuesta del Worker no trae código." >&2
  exit 1
fi

security add-generic-password -U -s chasep-reportes -a alta -w "$codigo"
echo "Código de alta: $codigo (vence en 15 min)"
