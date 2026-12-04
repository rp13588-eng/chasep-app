#!/bin/bash
# Pide al Worker un código de alta de un solo uso (vence en 15 min) para registrar un equipo nuevo.
# El token de ingesta y el código son credenciales: viajan solo por tuberías y variables del shell
# (printf es builtin), nunca por argv de otro proceso ni por archivos.
set -euo pipefail

URL="https://chasep-reportes.chasep13588.workers.dev/auth/alta-codigo"

if ! security find-generic-password -s chasep-reportes -a ingest -w >/dev/null 2>&1; then
  echo "Error: no encontré el token de ingesta en el Llavero (servicio chasep-reportes, cuenta ingest)." >&2
  exit 1
fi

# El cuerpo y el código HTTP llegan juntos: el código HTTP es la última línea.
respuesta="$(security find-generic-password -s chasep-reportes -a ingest -w \
  | sed 's/^/Authorization: Bearer /' \
  | curl -sS -X POST -A chasep-alta/1.0 -H @- -w '\n%{http_code}' "$URL")" || {
  echo "Error: no pude conectar con el Worker." >&2
  exit 1
}
estado="${respuesta##*$'\n'}"
cuerpo="${respuesta%$'\n'*}"

if [ "$estado" != "200" ]; then
  echo "Error: el Worker respondió HTTP $estado al pedir el código de alta." >&2
  [ "$estado" = "401" ] && echo "El token del Llavero no coincide con el del Worker." >&2
  exit 1
fi

codigo="$(printf '%s' "$cuerpo" | python3 -c '
import json, re, sys
try:
    c = json.load(sys.stdin)["codigo"]
    assert isinstance(c, str) and re.fullmatch(r"[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}", c)
    print(c)
except Exception:
    sys.exit(1)
')" || {
  echo "Error: la respuesta del Worker no trae un código de alta válido (formato XXXX-XXXX)." >&2
  exit 1
}

# security -i lee el comando por stdin: el código no aparece en el argv de ningún proceso.
printf 'add-generic-password -U -s chasep-reportes -a alta -w %s\n' "$codigo" | security -i >/dev/null || true
guardado="$(security find-generic-password -s chasep-reportes -a alta -w 2>/dev/null || true)"
if [ "$guardado" != "$codigo" ]; then
  echo "Error: no pude guardar el código de alta en el Llavero." >&2
  exit 1
fi

echo "Código de alta: $codigo (vence en 15 min)"
