"""El ciclo del watcher: escanear, agrupar y enviar. También el armado del envío (`payload`) y la cola de
pendientes (`enviar_pendientes`), que reutiliza la importación de 30 días (6.1).

Una tarjeta se envía así: se sube cada archivo que el Worker no tiene (HEAD, y PUT con el SHA verificado), se
sube su miniatura, y entonces se manda `POST /ingest`. Si falla, la tarjeta sigue en `pendientes` con su
siguiente intento: lo ya subido no se vuelve a subir, porque HEAD dice que existe. Un archivo malo nunca
detiene el ciclo: se registra una vez (`ERROR <archivo>: …`) y se reintenta en cada ciclo sin repetir la línea.
"""
from __future__ import annotations

import hashlib
import logging
import re
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

from agrupar import asignar, asignar_meta, asignar_reservado, asignar_texto, leer_texto
from cliente import ClienteAPI, ErrorFaltan, ErrorPermanente, ErrorRed
from constantes import MX
from escaneo import error_una_vez, escanear, sha256_de, ya_no_falla
from estado import Estado, Miembro, Pendiente
from meta import reservados
from miniaturas import miniatura
import portal
from tipos import clasificar, es_meta, rol_texto

log = logging.getLogger("chasep")

ESPERA_RED_BASE_S = 15
ESPERA_RED_MAX_S = 900
ESPERA_PERMANENTE_S = 3600
MAX_BYTES = 50 * 1024 * 1024          # el Worker rechaza más (413)
MAX_TITULO = 200                      # unidades UTF-16: el Worker responde 400 a un título más largo
_COPIAS_MINIATURA = 32                # miniaturas recordadas, para no volver a correr sips en cada reintento

# SHA del archivo de origen → (SHA de la miniatura, sus bytes). Solo éxitos; vive en la memoria del proceso.
_miniaturas: Dict[str, Tuple[str, bytes]] = {}


# ---------- el envío de una tarjeta ----------

def _grupo(mime: str) -> int:
    return 0 if mime.startswith("image/") else 1 if mime == "application/pdf" else 2 if mime == "text/html" else \
        3 if mime == "text/plain" else 4


def _natural(nombre: str):
    """Orden natural: "2 x" antes que "10 x"."""
    return [(0, int(t), "") if t.isdigit() else (1, 0, t) for t in re.split(r"(\d+)", nombre.casefold()) if t]


def _ordenar(miembros: List[Miembro]) -> List[Miembro]:
    """Imágenes, PDF, HTML y texto; dentro de cada grupo, orden natural por nombre."""
    return sorted(miembros, key=lambda m: (_grupo(m.mime), _natural(m.nombre), m.nombre))


def _iso(t: float) -> str:
    return datetime.fromtimestamp(t, MX).isoformat(timespec="seconds")


def recortar_utf16(texto: str, maximo: int) -> str:
    """`texto` con a lo más `maximo` unidades UTF-16 (las que cuenta el Worker), sin partir un par sustituto."""
    unidades = 0
    for i, ch in enumerate(texto):
        unidades += 2 if ord(ch) > 0xFFFF else 1
        if unidades > maximo:
            return texto[:i]
    return texto


def payload(card_id: str, estado: Estado, miniatura_sha: Optional[str] = None) -> dict:
    """El cuerpo de `POST /ingest` (`EntradaIngest`) de una tarjeta. `None` es "no viene" y el Worker lo trata
    como ausente: con `pie` en None usa la plantilla del tipo con `variables`."""
    t = estado.tarjeta(card_id)
    if t is None:
        raise KeyError("no hay tarjeta %s" % card_id)
    d = t.datos
    generado = _iso(t.primer_tiempo)
    destinos = d.get("destinos") or ([d["persona"]] if t.tipo == "invitaciones" and d.get("persona") else None)
    cuerpo = {
        "id": t.id, "tipo": t.tipo, "titulo": recortar_utf16(d.get("titulo") or t.id, MAX_TITULO),
        "fecha": d.get("fecha") or generado, "generado": generado,
        "archivos": [{"nombre": m.nombre, "sha256": m.sha256, "mime": m.mime, "bytes": m.bytes}
                     for m in _ordenar(estado.miembros(card_id))],
        "pie": d.get("pie"), "texto_extra": d.get("texto_extra"), "link": d.get("link"), "kpi": d.get("kpi"),
        "link_boton": d.get("link_boton"),
        "destinos": list(destinos) if destinos else None, "confirmacion": bool(d.get("confirmacion")),
        "variables": dict(d.get("variables") or {}), "reemplaza": list(d.get("reemplaza") or []),
    }
    if d.get("acciones") is not None:  # Acciones Plaud; el Worker 0020 las guarda, sin el campo no las toca
        cuerpo["acciones"] = list(d["acciones"])
    if miniatura_sha:
        cuerpo["miniatura"] = {"sha256": miniatura_sha}
    for campo in ("estado_inicial", "en_bandeja", "importado"):  # los pone la importación (6.1)
        if campo in d:
            cuerpo[campo] = d[campo]
    return cuerpo  # `archivos_meta` y lo demás interno de `datos` nunca sale


def _verificado(estado: Estado, m: Miembro) -> Optional[Tuple[str, bytes]]:
    """(ruta, contenido) de un archivo con el SHA del miembro: la ruta guardada o, si cambió o ya no está, otra
    que se haya visto con ese SHA. None si ninguna cuadra."""
    for ruta in [m.ruta] + [r for r in estado.rutas_con_sha(m.sha256) if r != m.ruta]:
        try:
            if Path(ruta).stat().st_size > MAX_BYTES:
                continue  # creció después de agruparse: ya no es el contenido del miembro
            datos = Path(ruta).read_bytes()
        except (FileNotFoundError, NotADirectoryError):
            continue  # ya no está en esa ruta: se busca otra
        except OSError as error:  # sin permiso, EIO…: pasajero, no prueba que el archivo cambió
            error_una_vez("envio", ruta, "ERROR %s: %s", Path(ruta).name, error.strerror or error, error=error)
            raise ErrorRed("no se pudo leer %s (%s)" % (Path(ruta).name, error.strerror or type(error).__name__)) from None
        ya_no_falla("envio", ruta)
        if hashlib.sha256(datos).hexdigest() == m.sha256:
            return ruta, datos
    return None


def _subir(cliente: ClienteAPI, sha: str, datos: bytes, mime: str) -> None:
    cliente.subir(sha, datos, mime)
    log.info("SUBIDO %s %d B", sha[:12], len(datos))


def _miniatura_de(estado: Estado, m: Miembro) -> Optional[Tuple[str, bytes]]:
    """(SHA, PNG) de la miniatura del miembro; None si no se puede (sin sips, archivo que cambió…)."""
    if m.sha256 in _miniaturas:
        return _miniaturas[m.sha256]
    try:
        hallado = _verificado(estado, m)
    except ErrorRed:  # la miniatura nunca bloquea el envío
        return None
    datos = miniatura(Path(hallado[0])) if hallado else None
    if datos is None:
        return None
    while len(_miniaturas) >= _COPIAS_MINIATURA:
        _miniaturas.pop(next(iter(_miniaturas)))
    _miniaturas[m.sha256] = (hashlib.sha256(datos).hexdigest(), datos)
    return _miniaturas[m.sha256]


def _enviar(estado: Estado, cliente: ClienteAPI, p: Pendiente) -> None:
    """Sube lo que falta y manda la tarjeta. Cualquier fallo sale como ErrorRed, ErrorPermanente u otra excepción;
    quien llama decide la espera."""
    card_id = p.card_id
    miembros = estado.miembros(card_id)
    conocidos = set()      # SHA que el Worker ya tiene: por HEAD o porque se subieron en este intento
    quitados = 0
    for m in miembros:
        if m.bytes > MAX_BYTES:  # el Worker lo rechazaría (413) y bloquearía la tarjeta: el archivo se deja fuera
            estado.quitar_miembro(m)
            a = estado.archivo(m.ruta)
            if a is not None:
                estado.guardar_archivo(a._replace(card_id=None, situacion="ignorado"))
            quitados += 1
            log.info("IGNORADO %s (más de 50 MB)", m.nombre)
            continue
        if m.sha256 in conocidos:
            continue
        if cliente.existe(m.sha256):
            conocidos.add(m.sha256)
            continue
        hallado = _verificado(estado, m)
        if hallado is None:  # cambió o ya no está, y ninguna otra ruta tiene ese contenido
            estado.quitar_miembro(m)
            quitados += 1
            log.info("QUITADO %s de %s (el archivo cambió o ya no está)", m.nombre, card_id)
            continue
        _subir(cliente, m.sha256, hallado[1], m.mime)
        conocidos.add(m.sha256)
    miembros = _ordenar(estado.miembros(card_id))
    if quitados and not miembros:
        estado.terminar_pendiente(p)  # si llega un archivo nuevo, la tarjeta vuelve a quedar pendiente
        log.info("OMITIDA %s (se quedó sin archivos)", card_id)
        return

    # La miniatura: la primera imagen de la tarjeta y, si no hay, el primer PDF.
    bytes_de: Dict[str, bytes] = {}
    mini_sha = None
    origen = next((m for m in miembros if m.mime.startswith("image/")), None) or \
        next((m for m in miembros if m.mime == "application/pdf"), None)
    if origen is not None:
        mini = _miniatura_de(estado, origen)
        if mini is not None:
            mini_sha = mini[0]
            bytes_de[mini_sha] = mini[1]
            if not cliente.existe(mini_sha):
                _subir(cliente, mini_sha, mini[1], "image/png")

    cuerpo = payload(card_id, estado, mini_sha)
    # La tarjeta "Entrar al portal": primero Chrome al frente en el portal de esta Mac; luego sale el aviso.
    if cuerpo.get("tipo") == portal.TIPO_PORTAL and not cuerpo.get("importado"):
        portal.al_ver_tarjeta(estado, card_id)
    try:
        cliente.ingest(cuerpo)
    except ErrorFaltan as faltan:
        for sha in faltan.shas:  # el Worker no los tiene: se leen de nuevo y se verifican antes de subirlos
            if sha not in bytes_de:
                dueno = next((m for m in miembros if m.sha256 == sha), None)
                hallado = _verificado(estado, dueno) if dueno is not None else None
                if hallado is None:
                    raise ErrorRed("el Worker pide un archivo (%s) que ya no se puede leer" % sha[:12]) from None
                bytes_de[sha] = hallado[1]
            _subir(cliente, sha, bytes_de[sha], "image/png" if sha == mini_sha else
                   next((m.mime for m in miembros if m.sha256 == sha), "application/octet-stream"))
        try:
            cliente.ingest(cuerpo)  # una sola vez más en este intento
        except ErrorFaltan as otra:
            raise ErrorRed("el Worker sigue pidiendo %d archivos" % len(otra.shas)) from None
    estado.terminar_pendiente(p)
    log.info("ENVIADA %s (%d archivos)", card_id, len(cuerpo["archivos"]))


def _texto(error: BaseException) -> str:
    return getattr(error, "strerror", None) or ("%s: %s" % (type(error).__name__, error) if str(error)
                                                  else type(error).__name__)


def enviar_pendientes(estado: Estado, cliente: ClienteAPI, ahora: float,
                      detener: Optional[Callable[[], bool]] = None) -> int:
    """Manda las tarjetas pendientes que ya toca, la que lleva más tiempo esperando primero. Devuelve cuántas
    salieron.

    - `ErrorRed`: el siguiente intento es en min(15·2^intentos, 900) s, y la pasada termina (si no hay red, no
      tiene caso gastar un timeout por cada tarjeta; la que falló ya quedó atrás en la cola).
    - `ErrorPermanente` (400, 401, 413, 422): el siguiente intento es en 3600 s.
    - `detener()` verdadero (SIGTERM): no empieza otra tarjeta; la que está en curso termina.
    """
    enviadas = 0
    for p in estado.pendientes_vencidos(ahora):
        if detener is not None and detener():
            break
        if estado.tarjeta(p.card_id) is None:  # la reemplazó otra: ya no hay nada que mandar
            estado.terminar_pendiente(p)
            continue
        try:
            _enviar(estado, cliente, p)
            enviadas += 1
        except ErrorPermanente as error:
            estado.reprogramar_pendiente(p, p.intentos + 1, ahora + ESPERA_PERMANENTE_S, str(error))
            log.error("ERROR %s: %s", p.card_id, error)
        except ErrorRed as error:
            _reintentar(estado, p, ahora, str(error))
            break
        except Exception as error:  # un fallo que no se previó: no puede detener las demás tarjetas
            _reintentar(estado, p, ahora, _texto(error))
    return enviadas


def _reintentar(estado: Estado, p: Pendiente, ahora: float, error: str) -> None:
    espera = min(ESPERA_RED_BASE_S * 2 ** min(p.intentos, 10), ESPERA_RED_MAX_S)
    estado.reprogramar_pendiente(p, p.intentos + 1, ahora + espera, error)
    log.info("REINTENTO %s en %d s: %s", p.card_id, espera, error)


# ---------- el ciclo ----------

def _seguro(nombre_de: Path, paso: Callable[[], object]):
    """Corre el paso de un archivo. Si falla, la línea `ERROR <archivo>: <error>` sale una vez y el ciclo sigue
    con los demás; el archivo se reintenta en el siguiente ciclo, sin repetir la línea."""
    try:
        resultado = paso()
    except Exception as error:
        error_una_vez("ciclo", nombre_de, "ERROR %s: %s", nombre_de.name, _texto(error), error=error)
        return None
    ya_no_falla("ciclo", nombre_de)
    return resultado


def ciclo(carpetas, estado: Estado, cliente: ClienteAPI, ahora: float,
          detener: Optional[Callable[[], bool]] = None) -> None:
    """Escanea en modo "vivo"; agrupa (metas, luego archivos, luego textos) y manda lo pendiente.

    Sin la marca `importacion_hecha` no hace nada: la línea base de lo que ya existía la fija la importación.
    """
    if estado.marca("importacion_hecha") is None:
        return
    try:
        _agrupar(carpetas, estado, ahora)
    except Exception as error:  # que falle el escaneo no debe dejar sin enviar lo que ya estaba pendiente
        _falla_de_ciclo("escaneo", error)
    else:
        _fallas.pop("escaneo", None)
    try:
        enviar_pendientes(estado, cliente, ahora, detener)
    except Exception as error:
        _falla_de_ciclo("envio", error)
    else:
        _fallas.pop("envio", None)


_fallas: Dict[str, str] = {}   # la última falla de cada etapa: la misma, repetida ciclo tras ciclo, se registra una vez


def _falla_de_ciclo(etapa: str, error: BaseException) -> None:
    este = "%s: %s" % (type(error).__name__, error)
    if _fallas.get(etapa) != este:
        _fallas[etapa] = este
        log.error("ERROR ciclo: %s", error, exc_info=(type(error), error, error.__traceback__))


def _agrupar(carpetas, estado: Estado, ahora: float) -> None:
    agrupar_listos(escanear(carpetas, estado, ahora, "vivo"), carpetas, estado, ahora)


def agrupar_listos(listos, carpetas, estado: Estado, ahora: float) -> None:
    """Agrupa en tarjetas lo que devolvió `escanear`: metas, luego archivos, luego textos. Lo comparten el
    ciclo y la importación de 30 días (6.1), cada uno con su modo de escaneo."""
    for l in (l for l in listos if es_meta(l.ruta.name)):
        _seguro(l.ruta, lambda: asignar_meta(l, estado, ahora))
    res = _seguro(Path("(metas)"), lambda: reservados(carpetas))
    if res is not None:  # sin saber qué archivos reservan los metas, agrupar sueltos sería agruparlos mal
        resto = [l for l in listos if not es_meta(l.ruta.name)]
        sueltos = []  # (listo, clasificación): `clasificar` se llama una vez por archivo
        for l in resto:
            if l.ruta not in res and rol_texto(l.ruta.name) is None:
                try:  # sin `_seguro`: su éxito borraría la falla que `asignar` ya registró y la línea saldría en cada ciclo
                    sueltos.append((l, clasificar(l.ruta.name, l.carpeta, datetime.fromtimestamp(l.tiempo, MX))))
                except Exception as error:
                    error_una_vez("ciclo", l.ruta, "ERROR %s: %s", l.ruta.name, _texto(error), error=error)

        def asignar_sueltos(con_clave: bool) -> None:
            for l, c in sueltos:
                if (c is not None and bool(c.clave)) == con_clave:
                    _seguro(l.ruta, lambda: asignar(l, sha256_de(l.ruta), c, estado, ahora))
        # Primero los sueltos con la fecha en el nombre (regla 1), luego los reservados y al final los sueltos sin
        # clave o sin tipo (regla 2): así un archivo sin fecha encuentra ya la tarjeta de su hermano con fecha.
        # Un reservado cuyo meta no está activo también pasa por `asignar`, por eso va antes de los sin clave.
        asignar_sueltos(True)
        for l in resto:
            if l.ruta in res:  # también un .txt: si un meta lo nombra, es un adjunto y no un pie
                _seguro(l.ruta, lambda: asignar_reservado(l, res[l.ruta], estado, ahora))
        asignar_sueltos(False)
        for l in resto:
            rol = rol_texto(l.ruta.name)
            if rol is not None and l.ruta not in res:
                _seguro(l.ruta, lambda: asignar_texto(l, rol, leer_texto(l.ruta), estado, ahora))
