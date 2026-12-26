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
import time
from pathlib import Path
from typing import Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import ciclo as _ciclo  # noqa: E402
import historico  # noqa: E402
import corte  # noqa: E402
import portal  # noqa: E402
import recordatorio  # noqa: E402
import recordatorios_icloud  # noqa: E402
import correo_icloud  # noqa: E402
from cliente import ClienteAPI, leer_token  # noqa: E402
from constantes import API_BASE, CICLO_S, ESTADO_DB, SYNC_LOG  # noqa: E402
from estado import Estado  # noqa: E402
from tipos import VIGILADAS  # noqa: E402

log = logging.getLogger("chasep")
ESPERA_TOKEN_S = 60
TRAMO_S = 0.5   # cada cuánto el bucle revisa la bandera de cierre


class Bandera:
    """La bandera de cierre. `set()` solo asigna un booleano: no toma candados, así que es seguro llamarlo desde
    un manejador de señal (un `threading.Event` toma uno y puede bloquearse si la señal llega en ese momento).
    Quien espera lo hace en tramos cortos (`wait`) y la revisa entre uno y otro."""

    def __init__(self):
        self._puesta = False

    def set(self) -> None:
        self._puesta = True

    def is_set(self) -> bool:
        return self._puesta

    def dormir(self, segundos: float) -> None:
        time.sleep(segundos)

    def wait(self, segundos: float) -> bool:
        """Espera hasta `segundos` o hasta que se levante la bandera; devuelve si está levantada."""
        restante = segundos
        while restante > 0 and not self._puesta:
            tramo = min(TRAMO_S, restante)
            self.dormir(tramo)
            restante -= tramo
        return self._puesta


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


def esperar_token(parar, leer=leer_token, pausa: float = ESPERA_TOKEN_S):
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


def esperar(parar, pausa: float, orden=None, cada: float = portal.ORDEN_S) -> bool:
    """La pausa entre dos ciclos. Con `orden`, la reparte en tramos de `cada` s y la llama antes de cada tramo:
    así la orden de "abrir el portal" se atiende en segundos sin escanear las carpetas más seguido. Devuelve
    True si se pidió parar. Una falla de `orden` se registra y la pausa sigue."""
    if orden is None:
        return parar.wait(pausa)
    restante = pausa
    while True:
        try:
            orden()
        except Exception as error:
            log.error("ERROR portal: %s", error, exc_info=True)
        tramo = min(cada, restante)
        if parar.wait(tramo):
            return True
        restante -= tramo
        if restante <= 0:
            return False


def bucle(estado: Estado, cliente: ClienteAPI, carpetas, parar, pausa: float = CICLO_S,
          reloj=time.time, orden=None) -> None:
    """Un ciclo y luego `pausa` s, hasta que `parar` se active. Una excepción se registra (con su traceback) y
    el bucle sigue; la misma falla repetida no vuelve a llenar el registro mientras no cambie."""
    sin_importacion, ultima = False, None
    proximo_historico = 0.0
    while True:
        try:
            if estado.marca("importacion_hecha") is None:
                if not sin_importacion:
                    log.info("FALTA LA IMPORTACIÓN: no se envía nada hasta que termine (importar.py)")
                sin_importacion = True
            else:
                sin_importacion = False
                _ciclo.ciclo(carpetas, estado, cliente, reloj(), parar.is_set)
                # Histórico de los comparativos: una vez por hora, solo lo que cambió (no detiene las tarjetas).
                if reloj() >= proximo_historico:
                    proximo_historico = reloj() + historico.CADA_S
                    historico.revisar(cliente)
                    corte.revisar_sesion(cliente, estado)  # una vez al día: la sesión de Claude de esta Mac
            ultima = None
        except Exception as error:
            este = "%s: %s" % (type(error).__name__, error)
            if este != ultima:
                log.error("ERROR ciclo: %s", error, exc_info=True)
                ultima = este
        if esperar(parar, pausa, orden):
            return


def abrir_estado(parar, ruta, pausa: Optional[float] = None):
    """El estado SQLite, reintentando cada `pausa` s si no abre (disco lleno, permisos, archivo dañado…); None
    si se pidió parar antes. La falla se registra con su traceback, una vez mientras no cambie."""
    ultimo = None
    while not parar.is_set():
        try:
            return Estado(ruta)
        except Exception as error:
            if str(error) != ultimo:
                log.exception("ERROR estado: %s", error)
                ultimo = str(error)
            parar.wait(ESPERA_TOKEN_S if pausa is None else pausa)
    return None


def _ordenes(cliente, estado) -> None:
    """Lo que se revisa en cada vuelta: la orden del portal, los recordatorios por crear, los de iCloud (leer y palomear) y el
    correo de iCloud desde Mail."""
    portal.revisar_orden(cliente, estado)
    if not recordatorios_icloud.en_pausa(time.monotonic()) and recordatorio.revisar(cliente):
        recordatorios_icloud.pedir_lectura()  # el nuevo sale en la app sin esperar 5 min
    recordatorios_icloud.revisar(cliente)
    correo_icloud.revisar(cliente)


def main() -> int:
    manejador = configurar_registro()
    parar = Bandera()
    for senal in (signal.SIGTERM, signal.SIGINT):
        signal.signal(senal, lambda *_: parar.set())  # solo levanta la bandera: el paso en curso termina solo
    try:
        log.info("INICIO watcher")
        token = esperar_token(parar)
        estado = abrir_estado(parar, ESTADO_DB) if token is not None else None
        if estado is not None:
            cliente = ClienteAPI(API_BASE, token)
            bucle(estado, cliente, VIGILADAS, parar, orden=lambda: _ordenes(cliente, estado))
    except KeyboardInterrupt:
        pass
    finally:
        log.info("FIN watcher")
        log.removeHandler(manejador)
        manejador.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
