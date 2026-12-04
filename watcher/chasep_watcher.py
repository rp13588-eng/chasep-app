"""Punto de entrada del watcher (launchd: com.chasep.reportes.watcher).

Registra en `sync.log` (5 MB × 3), espera el token del Llavero, se niega a correr sin la importación y corre un
ciclo cada `CICLO_S` segundos. Con SIGTERM o Ctrl-C termina el paso en curso y sale con código 0.
No imprime nada: lo que haya que ver está en sync.log; el token no aparece en ningún lado.
"""
from __future__ import annotations

import logging
import logging.handlers
import signal
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ciclo as _ciclo  # noqa: E402
from cliente import ClienteAPI, leer_token  # noqa: E402
from constantes import API_BASE, CICLO_S, ESTADO_DB, SYNC_LOG  # noqa: E402
from estado import Estado  # noqa: E402
from tipos import CARPETAS  # noqa: E402

log = logging.getLogger("chasep")
ESPERA_TOKEN_S = 60


def configurar_registro(ruta=SYNC_LOG) -> logging.Handler:
    """sync.log con rotación de 5 MB y 3 copias, una línea por evento: `<fecha> <mensaje>`."""
    Path(ruta).parent.mkdir(parents=True, exist_ok=True)
    manejador = logging.handlers.RotatingFileHandler(str(ruta), maxBytes=5 * 1024 * 1024, backupCount=3,
                                                     encoding="utf-8")
    manejador.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
    log.addHandler(manejador)
    log.setLevel(logging.INFO)
    log.propagate = False
    return manejador


def esperar_token(parar: threading.Event, leer=leer_token, pausa: float = ESPERA_TOKEN_S):
    """El token, reintentando cada `pausa` s; None si se pidió parar antes. La falla se registra una vez."""
    ultimo = None
    while not parar.is_set():
        try:
            return leer()
        except Exception as error:  # el Llavero bloqueado, o aún sin el token
            if str(error) != ultimo:
                log.error("ERROR token: %s", error)
                ultimo = str(error)
            parar.wait(pausa)
    return None


def bucle(estado: Estado, cliente: ClienteAPI, carpetas, parar: threading.Event, pausa: float = CICLO_S,
          reloj=time.time) -> None:
    """Un ciclo y luego `pausa` s, hasta que `parar` se active. Una excepción se registra (con su traceback) y
    el bucle sigue; la misma falla repetida no vuelve a llenar el registro mientras no cambie."""
    sin_importacion, ultima = False, None
    while True:
        try:
            if estado.marca("importacion_hecha") is None:
                if not sin_importacion:
                    log.info("FALTA LA IMPORTACIÓN: no se envía nada hasta que termine (importar.py)")
                sin_importacion = True
            else:
                sin_importacion = False
                _ciclo.ciclo(carpetas, estado, cliente, reloj(), parar.is_set)
            ultima = None
        except Exception as error:
            este = "%s: %s" % (type(error).__name__, error)
            if este != ultima:
                log.error("ERROR ciclo: %s", error, exc_info=True)
                ultima = este
        if parar.wait(pausa):
            return


def main() -> int:
    manejador = configurar_registro()
    parar = threading.Event()
    for senal in (signal.SIGTERM, signal.SIGINT):
        signal.signal(senal, lambda *_: parar.set())  # solo avisa: el paso en curso termina solo
    try:
        log.info("INICIO watcher")
        token = esperar_token(parar)
        if token is not None:
            bucle(Estado(ESTADO_DB), ClienteAPI(API_BASE, token), CARPETAS, parar)
    except KeyboardInterrupt:
        pass
    finally:
        log.info("FIN watcher")
        log.removeHandler(manejador)
        manejador.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
