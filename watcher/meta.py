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
MAX_TITULO = 200  # en unidades UTF-16, como String.length en el Worker
MAX_LINK_BOTON = 40  # el mismo tope que valida POST /ingest
MAX_ACCIONES = 30  # igual que el Worker (validar-ingest.ts)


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
    link_boton: Optional[str] = None     # texto del botón del link ("Ver grabación"); None = "Abrir dashboard"
    kpi: Optional[str] = None
    confirmacion: bool = False
    # Acciones Plaud (migración 0020): la lista del meta en JSON, tal cual; None = no viene. El Worker la valida.
    acciones_json: Optional[str] = None


def _fecha(valor) -> datetime:
    if not isinstance(valor, str):
        raise MetaInvalido("fecha inválida")
    try:
        # Python 3.9 no entiende la "Z" final.
        f = datetime.fromisoformat(valor[:-1] + "+00:00" if valor.endswith("Z") else valor)
        return f.replace(tzinfo=MX) if f.tzinfo is None else f.astimezone(MX)
    except (ValueError, OverflowError):  # OverflowError: en CDMX cae antes del año 1 o después del 9999
        raise MetaInvalido("fecha inválida: %r" % valor) from None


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
    """Lee y valida un meta. Obligatorios: id, tipo, titulo, fecha y archivos ([] = solo texto).

    Si no se puede leer (se borró, no tiene permiso, falla el disco), sale el OSError tal cual: el meta no es
    inválido y se reintenta. Cualquier falla del contenido es `MetaInvalido`: un meta raro nunca rompe el ciclo.
    """
    crudo = Path(ruta).read_bytes()
    try:
        return _validar(crudo)
    except MetaInvalido:
        raise
    except Exception as e:  # lo que no se previó también es un meta que no cuadra
        raise MetaInvalido("%s: %s" % (type(e).__name__, e)) from None


def _validar(crudo: bytes) -> Meta:
    try:
        d = json.loads(crudo.decode("utf-8-sig"))
    except (ValueError, RecursionError):  # ValueError incluye UnicodeDecodeError; RecursionError: JSON muy anidado
        raise MetaInvalido("no es JSON válido") from None
    try:
        json.dumps(d, ensure_ascii=False).encode("utf-8")
    except UnicodeEncodeError:  # un "\ud800" suelto: ni SQLite ni el disco lo aceptan
        raise MetaInvalido("texto con UTF-16 suelto") from None
    if not isinstance(d, dict):
        raise MetaInvalido("no es un objeto JSON")
    if not isinstance(d.get("id"), str) or not _ID.fullmatch(d["id"]):
        raise MetaInvalido("id inválido")
    if not isinstance(d.get("tipo"), str) or not d["tipo"].strip():
        raise MetaInvalido("tipo inválido")
    titulo = d.get("titulo")
    if (not isinstance(titulo, str) or not titulo.strip()
            or len(titulo.encode("utf-16-le", "surrogatepass")) // 2 > MAX_TITULO):  # "📊" cuenta 2
        raise MetaInvalido("titulo inválido")
    if "archivos" not in d:
        raise MetaInvalido("faltan los archivos")
    link_boton = _texto_opcional(d, "link_boton")
    if link_boton is not None:
        link_boton = link_boton.strip() or None  # en blanco = no viene
    if link_boton is not None and len(link_boton.encode("utf-16-le", "surrogatepass")) // 2 > MAX_LINK_BOTON:
        raise MetaInvalido("link_boton inválido: más de %d caracteres" % MAX_LINK_BOTON)
    confirmacion = d.get("confirmacion", False)
    if confirmacion is None:
        confirmacion = False
    if not isinstance(confirmacion, bool):
        raise MetaInvalido("confirmacion inválido")
    acciones = d.get("acciones")
    if acciones is not None and (not isinstance(acciones, list) or len(acciones) > MAX_ACCIONES
                                 or not all(isinstance(a, dict) for a in acciones)):
        raise MetaInvalido("acciones inválido")
    return Meta(
        id=d["id"], tipo=d["tipo"], titulo=titulo, fecha=_fecha(d.get("fecha")), archivos=_archivos(d["archivos"]),
        destinos=_destinos(d.get("destinos")), pie=_texto_opcional(d, "pie"),
        texto_extra=_texto_opcional(d, "texto_extra"), link=_texto_opcional(d, "link"), kpi=_texto_opcional(d, "kpi"),
        link_boton=link_boton, confirmacion=confirmacion,
        acciones_json=None if acciones is None else json.dumps(acciones, ensure_ascii=False),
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
            except (MetaInvalido, OSError):  # inválido o ilegible: se salta ese y se sigue con los demás
                continue
            for n in meta.archivos:
                nombrados.setdefault(ruta.parent / n, []).append(ruta)
    return nombrados
