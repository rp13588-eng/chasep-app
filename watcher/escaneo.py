"""Escaneo de las carpetas vigiladas: qué archivos son nuevos y ya están estables.

Es el único lugar que recorre carpetas (`recorrer`); lo demás trabaja con lo que devuelve. También lleva la
cuenta de lo que no se pudo leer, para que cada falla quede en el registro una sola vez (`error_una_vez`).
"""
from __future__ import annotations

import hashlib
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator, List, Optional, Set, Tuple

from constantes import DESDE, ESTABILIDAD_S
from estado import Archivo, Estado, nfc
from tipos import Carpeta, es_meta, ignorar

log = logging.getLogger("chasep")

MODOS = ("vivo", "importacion")

# Lo que no se pudo leer y ya quedó registrado, como (qué, ruta): mientras siga así, la línea no se repite en
# cada ciclo. Vive en la memoria del proceso: si el watcher reinicia, se vuelve a registrar una vez.
_errores: Set[Tuple[str, str]] = set()


def error_una_vez(que: str, ruta, plantilla: str, *args, error: Optional[BaseException] = None) -> None:
    """Registra la línea `ERROR …` la primera vez que `que` falla con esa ruta; las demás veces calla.

    Si `error` es un FileNotFoundError, el archivo desapareció: la línea sale, pero no se recuerda, para que
    otro archivo que aparezca después en esa misma ruta y también falle tenga su propia línea.
    """
    if isinstance(error, FileNotFoundError):
        log.error(plantilla, *args)
        _errores.discard((que, nfc(ruta)))
        return
    clave = (que, nfc(ruta))
    if clave not in _errores:
        _errores.add(clave)
        log.error(plantilla, *args)


def ya_no_falla(que: str, ruta) -> None:
    """Ya se pudo: si vuelve a fallar, se registra otra vez."""
    _errores.discard((que, nfc(ruta)))


def olvidar_errores() -> None:
    """Para las pruebas: cada una empieza como un proceso nuevo."""
    _errores.clear()


@dataclass(frozen=True)
class Listo:
    ruta: Path
    carpeta: Carpeta
    tamano: int
    mtime: float
    tiempo: float
    modo: str  # el del escaneo que lo devolvió: en "vivo", `tiempo` es la hora de llegada


def recorrer(carpeta: Carpeta) -> Iterator[Path]:
    """Los archivos no ignorados de la carpeta, entrando solo a las subcarpetas que admite. Rutas en NFC.

    Una carpeta que no existe se salta en silencio; una que existe y no se puede leer se salta y se registra
    una vez (`ERROR carpeta ilegible <ruta>: <error>`).
    """
    pendientes = [(Path(nfc(carpeta.ruta)), True)]
    while pendientes:
        directorio, es_raiz = pendientes.pop()
        try:
            with os.scandir(directorio) as it:
                entradas = sorted(it, key=lambda e: e.name)
        except FileNotFoundError:
            continue  # la carpeta no existe (Quincenas, Compras): no hay nada que registrar
        except OSError as error:  # existe, pero no se puede leer: p. ej., launchd sin permiso sobre ella
            error_una_vez("carpeta", directorio, "ERROR carpeta ilegible %s: %s", directorio, error.strerror or error)
            continue
        ya_no_falla("carpeta", directorio)
        for e in entradas:
            nombre = nfc(e.name)
            if ignorar(nombre):
                continue
            try:  # un enlace en lazo o a una carpeta ilegible hace que is_file() falle: se salta solo esa entrada
                es_directorio = e.is_dir(follow_symlinks=False)
                es_archivo = not es_directorio and e.is_file()
            except FileNotFoundError:
                continue  # se borró entre el listado y la revisión
            except OSError as error:
                error_una_vez("entrada", directorio / nombre, "ERROR %s: %s", nombre, error.strerror or error)
                continue
            ya_no_falla("entrada", directorio / nombre)
            if es_directorio:
                if carpeta.subcarpetas == ("*",) or (es_raiz and nombre in (carpeta.subcarpetas or ())):
                    pendientes.append((directorio / nombre, False))
            elif es_archivo:
                yield directorio / nombre


def _admitido(nombre: str, carpeta: Carpeta) -> bool:
    return es_meta(nombre) or ("." in nombre and nombre.rsplit(".", 1)[1].lower() in carpeta.extensiones)


def escanear(carpetas: List[Carpeta], estado: Estado, ahora: float, modo: str = "vivo") -> List[Listo]:
    """Los archivos que llevan `ESTABILIDAD_S` sin cambiar de tamaño ni de mtime y que aún no se procesan.

    Registra en el estado todo lo que ve: lo nuevo queda `esperando` hasta que alguien lo procesa; lo que la
    carpeta no admite y, en importación, lo anterior a `DESDE` quedan `ignorado` (la línea base).
    El `tiempo` de un archivo se fija cuando se ve nuevo o cambiado, y nunca queda después de `ahora`.
    """
    if modo not in MODOS:
        raise ValueError("modo de escaneo desconocido: %r" % modo)
    desde = DESDE.timestamp()
    listos = []
    for carpeta in carpetas:
        for ruta in recorrer(carpeta):
            try:
                st = ruta.stat()
            except FileNotFoundError:
                continue  # se borró entre el recorrido y el stat
            except OSError as error:  # la carpeta se puede listar, pero sus archivos no se pueden abrir
                error_una_vez("abrir", ruta, "ERROR %s: %s", ruta.name, error.strerror or error)
                continue
            ya_no_falla("abrir", ruta)
            previo = estado.archivo(ruta)
            if previo is not None and (previo.tamano, previo.mtime) == (st.st_size, st.st_mtime):
                if previo.situacion == "esperando" and ahora - previo.visto_desde >= ESTABILIDAD_S:
                    # Con el `tiempo` de cuando se vio así: si se recalculara en cada pasada, el de un mtime
                    # en el futuro sería siempre `ahora` y nunca se cumplirían las esperas.
                    listos.append(Listo(ruta, carpeta, st.st_size, st.st_mtime, previo.tiempo, modo))
                continue
            # Nuevo o cambiado. Una copia de Finder conserva el mtime de origen; su ctime es la hora en que
            # llegó. Un mtime en el futuro (el reloj de otra máquina) cuenta como ahora.
            tiempo = min(st.st_mtime if modo == "importacion" else max(st.st_mtime, st.st_ctime), ahora)
            # Cualquier escritura (o utime, o chmod) mueve el ctime, así que el archivo no ha cambiado
            # desde su ctime: lo que lleva 10 s quieto sale en esta pasada.
            visto_desde = min(ahora, st.st_ctime)
            if not _admitido(ruta.name, carpeta):
                situacion = "ignorado"
                log.info("IGNORADO %s (extensión no admitida)", ruta.name)
            elif modo == "importacion" and st.st_mtime < desde:
                situacion = "ignorado"
                log.info("IGNORADO %s (antes de DESDE)", ruta.name)
            else:
                situacion = "esperando"
                log.info("VISTO %s %s", carpeta.clave, ruta.relative_to(nfc(carpeta.ruta)))
            estado.guardar_archivo(Archivo(str(ruta), carpeta.clave, st.st_size, st.st_mtime, tiempo,
                                           visto_desde, None, None, situacion))
            if situacion == "esperando" and ahora - visto_desde >= ESTABILIDAD_S:
                listos.append(Listo(ruta, carpeta, st.st_size, st.st_mtime, tiempo, modo))
    listos.sort(key=lambda l: (l.tiempo, str(l.ruta)))
    return listos


def sha256_de(ruta) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()
