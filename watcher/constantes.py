"""Constantes del watcher. Las variables de entorno solo sirven para el ensayo local."""
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

MX = ZoneInfo("America/Mexico_City")

API_PRODUCCION = "https://chasep-reportes.chasep13588.workers.dev"
API_BASE = os.environ.get("CHASEP_API", API_PRODUCCION)
USER_AGENT = "chasep-watcher/1.0"  # workers.dev bloquea el de Python (error 1010)

DESDE = datetime(2026, 11, 3, 0, 0, tzinfo=MX)   # inicio de la importación
CORTE = datetime(2026, 12, 3, 9, 9, tzinfo=MX)   # corte de "ya enviado"

DIAS_FECHA_NOMBRE = 2   # en vivo, la fecha del nombre cuenta si es de hasta 2 días antes de la llegada

ESTABILIDAD_S = 10
VENTANA_GRUPO_S = 600
ESPERA_SIN_GRUPO_S = 60
GRACIA_META_S = 30
ESPERA_ENVIO_S = 30   # en vivo, la tarjeta se manda 30 s después de su último cambio (la importación no espera)
CICLO_S = 15

RAIZ = Path(os.environ.get("CHASEP_RAIZ") or (Path.home() / "chasep-app")).expanduser()
ESTADO_DB = RAIZ / "estado/watcher.sqlite3"
SYNC_LOG = RAIZ / "sync.log"
