"""Importación de 30 días, una sola vez (6.1).

    python3 watcher/importar.py --seco [--excluir <id>]…    reporte en estado/importacion-seco.txt; no envía nada
    python3 watcher/importar.py --real  [--excluir <id>]…    importa de verdad y pone la marca `importacion_hecha`
    CHASEP_API=… CHASEP_TOKEN=… CHASEP_RAIZ=<carpeta temporal> python3 watcher/importar.py --real --ensayo
                                                             el ensayo local de 6.1, contra `wrangler dev`

Recorre las carpetas con `escanear(modo="importacion")` (lo anterior a DESDE queda como línea base, `ignorado`),
agrupa con el mismo paso que el ciclo vivo y marca cada tarjeta: `reenviada` si su primer archivo es anterior al
CORTE, `por_reenviar` si no; las invitaciones `reenviada` van solo al Historial (`en_bandeja` False).
El seco usa un estado temporal y nunca escribe en las carpetas vigiladas. `--real` usa el estado real, no
duplica si se corre otra vez (mismos ids, mismos SHA) y nunca imprime ni registra el token. Al empezar dice a qué
API y a qué estado manda, y se niega si la API no es la de producción y no se pasó `--ensayo`.
"""
from __future__ import annotations

import argparse
import logging
import sys
import tempfile
import time
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

import chasep_watcher  # noqa: E402
from ciclo import MAX_BYTES, MAX_TITULO, agrupar_listos, enviar_pendientes  # noqa: E402
from cliente import ClienteAPI, leer_token  # noqa: E402
from constantes import API_BASE, API_PRODUCCION, CORTE, DESDE, ESTADO_DB, MX, RAIZ, SYNC_LOG  # noqa: E402
from escaneo import _admitido, escanear  # noqa: E402
from estado import Estado, Tarjeta, nfc  # noqa: E402
from tipos import CARPETAS  # noqa: E402

log = logging.getLogger("chasep")

MIN_ANTIGUEDAD_S = 60          # un archivo más reciente todavía puede estar escribiéndose
MAX_ARCHIVOS = 60              # lo que el Worker acepta por tarjeta


class FiltroBase(logging.Filter):
    """Quita las líneas `IGNORADO … (antes de DESDE)`: son una por archivo viejo y se resumen por carpeta."""

    def filter(self, registro: logging.LogRecord) -> bool:
        return not registro.getMessage().endswith("(antes de DESDE)")


# ---------- preparar ----------

def preparar(carpetas, estado: Estado, ahora: float, excluir: Iterable[str] = ()) -> List[str]:
    """Escanea, agrupa y marca las tarjetas (sin enviar nada). Si la importación ya se hizo (marca puesta), solo
    agrupa lo que haya quedado sin ver y no vuelve a marcar: las tarjetas del modo vivo no son importadas."""
    # Lo que ya existía antes de esta corrida: si no está en `pendientes`, ya salió al servidor.
    enviadas_antes = {i for (i,) in estado.con.execute(
        "SELECT id FROM tarjetas WHERE id NOT IN (SELECT card_id FROM pendientes)")}
    listos = [l for l in escanear(carpetas, estado, ahora, "importacion") if ahora - l.mtime > MIN_ANTIGUEDAD_S]
    agrupar_listos(listos, carpetas, estado, ahora)
    if estado.marca("importacion_hecha") is None:
        corte = CORTE.timestamp()
        for (card_id,) in estado.con.execute("SELECT id FROM tarjetas ORDER BY id").fetchall():
            t = estado.tarjeta(card_id)
            inicial = "reenviada" if t.primer_tiempo < corte else "por_reenviar"
            datos = dict(t.datos, estado_inicial=inicial, importado=True,
                         en_bandeja=not (t.tipo == "invitaciones" and inicial == "reenviada"))
            estado.guardar_tarjeta(t._replace(datos=datos))
    avisos = []
    for card_id in excluir:
        _quitar(estado, card_id)
        if card_id in enviadas_antes:  # el servidor la tiene: quitarla de allá es decisión de Alejandro
            avisos.append("AVISO %s ya está en el servidor; para quitarla: npx wrangler d1 execute chasep-reportes "
                          "--remote --command \"delete from cards where id='%s'\"" % (card_id, card_id))
            log.warning(avisos[-1])
    return avisos


LIMITE_SIN_AGRUPAR = 20


def sin_agrupar(estado: Estado, carpetas, ahora: float) -> List[str]:
    """Rutas de archivos de la ventana de importación (DESDE ≤ mtime ≤ ahora − 60 s) que quedaron `esperando`:
    el agrupado falló (se registró como ERROR) y no pasaron a ninguna tarjeta."""
    claves = [c.clave for c in carpetas]
    filas = estado.con.execute(
        "SELECT ruta, carpeta FROM archivos WHERE situacion = 'esperando' AND mtime >= ? AND mtime <= ? ORDER BY ruta",
        (DESDE.timestamp(), ahora - MIN_ANTIGUEDAD_S)).fetchall()
    por_clave = {c.clave: c for c in carpetas}
    salida = []
    for ruta, clave in filas:
        if clave in por_clave:
            try:
                salida.append(str(Path(ruta).relative_to(nfc(por_clave[clave].ruta))))
            except ValueError:
                salida.append(ruta)
    return salida


def _quitar(estado: Estado, card_id: str) -> None:
    """La tarjeta no se crea y sus archivos quedan `ignorado` (excluido): el modo vivo tampoco la sube."""
    if estado.tarjeta(card_id) is None:
        log.info("EXCLUIDA %s (no existe)", card_id)
        return
    with estado.transaccion():
        miembros = estado.miembros(card_id)
        for m in miembros:
            estado.quitar_miembro(m)
        estado.con.execute("DELETE FROM tarjetas WHERE id = ?", (card_id,))
        estado.con.execute("DELETE FROM pendientes WHERE card_id = ?", (card_id,))
        estado.con.execute("UPDATE archivos SET situacion = 'ignorado', card_id = NULL WHERE card_id = ?", (card_id,))
    log.info("EXCLUIDA %s (%d archivos quedan ignorados)", card_id, len(miembros))


def base_por_carpeta(estado: Estado, carpetas) -> Dict[str, int]:
    """Archivos admitidos anteriores a DESDE que la importación dejó como línea base, por carpeta."""
    por_clave = {c.clave: c for c in carpetas}
    desde = DESDE.timestamp()
    cuenta: Counter = Counter()
    filas = estado.con.execute("SELECT ruta, carpeta FROM archivos WHERE situacion = 'ignorado' AND mtime < ?",
                               (desde,)).fetchall()
    for ruta, clave in filas:
        c = por_clave.get(clave)
        if c is not None and _admitido(Path(ruta).name, c):
            cuenta[clave] += 1
    return dict(sorted(cuenta.items()))


def _registrar_base(base: Dict[str, int]) -> None:
    for clave, n in base.items():
        log.info("BASE %s: %d archivos anteriores a DESDE (ignorados)", clave, n)


# ---------- reporte ----------

def _mb(n: float) -> str:
    return "%.1f" % (n / (1024 * 1024))


def _tarjetas(estado: Estado) -> List[Tarjeta]:
    ts = [estado.tarjeta(i) for (i,) in estado.con.execute("SELECT id FROM tarjetas").fetchall()]
    return sorted(ts, key=lambda t: (t.primer_tiempo, t.id))


def _fecha(t: Tarjeta) -> str:
    """La fecha de la tarjeta, la misma que verá la app (`fecha` de `payload()`; sin ella, su primer archivo)."""
    iso = t.datos.get("fecha")
    f = datetime.fromisoformat(iso).astimezone(MX) if iso else datetime.fromtimestamp(t.primer_tiempo, MX)
    return f.strftime("%Y-%m-%d %H:%M")


def _avisos(t: Tarjeta, titulo: str, miembros) -> List[str]:
    avisos = []
    if len(miembros) > MAX_ARCHIVOS:
        avisos.append("%d archivos (el Worker acepta %d)" % (len(miembros), MAX_ARCHIVOS))
    grandes = [m.nombre for m in miembros if m.bytes > MAX_BYTES]
    if grandes:
        avisos.append("archivo de más de 50 MB (se deja fuera): %s" % ", ".join(grandes))
    if len(titulo.encode("utf-16-le")) // 2 > MAX_TITULO:
        avisos.append("título de más de %d caracteres (se recorta a %d al enviar)" % (MAX_TITULO, MAX_TITULO))
    return avisos


def reporte(estado: Estado, carpetas, excluir: Iterable[str] = (), sueltos: Iterable[str] = ()) -> str:
    tarjetas = _tarjetas(estado)
    cuenta: Counter = Counter()
    lineas: List[str] = []
    detalle: List[str] = []
    shas: Dict[str, int] = {}
    historial = 0
    for t in tarjetas:
        d = t.datos
        miembros = estado.miembros(t.id)
        cuenta[(t.tipo, d["estado_inicial"])] += 1
        bandeja = d["en_bandeja"]
        historial += 0 if bandeja else 1
        for m in miembros:
            if m.bytes <= MAX_BYTES:
                shas[m.sha256] = m.bytes
        titulo = d.get("titulo") or t.id
        lineas.append("%s · %s · %s · %s · %d archivos · %s · %s" % (
            _fecha(t), t.tipo, t.id, titulo, len(miembros), d["estado_inicial"], "bandeja" if bandeja else "historial"))
        for aviso in _avisos(t, titulo, miembros):
            lineas.append("    ⚠ %s" % aviso)
        if d["estado_inicial"] == "por_reenviar":
            lineas.extend("    - %s (%s MB)" % (m.nombre, _mb(m.bytes)) for m in miembros)
    por_reenviar = sum(n for (_, e), n in cuenta.items() if e == "por_reenviar")
    salida = ["IMPORTACIÓN DE 30 DÍAS · corrida en seco · %s" % datetime.now(MX).strftime("%Y-%m-%d %H:%M"),
              "Desde %s · corte de «ya enviado» %s" % (DESDE.strftime("%Y-%m-%d %H:%M"), CORTE.strftime("%Y-%m-%d %H:%M")),
              "", "TARJETAS: %d (por reenviar %d · reenviadas %d · solo historial %d)" % (
                  len(tarjetas), por_reenviar, len(tarjetas) - por_reenviar, historial),
              "", "POR TIPO Y ESTADO"]
    salida += ["%s · %s: %d" % (tipo, est, n) for (tipo, est), n in sorted(cuenta.items())]
    base = base_por_carpeta(estado, carpetas)
    salida += ["", "LÍNEA BASE (archivos anteriores a DESDE, no se importan): %d" % sum(base.values())]
    salida += ["%s: %d" % (clave, n) for clave, n in base.items()]
    excluidas = sorted(set(excluir))
    if excluidas:
        salida += ["", "EXCLUIDAS (no se crean y sus archivos quedan ignorados)"] + ["%s" % i for i in excluidas]
    sueltos = list(sueltos)
    if sueltos:
        salida += ["", "⚠ Archivos sin agrupar: %d (el agrupado falló; --real no pondría la marca)" % len(sueltos)]
        salida += ["    %s" % r for r in sueltos[:LIMITE_SIN_AGRUPAR]]
        if len(sueltos) > LIMITE_SIN_AGRUPAR:
            salida.append("    … y %d más" % (len(sueltos) - LIMITE_SIN_AGRUPAR))
    salida += ["", "TOTAL: %s MB a subir (%d archivos distintos)" % (_mb(sum(shas.values())), len(shas)),
               "", "TARJETAS (fecha · tipo · id · título · N archivos · estado · bandeja/historial)"] + lineas
    return "\n".join(salida) + "\n"


# ---------- las dos corridas ----------

def seco(carpetas, raiz, ahora: float, excluir: Iterable[str] = ()) -> Path:
    """Escribe `<raiz>/estado/importacion-seco.txt` con un estado temporal; no manda nada ni toca el estado real."""
    excluir = list(excluir)
    with tempfile.TemporaryDirectory() as tmp:
        estado = Estado(Path(tmp) / "seco.sqlite3")
        try:
            preparar(carpetas, estado, ahora, excluir)
            _registrar_base(base_por_carpeta(estado, carpetas))
            texto = reporte(estado, carpetas, excluir, sin_agrupar(estado, carpetas, ahora))
        finally:
            estado.con.close()
    ruta = Path(raiz) / "estado" / "importacion-seco.txt"
    ruta.parent.mkdir(parents=True, exist_ok=True)
    ruta.write_text(texto, encoding="utf-8")
    return ruta


class _Avance:
    """El cliente, con una línea de avance antes de mandar cada tarjeta. No guarda ni imprime el token."""

    def __init__(self, cliente: ClienteAPI, total: int, salida: Callable[[str], None]):
        self._c, self._total, self._salida, self._n, self._ultima = cliente, total, salida, 0, None

    def ingest(self, cuerpo: dict):
        if cuerpo["id"] != self._ultima:
            self._ultima, self._n = cuerpo["id"], self._n + 1
            self._salida("Enviando %d/%d · %s (%d archivos)" % (self._n, self._total, cuerpo["id"],
                                                                len(cuerpo["archivos"])))
        return self._c.ingest(cuerpo)

    def __getattr__(self, nombre):
        return getattr(self._c, nombre)


def real(carpetas, estado: Estado, cliente: ClienteAPI, ahora: float, excluir: Iterable[str] = (),
         salida: Callable[..., None] = print) -> int:
    """Importa de verdad. 0 si todo salió y quedó la marca `importacion_hecha`; 1 si quedó algo sin enviar
    (la marca no se pone: se vuelve a correr y retoma lo pendiente)."""
    for aviso in preparar(carpetas, estado, ahora, excluir):
        salida(aviso)
    _registrar_base(base_por_carpeta(estado, carpetas))
    with estado.transaccion():  # una corrida nueva reintenta ya lo que falló en la anterior
        estado.con.execute("UPDATE pendientes SET proximo = ?, intentos = 0", (ahora,))
    total = estado.con.execute("SELECT count(*) FROM pendientes").fetchone()[0]
    salida("Importación: %d tarjetas por enviar" % total)
    enviadas = enviar_pendientes(estado, _Avance(cliente, total, salida), ahora)
    quedan = estado.con.execute("SELECT count(*) FROM pendientes").fetchone()[0]
    if quedan:
        salida("Quedan %d tarjetas sin enviar (ver el registro); vuelve a correr --real" % quedan)
        log.error("IMPORTACIÓN incompleta: enviadas %d, sin enviar %d", enviadas, quedan)
        return 1
    sueltos = sin_agrupar(estado, carpetas, ahora)
    if sueltos:  # el agrupado falló en ellos: marcar ahora los dejaría pasar como tarjetas nuevas del modo vivo
        for r in sueltos[:LIMITE_SIN_AGRUPAR]:
            salida("SIN AGRUPAR %s" % r)
            log.error("SIN AGRUPAR %s", r)
        if len(sueltos) > LIMITE_SIN_AGRUPAR:
            salida("… y %d archivos más sin agrupar" % (len(sueltos) - LIMITE_SIN_AGRUPAR))
        log.error("IMPORTACIÓN incompleta: %d archivos sin agrupar", len(sueltos))
        salida("Importación incompleta: %d archivos sin agrupar; no se pone la marca. Revisa el registro y vuelve a correr --real"
               % len(sueltos))
        return 1
    estado.poner_marca("importacion_hecha", datetime.fromtimestamp(ahora, MX).isoformat(timespec="seconds"))
    log.info("IMPORTACIÓN hecha: %d tarjetas enviadas", enviadas)
    salida("Listo: %d tarjetas enviadas. Marca importacion_hecha puesta." % enviadas)
    return 0


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Importación de 30 días (una sola vez).")
    modo = ap.add_mutually_exclusive_group(required=True)
    modo.add_argument("--seco", action="store_true", help="escribe estado/importacion-seco.txt y no envía nada")
    modo.add_argument("--real", action="store_true", help="importa de verdad y pone la marca importacion_hecha")
    ap.add_argument("--excluir", action="append", default=[], metavar="ID", help="no crear esa tarjeta (repetible)")
    ap.add_argument("--ensayo", action="store_true",
                    help="con --real, deja usar una API que no es la de producción: el ensayo local de 6.1 "
                         "(CHASEP_API, CHASEP_TOKEN y CHASEP_RAIZ con una carpeta temporal)")
    args = ap.parse_args(argv)
    if args.real:  # antes de abrir sync.log, el estado o el Llavero
        print("API: %s" % API_BASE)
        print("Estado: %s" % ESTADO_DB)
        if API_BASE.rstrip("/") != API_PRODUCCION and not args.ensayo:
            print("ALTO: la API %s no es la de producción (%s). No se envió nada. Si es el ensayo local, "
                  "agrega --ensayo." % (API_BASE, API_PRODUCCION), file=sys.stderr)
            return 2

    if args.seco:
        ruta_log = RAIZ / "estado" / "importacion-seco.log"
        ruta_log.parent.mkdir(parents=True, exist_ok=True)
        manejador = logging.FileHandler(str(ruta_log), mode="w", encoding="utf-8")
        manejador.setFormatter(logging.Formatter("%(asctime)s %(message)s"))
        log.addHandler(manejador)
        log.setLevel(logging.INFO)
        log.propagate = False
    else:
        manejador = chasep_watcher.configurar_registro(SYNC_LOG)
    manejador.addFilter(FiltroBase())
    try:
        ahora = time.time()
        if args.seco:
            ruta = seco(CARPETAS, RAIZ, ahora, args.excluir)
            print("Reporte en %s" % ruta)
            return 0
        estado = Estado(ESTADO_DB)
        try:
            return real(CARPETAS, estado, ClienteAPI(API_BASE, leer_token()), ahora, args.excluir)
        finally:
            estado.con.close()
    finally:
        log.removeHandler(manejador)
        manejador.close()


if __name__ == "__main__":
    sys.exit(main())
