"""Reglas de agrupación: a qué tarjeta va cada archivo suelto, cada texto y cada meta. Todas usan `tiempo`.

Orden de un ciclo: primero los metas (`asignar_meta`); luego los archivos, los que están en `reservados` con
`asignar_reservado` y los sueltos con `asignar`; al final los textos (`asignar_texto`). None siempre quiere
decir "nada que mandar por ahora": el archivo queda `esperando` y vuelve a salir en el siguiente escaneo, o
quedó `ignorado` y ya no sale. Cada una de esas llamadas escribe todo o nada (una transacción): si algo falla
a medias, el archivo sigue `esperando` y se reintenta completo.
"""
from __future__ import annotations

import functools
import inspect
import json
import logging
import os
from datetime import datetime
from pathlib import Path
from typing import List, Optional, Set

from constantes import DIAS_FECHA_NOMBRE, ESPERA_ENVIO_S, ESPERA_SIN_GRUPO_S, ESTABILIDAD_S, GRACIA_META_S, MX, VENTANA_GRUPO_S
from escaneo import Listo, error_una_vez, sha256_de, ya_no_falla
from estado import Archivo, Estado, Miembro, Tarjeta, nfc
from meta import MetaInvalido, leer_meta
from tipos import Clasificacion, clasificar, fecha_larga, fecha_tarjeta, id_tarjeta, normalizar_nombre, rol_texto

log = logging.getLogger("chasep")

_MIME = {"pdf": "application/pdf", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
         "html": "text/html", "txt": "text/plain"}


def _local(t: float) -> datetime:
    return datetime.fromtimestamp(t, MX)


def _iso(f: datetime) -> str:
    return f.isoformat(timespec="seconds")


def _mime(nombre: str) -> str:
    return _MIME.get(nombre.rsplit(".", 1)[-1].lower() if "." in nombre else "", "application/octet-stream")


def _datos_nuevos() -> dict:
    return {"titulo": None, "fecha": None, "generado": None, "variables": {}, "persona": None, "pie": None,
            "texto_extra": None, "destinos": None, "kpi": None, "link": None, "confirmacion": False, "reemplaza": []}


def _envio_a_las(listo: Listo, ahora: float) -> float:
    """Cuándo toca mandar la tarjeta que `listo` acaba de cambiar: en vivo, ESPERA_ENVIO_S después de este
    cambio (si llega otro archivo o texto, se vuelve a contar); la importación manda sin esperar."""
    return ahora + ESPERA_ENVIO_S if listo.modo == "vivo" else ahora


def _marcar(listo: Listo, estado: Estado, ahora: float, situacion: str, sha: Optional[str] = None,
            card_id: Optional[str] = None) -> None:
    """Guarda cómo quedó el archivo; conserva el `visto_desde` que le puso el escaneo."""
    previo = estado.archivo(listo.ruta)
    visto_desde = previo.visto_desde if previo is not None else ahora
    estado.guardar_archivo(Archivo(str(listo.ruta), listo.carpeta.clave, listo.tamano, listo.mtime, listo.tiempo,
                                   visto_desde, sha, card_id, situacion))


def _todo_o_nada(fn):
    """La llamada corre dentro de una transacción de su `estado`: escribe todo o nada."""
    firma = inspect.signature(fn)

    @functools.wraps(fn)
    def envuelta(*args, **kwargs):
        with firma.bind(*args, **kwargs).arguments["estado"].transaccion():
            return fn(*args, **kwargs)
    return envuelta


# ---------- archivos sueltos (reglas 1 a 4) ----------

@_todo_o_nada
def asignar(listo: Listo, sha: str, clasif: Optional[Clasificacion], estado: Estado, ahora: float) -> Optional[str]:
    """El id de la tarjeta del archivo, o None si debe esperar (o no tiene tipo y se ignora)."""
    nombre = listo.ruta.name
    if clasif is None:
        _marcar(listo, estado, ahora, "ignorado")
        log.info("IGNORADO %s (sin tipo)", nombre)
        return None
    # Regla 3: es una copia si su SHA ya está en una tarjeta de su tipo; uno que sería `otros`, en cualquiera.
    # Se registra la ruta y ninguna tarjeta cambia.
    copia_de = estado.card_de_sha(sha, None if clasif.tipo == "otros" else clasif.tipo)
    if copia_de is not None:
        _marcar(listo, estado, ahora, "listo", sha, copia_de)
        log.info("DUPLICADO %s = %s", nombre, copia_de)
        return copia_de
    if ahora - listo.tiempo < GRACIA_META_S:  # por si llega su meta
        return None
    if clasif.clave:  # regla 1
        clave = clasif.clave
        card_id = id_tarjeta(clasif.tipo, clave)
    else:  # regla 2
        cercana = estado.tarjeta_cercana(clasif.tipo, listo.tiempo, VENTANA_GRUPO_S)
        if cercana is not None:
            card_id, clave = cercana.id, cercana.clave
        elif ahora - listo.tiempo < ESPERA_SIN_GRUPO_S:
            return None
        else:
            clave = _local(listo.tiempo).strftime("%Y%m%d-%H%M")
            card_id = id_tarjeta(clasif.tipo, clave)
    _sumar(card_id, clave, clasif, listo, sha, estado)
    _marcar(listo, estado, ahora, "listo", sha, card_id)
    estado.marcar_pendiente(card_id, _envio_a_las(listo, ahora))
    log.info("CLASIFICADO %s tipo=%s card=%s", nombre, clasif.tipo, card_id)
    return card_id


def _sumar(card_id: str, clave: Optional[str], clasif: Clasificacion, listo: Listo, sha: str, estado: Estado) -> None:
    """Crea o actualiza la tarjeta con el archivo. El más antiguo da título, fecha y variables a la automática."""
    t = estado.tarjeta(card_id)
    nueva = t is None
    if nueva:
        t = Tarjeta(card_id, clasif.tipo, clave, listo.tiempo, listo.tiempo, None, _datos_nuevos())
    datos = dict(t.datos)  # conserva las llaves que no son de aquí (las de la importación, por ejemplo)
    if nueva or (t.meta_ruta is None and listo.tiempo < t.primer_tiempo):
        # En vivo, la fecha del nombre solo cuenta si es reciente (DIAS_FECHA_NOMBRE); la importación no tiene límite.
        fecha = fecha_tarjeta(clasif.fecha, _local(listo.tiempo), DIAS_FECHA_NOMBRE if listo.modo == "vivo" else None)
        datos.update(titulo=clasif.titulo, fecha=_iso(fecha), variables=dict(clasif.variables), persona=clasif.persona)
    primer = min(t.primer_tiempo, listo.tiempo)
    datos["generado"] = _iso(_local(primer))
    estado.guardar_tarjeta(t._replace(primer_tiempo=primer, ultimo_tiempo=max(t.ultimo_tiempo, listo.tiempo),
                                      datos=datos))
    nombre = listo.ruta.name
    estado.poner_miembro(Miembro(card_id, normalizar_nombre(nombre), nombre, str(listo.ruta), sha, _mime(nombre),
                                 listo.tamano, listo.tiempo))  # regla 4: por nombre normalizado gana el más nuevo


# ---------- textos (regla 5) ----------

def leer_texto(ruta) -> str:
    """El contenido de un .txt: UTF-8 (con o sin BOM) y, si no lo es, cp1252."""
    crudo = Path(ruta).read_bytes()
    try:
        texto = crudo.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = crudo.decode("cp1252", errors="replace")
    return texto.replace("\r\n", "\n").replace("\r", "\n").strip()


@_todo_o_nada
def asignar_texto(listo: Listo, rol: str, texto: str, estado: Estado, ahora: float) -> Optional[str]:
    """Pone el texto en `rol` (pie o texto_extra) de la tarjeta con un miembro en su misma carpeta, la más
    cercana a ≤ VENTANA_GRUPO_S. Si aún no hay tarjeta, espera; pasada la ventana, se ignora y se registra."""
    nombre = listo.ruta.name
    carpeta = str(listo.ruta.parent)
    cerca = [(abs(m.tiempo - listo.tiempo), m.card_id) for m in estado.miembros_cerca(listo.tiempo, VENTANA_GRUPO_S)
             if os.path.dirname(m.ruta) == carpeta]
    if not cerca:
        if ahora - listo.tiempo < VENTANA_GRUPO_S:
            return None
        _marcar(listo, estado, ahora, "ignorado")
        log.info("IGNORADO %s (sin tarjeta)", nombre)
        return None
    card_id = min(cerca)[1]
    t = estado.tarjeta(card_id)
    estado.guardar_tarjeta(t._replace(datos={**t.datos, rol: texto.strip() or None}))
    _marcar(listo, estado, ahora, "listo", None, card_id)
    estado.marcar_pendiente(card_id, _envio_a_las(listo, ahora))
    log.info("CLASIFICADO %s tipo=%s card=%s", nombre, t.tipo, card_id)
    return card_id


# ---------- metas (regla 6) ----------

def _estable(ruta: Path, estado: Estado, ahora: float) -> Optional[Archivo]:
    """El registro del archivo si existe y lleva ESTABILIDAD_S sin cambiar; si no, None."""
    try:
        st = os.stat(ruta)
    except OSError:
        return None
    a = estado.archivo(ruta)
    if a is None or (a.tamano, a.mtime) != (st.st_size, st.st_mtime) or ahora - a.visto_desde < ESTABILIDAD_S:
        return None
    return a


def _reemplazables(meta_id: str, meta_tipo: str, estables: List[Archivo], shas: List[str], estado: Estado) -> Set[str]:
    """Las tarjetas automáticas que el meta reemplaza: de su mismo tipo (o `otros`) y con todos sus miembros
    entre los archivos del meta, por ruta o por SHA. Otra automática que solo comparte un archivo se queda
    como está y el archivo vive en las dos: una tarjeta de más se ve; un envío perdido, no."""
    rutas, firmas = {a.ruta for a in estables}, set(shas)
    ids = set()
    for a, sha in zip(estables, shas):
        for t in estado.tarjetas_con(a.ruta, sha):
            if (t.meta_ruta is None and t.id != meta_id and t.tipo in (meta_tipo, "otros")
                    and all(m.ruta in rutas or m.sha256 in firmas for m in estado.miembros(t.id))):
                ids.add(t.id)
    return ids


def _sha(ruta) -> Optional[str]:
    """El SHA-256 del archivo, o None si no se puede leer (se borró o no tiene permiso)."""
    try:
        return sha256_de(ruta)
    except OSError:
        return None


def _quitar(m: Miembro, estado: Estado) -> None:
    """Saca el miembro de su tarjeta. Si otra tarjeta conserva un miembro en esa ruta, el archivo queda con ella;
    si nadie más lo tiene, queda `ignorado` y sin tarjeta, y su SHA se libera (una copia ya no sale como
    DUPLICADO)."""
    estado.quitar_miembro(m)
    a = estado.archivo(m.ruta)
    if a is None:
        return
    quedan = estado.miembros_en(m.ruta)
    if quedan:
        estado.guardar_archivo(a._replace(card_id=quedan[0].card_id))
    else:
        estado.guardar_archivo(a._replace(card_id=None, situacion="ignorado"))


@_todo_o_nada
def asignar_meta(listo: Listo, estado: Estado, ahora: float) -> Optional[str]:
    """Arma la tarjeta de un `.meta.json`: su id manda y sus archivos pueden estar ya en otras tarjetas.

    Espera hasta VENTANA_GRUPO_S (desde el `tiempo` del meta) a que todos sus archivos estén estables y se
    puedan leer; después sigue con los que haya y registra los que faltan. El meta solo maneja los miembros
    que nombra: lo que se unió por las reglas 1 y 2 se queda, y lo que nombró antes y ya no nombra sale
    (`QUITADO`). Las automáticas que reemplaza (`_reemplazables`) salen del estado y van en `reemplaza`.
    None si espera; si el meta no cuadra (se ignora); o si no se puede leer: sigue esperando, se reintenta en
    cada ciclo y se registra una vez.
    """
    nombre = listo.ruta.name
    try:
        meta, invalido = leer_meta(listo.ruta), None
    except OSError as error:  # no es inválido: sigue esperando y se reintenta en cada ciclo
        error_una_vez("leer", listo.ruta, "ERROR %s: %s", nombre, error.strerror or error, error=error)
        return None
    except MetaInvalido as e:
        meta, invalido = None, e
    ya_no_falla("leer", listo.ruta)  # se pudo leer: si vuelve a fallar, se registra otra vez
    if meta is None:
        _marcar(listo, estado, ahora, "ignorado")
        log.info("IGNORADO %s (meta inválido: %s)", nombre, invalido)
        return None
    espera = ahora - listo.tiempo < VENTANA_GRUPO_S
    estables = [(n, _estable(listo.ruta.parent / n, estado, ahora)) for n in meta.archivos]
    if espera and any(a is None for _, a in estables):
        return None
    tomados, faltan = [], []
    for n, a in estables:
        sha = _sha(a.ruta) if a is not None else None  # el que no se puede leer cuenta como faltante
        if sha is None:
            faltan.append(n)
        else:
            tomados.append((a, sha))
    if espera and faltan:
        return None
    for n in faltan:
        log.info("FALTA %s (meta %s)", n, meta.id)

    reemplaza = _reemplazables(meta.id, meta.tipo, [a for a, _ in tomados], [s for _, s in tomados], estado)
    for vieja in sorted(reemplaza):
        estado.reemplazar_tarjeta(vieja, meta.id)
        log.info("REEMPLAZADA %s por %s", vieja, meta.id)

    previa = estado.tarjeta(meta.id)
    datos = dict(previa.datos) if previa is not None else _datos_nuevos()
    nombradas = [nfc(listo.ruta.parent / n) for n in meta.archivos]
    ya_no = set(datos.get("archivos_meta") or []) - set(nombradas)
    for m in estado.miembros(meta.id):
        if m.ruta in ya_no:
            _quitar(m, estado)
            log.info("QUITADO %s de %s (el meta ya no lo nombra)", m.nombre, meta.id)
    for a, sha in tomados:
        n = Path(a.ruta).name
        estado.poner_miembro(Miembro(meta.id, normalizar_nombre(n), n, a.ruta, sha, _mime(n), a.tamano, a.tiempo))
        estado.guardar_archivo(a._replace(sha256=sha, card_id=meta.id, situacion="listo"))

    variables = dict(datos.get("variables") or {})
    variables.update(fecha=fecha_larga(meta.fecha.date()),
                     nombre=Path(tomados[0][0].ruta).name if tomados else meta.titulo)
    if meta.link:
        variables["link"] = meta.link
    tiempos = [listo.tiempo] + [m.tiempo for m in estado.miembros(meta.id)]
    datos.update(titulo=meta.titulo, fecha=_iso(meta.fecha), generado=_iso(_local(min(tiempos))),
                 variables=variables, destinos=list(meta.destinos) if meta.destinos else None, kpi=meta.kpi,
                 link=meta.link, link_boton=meta.link_boton, confirmacion=meta.confirmacion,
                 reemplaza=sorted(set(datos.get("reemplaza") or []) | reemplaza),
                 archivos_meta=nombradas)  # lo que este meta maneja: lo demás de la tarjeta no lo toca
    # Un caption.txt o whatsapp.txt pudo llenarlos; el meta solo los cambia si los trae.
    if meta.pie is not None:
        datos["pie"] = meta.pie
    if meta.texto_extra is not None:
        datos["texto_extra"] = meta.texto_extra
    if meta.acciones_json is not None:  # sin el campo, las de antes se quedan (igual que en el Worker)
        datos["acciones"] = json.loads(meta.acciones_json)
    estado.guardar_tarjeta(Tarjeta(meta.id, meta.tipo, None, min(tiempos), max(tiempos), str(listo.ruta), datos))
    _marcar(listo, estado, ahora, "listo", None, meta.id)
    estado.marcar_pendiente(meta.id, _envio_a_las(listo, ahora))
    log.info("CLASIFICADO %s tipo=%s card=%s", nombre, meta.tipo, meta.id)
    return meta.id


@_todo_o_nada
def asignar_reservado(listo: Listo, metas: List[Path], estado: Estado, ahora: float) -> Optional[str]:
    """Un archivo que nombra algún meta (`reservados`): nuevo, tardío o reescrito. Es idempotente por meta.

    - Cada meta suyo ya procesado (`listo`) cuyo miembro en esta ruta no tiene la versión actual (por SHA)
      vuelve a armar su tarjeta, con el archivo dentro.
    - Cada tarjeta automática que lo tiene en otra versión lo actualiza (regla 4) y vuelve a `pendientes`.
    - Si ningún meta suyo está `listo` ni `esperando` (p. ej., uno de la línea base), es un suelto más:
      `asignar` o, si es un texto con rol, `asignar_texto`.

    Devuelve la tarjeta de su meta o, si no hay, la automática que tocó. None si el archivo sigue esperando:
    no se puede leer (se registra una vez), o ningún meta suyo se ha procesado (el que espera lo toma en su
    propia pasada).
    """
    ruta, nombre = nfc(listo.ruta), listo.ruta.name
    try:
        sha = sha256_de(listo.ruta)
    except OSError as error:  # sigue esperando: se reintenta en cada ciclo
        error_una_vez("leer", listo.ruta, "ERROR %s: %s", nombre, error.strerror or error, error=error)
        return None
    ya_no_falla("leer", listo.ruta)
    if not any(a is not None and a.situacion in ("listo", "esperando") for a in map(estado.archivo, metas)):
        rol = rol_texto(nombre)
        if rol is not None:
            return asignar_texto(listo, rol, leer_texto(listo.ruta), estado, ahora)
        return asignar(listo, sha, clasificar(nombre, listo.carpeta, _local(listo.tiempo)), estado, ahora)
    de_meta, automatica, espera = None, None, False
    for ruta_meta in metas:
        a = estado.archivo(ruta_meta)
        if a is None or a.situacion != "listo":  # un meta listo siempre tiene su card_id
            continue
        if any(m.ruta == ruta and m.sha256 == sha for m in estado.miembros(a.card_id)):
            de_meta = a.card_id  # ya tiene esta versión; p. ej., su meta lo tomó en este mismo ciclo
            continue
        try:
            st = os.stat(ruta_meta)
        except OSError:
            continue
        rehecha = asignar_meta(Listo(Path(ruta_meta), listo.carpeta, st.st_size, st.st_mtime, a.tiempo, listo.modo),
                               estado, ahora)
        if rehecha is None:
            espera = True  # su meta todavía espera otro archivo: este vuelve a salir en el siguiente escaneo
        else:
            de_meta = rehecha
    for m in estado.miembros_en(ruta):
        t = estado.tarjeta(m.card_id)
        if t is None or t.meta_ruta is not None or m.sha256 == sha:
            continue
        if estado.poner_miembro(m._replace(nombre=nombre, sha256=sha, bytes=listo.tamano, tiempo=listo.tiempo)):
            estado.guardar_tarjeta(t._replace(ultimo_tiempo=max(t.ultimo_tiempo, listo.tiempo)))
            estado.marcar_pendiente(t.id, _envio_a_las(listo, ahora))
            log.info("CLASIFICADO %s tipo=%s card=%s", nombre, t.tipo, t.id)
            automatica = t.id
    card_id = de_meta or automatica
    if card_id is None or espera:
        return None
    _marcar(listo, estado, ahora, "listo", sha, card_id)
    return card_id
