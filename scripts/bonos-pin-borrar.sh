#!/bin/bash
# Borra la contraseña de Mis bonos (si Alejandro la olvidó). La siguiente vez que abra Mis bonos, la app le pide crear
# una nueva. Lo corre Alejandro en su Terminal; no toca nada más.
set -euo pipefail
cd "$(dirname "$0")/../worker"
read -r -p "¿Borrar la contraseña de Mis bonos? (escribe si) " r
[ "$r" = "si" ] || { echo "No se borró nada."; exit 0; }
npx wrangler d1 execute chasep-reportes --remote --command "DELETE FROM config WHERE clave = 'bonos_pin'"
echo "Listo: al abrir Mis bonos, la app te pedirá crear una contraseña nueva."
