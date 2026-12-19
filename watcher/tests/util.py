"""Ayudas de las pruebas del watcher: carpetas temporales con las reglas reales, archivos con fecha y estado temporal.

Nada de aquí toca ~/Claude, ~/whatsapp-mcp ni ESTADO_DB: todo vive en un TemporaryDirectory por prueba.
"""
import dataclasses
import hashlib
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agrupar import asignar, asignar_meta, asignar_reservado, asignar_texto, leer_texto  # noqa: E402
from constantes import ESTABILIDAD_S, MX  # noqa: E402
from escaneo import escanear, olvidar_errores, sha256_de  # noqa: E402
from estado import Estado  # noqa: E402
from meta import reservados  # noqa: E402
import corte  # noqa: E402
import historico  # noqa: E402
import portal  # noqa: E402
from tipos import CARPETAS, clasificar, es_meta, rol_texto  # noqa: E402

C = {c.clave: c for c in CARPETAS}


def ts(a, m, d, h=0, mi=0, s=0) -> float:
    """Epoch de una hora de CDMX."""
    return datetime(a, m, d, h, mi, s, tzinfo=MX).timestamp()


def sha(contenido: bytes) -> str:
    return hashlib.sha256(contenido).hexdigest()


class PruebaWatcher(unittest.TestCase):
    """Cada prueba tiene su carpeta temporal y su estado SQLite temporal, y empieza como un proceso nuevo."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.ruta_db = self.tmp / "estado" / "watcher.sqlite3"
        self.estado = Estado(self.ruta_db)
        self.addCleanup(self.estado.con.close)
        olvidar_errores()  # lo que otra prueba ya registró como ilegible no cuenta aquí
        self.addCleanup(olvidar_errores)
        # Ninguna prueba abre Chrome de verdad: lo que el watcher habría abierto queda en `self.portal_abierto`.
        self.portal_abierto: List[str] = []
        falso = mock.patch.object(portal, "abrir_portal", side_effect=self._abrir_portal_falso)
        falso.start()
        self.addCleanup(falso.stop)
        portal._falla_orden = None
        portal._por_contar.clear()
        # El histórico nunca lee las carpetas reales de ~/Claude ni el estado real: todo en la carpeta temporal.
        # El pedido del corte nunca corre Claude de verdad ni lee la config real: todo en la carpeta temporal.
        for nombre, valor in (("CONFIG", self.tmp / "estado/portal-corte.json"), ("PEDIDO", self.tmp / "estado/corte-pedido.json"),
                              ("CARPETA_CLAUDE", self.tmp / "claude-code")):
            p = mock.patch.object(corte, nombre, valor)
            p.start()
            self.addCleanup(p.stop)
        for nombre, valor in (("CLAUDE", self.tmp / "Claude"), ("ESTADO", self.tmp / "estado/historico.json"),
                              ("BUDGET_INICIAL", self.tmp / "estado/historico-budget.json")):
            p = mock.patch.object(historico, nombre, valor)
            p.start()
            self.addCleanup(p.stop)

    def _abrir_portal_falso(self, *args, **kwargs) -> str:
        self.portal_abierto.append("abierto")
        return "pestaña de prueba"

    def carpetas(self, *claves: str) -> list:
        """Las carpetas de CARPETAS, con sus reglas, pero apuntando a la carpeta temporal."""
        return [dataclasses.replace(C[k], ruta=self.tmp / k) for k in claves]

    def escribir(self, ruta: Path, contenido: bytes = b"x", cuando: Optional[float] = None) -> Path:
        ruta.parent.mkdir(parents=True, exist_ok=True)
        ruta.write_bytes(contenido)
        if cuando is not None:
            os.utime(ruta, (cuando, cuando))
        return ruta

    def escribir_meta(self, ruta: Path, meta, cuando: Optional[float]) -> Path:
        return self.escribir(ruta, json.dumps(meta, ensure_ascii=False).encode("utf-8"), cuando)

    def ilegible(self, ruta: Path, modo: int = 0) -> None:
        """Le quita permisos (por omisión, todos); al terminar se los devuelve."""
        restaurar = 0o755 if ruta.is_dir() else 0o644
        os.chmod(ruta, modo)
        self.addCleanup(os.chmod, ruta, restaurar)

    def enviada(self, card_id: str) -> None:
        """Como si el ciclo ya la hubiera mandado: sale de la cola."""
        with self.estado.con:
            self.estado.con.execute("DELETE FROM pendientes WHERE card_id = ?", (card_id,))

    def listos(self, carpetas, ahora: float, modo: str = "importacion") -> list:
        """Dos pasadas separadas por ESTABILIDAD_S: la primera registra y la segunda devuelve lo estable."""
        escanear(carpetas, self.estado, ahora - ESTABILIDAD_S, modo)
        return escanear(carpetas, self.estado, ahora, modo)

    def asignar(self, listos, ahora: float) -> Dict[Path, Optional[str]]:
        """Lo que hace el ciclo con lo que no es meta: primero los archivos sueltos y luego los textos."""
        ids = {}
        for l in listos:
            if not es_meta(l.ruta.name) and rol_texto(l.ruta.name) is None:
                clasif = clasificar(l.ruta.name, l.carpeta, datetime.fromtimestamp(l.tiempo, MX))
                ids[l.ruta] = asignar(l, sha256_de(l.ruta), clasif, self.estado, ahora)
        for l in listos:
            rol = rol_texto(l.ruta.name)
            if rol is not None:
                ids[l.ruta] = asignar_texto(l, rol, leer_texto(l.ruta), self.estado, ahora)
        return ids

    def ciclo(self, carpetas, ahora: float) -> Dict[Path, Optional[str]]:
        """El orden del ciclo de 5.3: metas; luego archivos, reservados o sueltos; al final textos."""
        listos = self.listos(carpetas, ahora)
        ids = {l.ruta: asignar_meta(l, self.estado, ahora) for l in listos if es_meta(l.ruta.name)}
        res = reservados(carpetas)
        resto = [l for l in listos if not es_meta(l.ruta.name)]
        for l in resto:
            if l.ruta in res:
                ids[l.ruta] = asignar_reservado(l, res[l.ruta], self.estado, ahora)
        ids.update(self.asignar([l for l in resto if l.ruta not in res], ahora))
        return ids

    def tarjetas(self) -> List[str]:
        return [f[0] for f in self.estado.con.execute("SELECT id FROM tarjetas ORDER BY id")]

    def pendientes(self) -> List[str]:
        return [f[0] for f in self.estado.con.execute("SELECT card_id FROM pendientes ORDER BY card_id")]

    def volcado(self) -> Dict[str, list]:
        """Todas las filas del estado, para ver que una llamada que falló no dejó nada a medias."""
        tablas = ("archivos", "tarjetas", "miembros", "shas", "pendientes", "marcas")
        return {t: self.estado.con.execute("SELECT * FROM %s ORDER BY 1, 2" % t).fetchall() for t in tablas}
