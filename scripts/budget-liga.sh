#!/bin/bash
# Genera la liga de un budget de líderes (damaro, henkem, forza-matte, forza-fabel o ensayo) y la imprime.
# La liga ES la clave del líder: la corre Alejandro en su pestaña Terminal y la manda él por WhatsApp.
# Una liga nueva deja sin efecto la anterior de ese budget. Usa el token de ingesta del Llavero.
# Uso: scripts/budget-liga.sh <budget>
set -euo pipefail
id="${1:-}"
case "$id" in damaro|henkem|forza-matte|forza-fabel|ensayo) ;; *) echo "Uso: scripts/budget-liga.sh damaro|henkem|forza-matte|forza-fabel|ensayo" >&2; exit 2 ;; esac
token="$(security find-generic-password -s chasep-reportes -a ingest -w)"
respuesta="$(curl -fsS --max-time 20 -X POST -H "Authorization: Bearer ${token}" "https://chasep-reportes.chasep13588.workers.dev/ingest/budget-liga/${id}")"
printf '%s' "$respuesta" | python3 -c 'import json,sys; print(json.load(sys.stdin)["liga"])'
