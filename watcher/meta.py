"""`<envío>.meta.json`: lectura, validación contra el contrato de PLAN.md y archivos reservados."""
from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional

from constantes import MX
from escaneo import recorrer
from tipos import Carpeta, es_meta

_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")  # el mismo que valida POST /ingest
MAX_ARCHIVOS = 60
MAX_TITULO = 200


class MetaInvalido(ValueError):
    """El meta no cuadra con el contrato; el mensaje dice por qué."""


@dataclass(frozen=True)
class Meta:
    id: str
    tipo: str
    titulo: str
    fecha: datetime                     # con zona, en CDMX
    archivos: tuple                     # nombres en NFC, en la carpeta del meta
    destinos: Optional[tuple] = None    # None = los del tipo
    pie: Optional[str] = None           # None = caption.txt o la plantilla del tipo
    texto_extra: Optional[str] = None
    link: Optional[str] = None
    kpi: Optional[str] = None
    confirmacion: bool = False


def _fecha(valor) -> datetime:
    if not isinstance(valor, str):
        raise MetaInvalido("fecha inválida")
    try:
        # Python 3.9 no entiende la "Z" final.
        f = datetime.fromisoformat(valor[:-1] + "+00:00" if valor.endswith("Z") else valor)
    except ValueError:
        raise MetaInvalido("fecha inválida: %r" % valor) from None
    return f.replace(tzinfo=MX) if f.tzinfo is None else f.astimezone(MX)


def _archivos(valor) -> tuple:
    if not isinstance(valor, list) or len(valor) > MAX_ARCHIVOS:
        raise MetaInvalido("archivos inválido")
    nombres = []
    for n in valor:
        if not isinstance(n, str) or n in ("", ".", "..") or "/" in n or "\\" in n or "\x00" in n:
            raise MetaInvalido("archivo inválido: %r" % (n,))
        nombres.append(unicodedata.normalize("NFC", n))
    if len(set(nombres)) != len(nombres):
        raise MetaInvalido("archivos repetidos")
    return tuple(nombres)


def _destinos(valor) -> Optional[tuple]:
    if valor is None:
        return None
    if not isinstance(valor, list) or not all(isinstance(d, str) and d.strip() for d in valor):
        raise MetaInvalido("destinos inválido")
    return tuple(valor) or None


def _texto_opcional(d: dict, campo: str) -> Optional[str]:
    valor = d.get(campo)
    if valor is not None and not isinstance(valor, str):
        raise MetaInvalido("%s inválido" % campo)
    return valor


def leer_meta(ruta) -> Meta:
    """Lee y valida un meta. Obligatorios: id, tipo, titulo, fecha y archivos ([] = solo texto)."""
    try:
        d = json.loads(Path(ruta).read_bytes().decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError):
        raise MetaInvalido("no es JSON válido") from None
    if not isinstance(d, dict):
        raise MetaInvalido("no es un objeto JSON")
    if not isinstance(d.get("id"), str) or not _ID.fullmatch(d["id"]):
        raise MetaInvalido("id inválido")
    if not isinstance(d.get("tipo"), str) or not d["tipo"].strip():
        raise MetaInvalido("tipo inválido")
    titulo = d.get("titulo")
    if not isinstance(titulo, str) or not titulo.strip() or len(titulo) > MAX_TITULO:
        raise MetaInvalido("titulo inválido")
    if "archivos" not in d:
        raise MetaInvalido("faltan los archivos")
    confirmacion = d.get("confirmacion", False)
    if confirmacion is None:
        confirmacion = False
    if not isinstance(confirmacion, bool):
        raise MetaInvalido("confirmacion inválido")
    return Meta(
        id=d["id"], tipo=d["tipo"], titulo=titulo, fecha=_fecha(d.get("fecha")), archivos=_archivos(d["archivos"]),
        destinos=_destinos(d.get("destinos")), pie=_texto_opcional(d, "pie"),
        texto_extra=_texto_opcional(d, "texto_extra"), link=_texto_opcional(d, "link"), kpi=_texto_opcional(d, "kpi"),
        confirmacion=confirmacion,
    )


def reservados(carpetas: List[Carpeta]) -> Dict[Path, List[Path]]:
    """Cada archivo que nombra algún meta válido de las carpetas, con las rutas de los metas que lo nombran.

    Un archivo que esté aquí no se agrupa suelto: lo toma su meta (`asignar_reservado`).
    """
    nombrados: Dict[Path, List[Path]] = {}
    for carpeta in carpetas:
        for ruta in recorrer(carpeta):
            if not es_meta(ruta.name):
                continue
            try:
                meta = leer_meta(ruta)
            except (MetaInvalido, OSError):
                continue
            for n in meta.archivos:
                nombrados.setdefault(ruta.parent / n, []).append(ruta)
    return nombrados
