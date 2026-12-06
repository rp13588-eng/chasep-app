"""Clasificación pura de archivos: trabaja con nombres y con el `tiempo` recibido; nunca toca el disco."""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, replace
from datetime import date, datetime
from pathlib import Path
from typing import Dict, List, Optional, Pattern, Tuple

from constantes import MX

_HOME = Path.home()
_EXT_BASE = frozenset({"pdf", "png", "jpg", "jpeg", "html", "txt"})
TODOS = frozenset({
    "budget", "compras", "chasep_interno", "hycite", "icebreakers", "radiografia", "bootcamp_corte",
    "bootcamp_registrados", "tmr_flyer", "tmr_resumen", "smartick", "quincena", "invitaciones",
})


@dataclass(frozen=True)
class Carpeta:
    clave: str
    ruta: Path
    subcarpetas: Optional[tuple]
    tipos: frozenset
    otros: bool
    extensiones: frozenset


@dataclass(frozen=True)
class Clasificacion:
    tipo: str
    clave: Optional[str]
    fecha: Optional[date]
    persona: Optional[str]
    titulo: str
    variables: dict


def _c(clave, ruta, subs, tipos, otros, ext):
    return Carpeta(clave, ruta, subs, frozenset(tipos) if not isinstance(tipos, frozenset) else tipos,
                   otros, frozenset(ext.split()) if isinstance(ext, str) else ext)


CARPETAS: List[Carpeta] = [
    _c("whatsapp_salida", _HOME / "Claude/WhatsApp/salida", None, TODOS, True, _EXT_BASE),
    _c("reportes_salida", _HOME / "Claude/Reportes/salida", ("*",), {"budget"}, True, _EXT_BASE),
    _c("reportes_budget", _HOME / "Claude/WhatsApp/Reportes-Budget", None, {"budget"}, False, _EXT_BASE),
    _c("quincenas", _HOME / "Claude/Quincenas", None, {"quincena"}, True, _EXT_BASE),
    _c("compras", _HOME / "Claude/Compras", None, {"compras"}, True, _EXT_BASE),
    _c("tmr_flyers", _HOME / "whatsapp-mcp/tmr-flyers", None, {"tmr_flyer"}, False, "png"),
    _c("mentors_room", _HOME / "Claude/Mentors-Room", ("flyers",), {"tmr_flyer", "tmr_resumen"}, False, "pdf png"),
    _c("bootcamp", _HOME / "Claude/Bootcamp", None, {"bootcamp_corte", "bootcamp_registrados"}, False, "pdf png"),
    _c("icebreakers", _HOME / "Claude/Icebreakers", None, {"icebreakers"}, False, "pdf png"),
    _c("smartick", _HOME / "Claude/Smartick", None, {"smartick"}, False, "pdf html txt"),
    _c("budget_chasep", _HOME / "Claude/Budget-CHASEP", None, {"budget"}, False, "pdf png"),
    _c("hycite_corte", _HOME / "Claude/hycite_corte", None, {"hycite"}, False, "pdf png"),
]

# Fase 3 (6-dic-2026): el watcher lee solo ~/Claude/Reportes/salida, con todos los tipos. Ahí cada tarea deja su
# tarjeta en `<id>/` con su `<id>.meta.json`. Las demás carpetas guardan los originales de las tareas y armaban
# tarjetas repetidas. CARPETAS se queda igual: la usan importar.py y las pruebas.
VIGILADAS: List[Carpeta] = [replace(c, tipos=TODOS) for c in CARPETAS if c.clave == "reportes_salida"]

_MESES_ABR = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]
_MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
          "octubre", "noviembre", "diciembre"]
_DIAS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]

_ISO = r"\d{4}-\d{2}-\d{2}"
_SUFIJOS_TEMPORALES = (".tmp", ".part", ".crdownload", ".download")
_PREFIJO_ORDEN = re.compile(r"^\d{2} ")


# ---------- nombres ----------

def normalizar_nombre(nombre: str) -> str:
    return _PREFIJO_ORDEN.sub("", unicodedata.normalize("NFC", nombre))


def es_meta(nombre: str) -> bool:
    return nombre.lower().endswith(".meta.json")


def ignorar(nombre: str) -> bool:
    n = nombre.lower()
    if n.startswith(".") or n.startswith("~$"):
        return True
    if n.endswith(_SUFIJOS_TEMPORALES):
        return True
    if n.endswith(".json") and not es_meta(n):
        return True
    return n == "reportes-chasep"


def rol_texto(nombre: str) -> Optional[str]:
    n = unicodedata.normalize("NFC", nombre).lower()
    if n in ("caption.txt", "resumen.txt", "texto.txt"):
        return "pie"
    if n == "whatsapp.txt":
        return "texto_extra"
    return None


def _slug(texto: str) -> str:
    sin = "".join(ch for ch in unicodedata.normalize("NFKD", texto) if not unicodedata.combining(ch))
    return re.sub(r"[^A-Za-z0-9_.-]", "-", sin)


def id_tarjeta(tipo: str, clave: str) -> str:
    if not clave:
        raise ValueError("id_tarjeta sin clave para el tipo %r" % tipo)
    return _slug("%s-%s" % (tipo, clave))[:128]


# ---------- fechas ----------

def fecha_de_corte(dia: int, referencia: date) -> date:
    """La fecha más reciente, no posterior a `referencia`, cuyo día del mes es `dia`."""
    if not 1 <= dia <= 31:
        raise ValueError("día inválido: %r" % dia)
    a, m = referencia.year, referencia.month
    for _ in range(24):
        try:
            f = date(a, m, dia)
            if f <= referencia:
                return f
        except ValueError:
            pass
        m -= 1
        if m == 0:
            a, m = a - 1, 12
    raise ValueError("sin fecha para el día %d" % dia)


def etiqueta_quincena(f: date) -> str:
    return "%s quincena de %s" % ("1ª" if f.day <= 15 else "2ª", _MESES[f.month - 1])


def fecha_larga(f: date) -> str:
    return "%d %s %d" % (f.day, _MESES_ABR[f.month - 1], f.year)


def fecha_corta(f: date) -> str:
    return "%d %s" % (f.day, _MESES_ABR[f.month - 1])


def dia_semana(f: date) -> str:
    return _DIAS[f.weekday()]


def _local(tiempo: datetime) -> datetime:
    return tiempo.replace(tzinfo=MX) if tiempo.tzinfo is None else tiempo.astimezone(MX)


def fecha_tarjeta(fecha_nombre: Optional[date], tiempo: datetime, max_dias: Optional[int] = None) -> datetime:
    """La fecha de la tarjeta: el día del nombre, con la hora de `tiempo`, si es anterior al día de `tiempo` (CDMX);
    si no, `tiempo`. Con `max_dias` (en vivo), un día del nombre de más de `max_dias` días antes de la llegada no
    cuenta: es la copia de un reporte viejo que acaba de llegar, y va arriba con su hora de llegada."""
    if fecha_nombre is None:
        return tiempo
    local = _local(tiempo)
    dias = (local.date() - fecha_nombre).days
    if dias <= 0 or (max_dias is not None and dias > max_dias):
        return tiempo
    return datetime.combine(fecha_nombre, local.timetz())


def _iso(texto: str) -> Optional[date]:
    try:
        return date.fromisoformat(texto)
    except ValueError:
        return None


# ---------- reglas ----------

def _r(patron: str) -> Pattern:
    return re.compile(patron, re.IGNORECASE)


def _persona(texto: str) -> str:
    return texto.replace("_", " ")


@dataclass
class _Hallazgo:
    clave: Optional[str]
    fecha: Optional[date]
    titulo: str
    persona: Optional[str] = None
    etiqueta: Optional[str] = None


# Cada regla: (tipo, patrón, solo_en: carpetas o None, función(match, tiempo_local) -> _Hallazgo|None)
def _budget(m, t, f_iso=None):
    letra = m.group("l").upper()
    if f_iso:
        f = _iso(f_iso)
    else:
        try:
            f = fecha_de_corte(int(m.group("d")), t.date())
        except ValueError:
            f = None
    if f is None:
        return None
    return _Hallazgo("%s-%s" % (letra, f.isoformat()), f, "Corte budget %s" % dia_semana(f))


def _budget_pdf(m, t):
    return _budget(m, t, m.groupdict().get("f"))


def _simple_fecha(titulo_fmt, grupo="f"):
    def fn(m, t):
        f = _iso(m.group(grupo))
        return None if f is None else _Hallazgo(f.isoformat(), f, titulo_fmt % fecha_corta(f))
    return fn


def _compras(m, t):
    hallado = re.search(_ISO, m.string)
    f = _iso(hallado.group(0)) if hallado else None
    return _Hallazgo(f.isoformat() if f else None, f, "Compras CHASEP · %s" % fecha_corta(f or t.date()))


def _interno(m, t):
    s = m.group("s")
    return _Hallazgo(_slug(s.lower()), None, "CHASEP interno · %s" % s.replace("_", " "))


def _hycite_reporte(m, t):
    f = _iso(m.group("f"))
    if f is None:
        return None
    s = m.group("s")
    clave = "reporte-%s" % f.isoformat() + ("-%s" % _slug(s) if s else "")
    return _Hallazgo(clave, f, "Reporte HyCite · %s" % fecha_corta(f))


def _hycite_compras(m, t):
    f = _iso(m.group("f"))
    return None if f is None else _Hallazgo("compras-%s" % f.isoformat(), f, "Compras HyCite · %s" % fecha_corta(f))


def _radiografia(m, t):
    p = m.group("p")
    mes = int(p[5:7])
    if not 1 <= mes <= 12:
        return None
    return _Hallazgo(p, None, "Radiografía · %s %s" % (_MESES_ABR[mes - 1], p[:4]))


def _tmr_resumen(m, t):
    f = _iso(m.group("f"))
    if f is None:
        return None
    persona = _persona(m.group("persona"))
    return _Hallazgo(f.isoformat(), f, "TMR · %s" % persona, persona)


def _smartick(m, t):
    f = _iso(m.group("f"))
    return None if f is None else _Hallazgo(f.isoformat(), f, "Smartick · %s" % fecha_corta(f))


def _smartick_sin_clave(m, t):
    return _Hallazgo(None, None, "Smartick · %s" % fecha_corta(t.date()))


def _quincena(m, t):
    f = _iso(m.group("f"))
    if f is None:
        return None
    return _Hallazgo(f.isoformat(), f, "Nómina y gastos · %s" % fecha_corta(f), etiqueta=etiqueta_quincena(f))


def _invitacion(m, t):
    evento, persona = m.group("evento"), m.group("persona")
    clave = _slug("%s-%s-%s" % (evento, persona, t.date().isoformat()))
    p = _persona(persona)
    return _Hallazgo(clave, None, "Invitación %s · %s" % (_persona(evento), p), p)


_TMR_CARPETAS = ("tmr_flyers", "mentors_room")
_REPORTES = ("reportes_salida",)

_REGLAS: List[Tuple[str, Pattern, Optional[tuple], object]] = [
    ("budget", _r(r"^V\d+_Global_Subterritorios_(?P<l>[A-Z])(?P<d>\d{2})\.png$"), None, _budget_pdf),
    ("budget", _r(r"^Corte_Budget_CHASEP_(?P<l>[A-Z])(?P<d>\d{2})(?:_(?P<f>%s))?.*\.pdf$" % _ISO), None, _budget_pdf),
    ("budget", _r(r"^(?:\d{2} )?Corte Budget CHASEP (?P<l>[A-Z])(?P<d>\d{2}) \(PDF completo\)\.pdf$"), _REPORTES, _budget_pdf),
    ("budget", _r(r"^(?:\d{2} )?.+ (?P<l>[A-Z])(?P<d>\d{2})\.png$"), _REPORTES, _budget_pdf),
    ("compras", _r(r"^Compras_CHASEP_.*\.pdf$"), None, _compras),
    ("chasep_interno", _r(r"^Reporte_CHASEP_interno_(?P<s>.+)\.pdf$"), None, _interno),
    ("hycite", _r(r"^Reporte_Hycite_CHASEP_(?P<f>%s)(?:_(?P<s>.+))?\.pdf$" % _ISO), None, _hycite_reporte),
    ("hycite", _r(r"^Compras_HyCite_CHASEP_.*_(?P<f>%s)\.pdf$" % _ISO), None, _hycite_compras),
    ("icebreakers", _r(r"^Icebreakers_CHASEP_MEJAB_corte_(?P<f>%s)\.pdf$" % _ISO), None,
     _simple_fecha("Icebreakers · corte %s")),
    ("radiografia", _r(r"^Radiografia_CHASEP_corte_(?P<p>\d{4}-\d{2})\.pdf$"), None, _radiografia),
    ("bootcamp_corte", _r(r"^Bootcamp_corte_(?P<f>%s)(?:_\d+)?\.png$" % _ISO), None,
     _simple_fecha("Bootcamp · corte %s")),
    ("bootcamp_corte", _r(r"^Bootcamp_reporte_(?P<f>%s)\.pdf$" % _ISO), None, _simple_fecha("Bootcamp · corte %s")),
    ("bootcamp_registrados", _r(r"^Bootcamp_registrados_(?P<f>%s)\.pdf$" % _ISO), None,
     _simple_fecha("Bootcamp registrados · %s")),
    ("tmr_flyer", _r(r"^Flyer_.+_(?P<f>%s)\.png$" % _ISO), None, _simple_fecha("Flyer TMR · %s")),
    ("tmr_flyer", _r(r"^tmr-(?P<f>%s)\.png$" % _ISO), None, _simple_fecha("Flyer TMR · %s")),
    ("tmr_flyer", _r(r"^(?P<f>%s)\.png$" % _ISO), _TMR_CARPETAS, _simple_fecha("Flyer TMR · %s")),
    ("tmr_resumen", _r(r"^The_Mentors_Room_(?P<f>%s)_(?P<persona>.+)\.pdf$" % _ISO), None, _tmr_resumen),
    ("smartick", _r(r"^Smartick_(?P<f>%s)\.(?:pdf|html)$" % _ISO), None, _smartick),
    ("smartick", _r(r"^Smartick_.+\.html$"), None, _smartick_sin_clave),
    ("quincena", _r(r"^(?:Nomina|Gastos|Aguinaldo)_(?P<f>%s)(?:_.+)?\.(?:pdf|png)$" % _ISO), None, _quincena),
    ("invitaciones", _r(r"^Invitacion_(?P<evento>Brindis|Cena_VIP)_(?P<persona>.+)\.png$"), None, _invitacion),
]


def clasificar(nombre: str, carpeta: Carpeta, tiempo: datetime) -> Optional[Clasificacion]:
    n = unicodedata.normalize("NFC", nombre)
    if "." not in n or n.rsplit(".", 1)[1].lower() not in carpeta.extensiones:
        return None
    if rol_texto(n) is not None or es_meta(n):
        return None
    t = _local(tiempo)
    for tipo, patron, solo_en, fn in _REGLAS:
        if tipo not in carpeta.tipos or (solo_en is not None and carpeta.clave not in solo_en):
            continue
        m = patron.match(n)
        if not m:
            continue
        h = fn(m, t)
        if h is None:
            continue
        variables: Dict[str, str] = {"fecha": fecha_larga(h.fecha or t.date()), "nombre": n}
        if h.etiqueta:
            variables["etiqueta"] = h.etiqueta
        return Clasificacion(tipo, h.clave, h.fecha, h.persona, h.titulo, variables)
    if carpeta.otros:
        return Clasificacion("otros", None, None, None, n, {"fecha": fecha_larga(t.date()), "nombre": n})
    return None
