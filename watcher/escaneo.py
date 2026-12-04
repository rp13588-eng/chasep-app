"""Escaneo de las carpetas vigiladas: qué archivos son nuevos y ya están estables.

Es el único lugar que recorre carpetas (`recorrer`); lo demás trabaja con lo que devuelve.
"""
from __future__ import annotations

import hashlib
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Iterator, List

from constantes import DESDE, ESTABILIDAD_S
from estado import Archivo, Estado, nfc
from tipos import Carpeta, es_meta, ignorar

log = logging.getLogger("chasep")

MODOS = ("vivo", "importacion")


@dataclass(frozen=True)
class Listo:
    ruta: Path
    carpeta: Carpeta
    tamano: int
    mtime: float
    tiempo: float


def recorrer(carpeta: Carpeta) -> Iterator[Path]:
    """Los archivos no ignorados de la carpeta, entrando solo a las subcarpetas que admite. Rutas en NFC."""
    pendientes = [(Path(nfc(carpeta.ruta)), True)]
    while pendientes:
        directorio, es_raiz = pendientes.pop()
        try:
            with os.scandir(directorio) as it:
                entradas = sorted(it, key=lambda e: e.name)
        except OSError:
            continue  # la carpeta no existe (Quincenas, Compras) o no se puede leer
        for e in entradas:
            nombre = nfc(e.name)
            if ignorar(nombre):
                continue
            if e.is_dir(follow_symlinks=False):
                if carpeta.subcarpetas == ("*",) or (es_raiz and nombre in (carpeta.subcarpetas or ())):
                    pendientes.append((directorio / nombre, False))
            elif e.is_file():
                yield directorio / nombre


def _admitido(nombre: str, carpeta: Carpeta) -> bool:
    return es_meta(nombre) or ("." in nombre and nombre.rsplit(".", 1)[1].lower() in carpeta.extensiones)


def escanear(carpetas: List[Carpeta], estado: Estado, ahora: float, modo: str = "vivo") -> List[Listo]:
    """Los archivos que llevan `ESTABILIDAD_S` sin cambiar de tamaño ni de mtime y que aún no se procesan.

    Registra en el estado todo lo que ve: lo nuevo queda `esperando` hasta que alguien lo procesa; lo que la
    carpeta no admite y, en importación, lo anterior a `DESDE` quedan `ignorado` (la línea base).
    """
    if modo not in MODOS:
        raise ValueError("modo de escaneo desconocido: %r" % modo)
    desde = DESDE.timestamp()
    listos = []
    for carpeta in carpetas:
        for ruta in recorrer(carpeta):
            try:
                st = ruta.stat()
            except OSError:
                continue  # se borró entre el recorrido y el stat
            # Una copia de Finder conserva el mtime de origen; su ctime es la hora en que llegó.
            tiempo = st.st_mtime if modo == "importacion" else max(st.st_mtime, st.st_ctime)
            previo = estado.archivo(ruta)
            if previo is not None and (previo.tamano, previo.mtime) == (st.st_size, st.st_mtime):
                if previo.situacion == "esperando" and ahora - previo.visto_desde >= ESTABILIDAD_S:
                    listos.append(Listo(ruta, carpeta, st.st_size, st.st_mtime, tiempo))
                continue
            # Nuevo o cambiado. Cualquier escritura (o utime, o chmod) mueve el ctime, así que el
            # archivo no ha cambiado desde su ctime: lo que lleva 10 s quieto sale en esta pasada.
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
                listos.append(Listo(ruta, carpeta, st.st_size, st.st_mtime, tiempo))
    listos.sort(key=lambda l: (l.tiempo, str(l.ruta)))
    return listos


def sha256_de(ruta) -> str:
    h = hashlib.sha256()
    with open(ruta, "rb") as f:
        for bloque in iter(lambda: f.read(1 << 20), b""):
            h.update(bloque)
    return h.hexdigest()
