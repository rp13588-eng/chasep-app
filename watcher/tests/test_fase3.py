"""Fase 3: el watcher lee solo ~/Claude/Reportes/salida, con todos los tipos, y cada tarjeta llega en su carpeta
`<id>/` con su `<id>.meta.json` (el que escribe la skill en MODO APP)."""
import dataclasses
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import chasep_watcher  # noqa: E402
import tipos  # noqa: E402
from ciclo import ciclo  # noqa: E402
from constantes import ESPERA_ENVIO_S, VENTANA_GRUPO_S  # noqa: E402
from servidor_falso import PruebaEnvio, png_de  # noqa: E402
from util import C  # noqa: E402

ID = "budget-D-2026-12-06"
GLOBAL = "01 Global por subterritorio D06.png"
SUB = "02 PEÑÓN D06.png"  # con acentos: en disco va en NFD, como lo deja macOS a veces
PDF = "Corte Budget CHASEP D06 (PDF completo).pdf"


def meta_budget(**cambios):
    m = {
        "id": ID, "tipo": "budget", "titulo": "💰 Budget D · 06-dic", "fecha": "2026-12-06T17:05:00-06:00",
        "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "archivos": [GLOBAL, SUB, PDF],
        "pie": "Corte del domingo", "texto_extra": "Detalle aparte", "kpi": "CHASEP DIRECTO: 92%",
        "confirmacion": False,
    }
    m.update(cambios)
    return m


class TestVigiladas(PruebaEnvio):
    def test_solo_se_vigila_reportes_salida(self):
        [c] = tipos.VIGILADAS
        self.assertEqual(c.clave, "reportes_salida")
        self.assertEqual(c.ruta, C["reportes_salida"].ruta)
        self.assertEqual(c.subcarpetas, ("*",))
        self.assertEqual(c.tipos, tipos.TODOS)
        self.assertTrue(c.otros)
        self.assertEqual(c.extensiones, C["reportes_salida"].extensiones)

    def test_el_watcher_usa_vigiladas(self):
        self.assertIs(chasep_watcher.VIGILADAS, tipos.VIGILADAS)


class TestTarjetaEnSuCarpeta(PruebaEnvio):
    def setUp(self):
        super().setUp()
        self.estado.poner_marca("importacion_hecha", "1")
        [self.salida] = [dataclasses.replace(c, ruta=self.tmp / "reportes_salida") for c in tipos.VIGILADAS]
        self.carpeta = self.salida.ruta / ID

    def dejar_tarjeta(self, meta, nombres):
        """Como la skill: primero el meta solo y luego los archivos, en la carpeta `<id>/`."""
        self.escribir_meta(self.carpeta / ("%s.meta.json" % meta["id"]), meta, None)
        for n in nombres:
            datos = png_de(40, 40) if n.endswith(".png") else b"%PDF-1.4 demo " + n.encode("utf-8")
            self.escribir(self.carpeta / unicodedata.normalize("NFD", n), datos)

    def correr(self, ahora):
        ciclo([self.salida], self.estado, self.cliente, ahora)
        ciclo([self.salida], self.estado, self.cliente, ahora + ESPERA_ENVIO_S)

    def test_tarjeta_de_meta_en_su_carpeta(self):
        self.dejar_tarjeta(meta_budget(), [GLOBAL, SUB, PDF])
        with self.assertLogs("chasep", "INFO"):
            self.correr(time.time() + 120)
        [post] = self.srv.de("POST")
        cuerpo = post.json()
        self.assertEqual((cuerpo["id"], cuerpo["tipo"]), (ID, "budget"))
        self.assertEqual([unicodedata.normalize("NFC", a["nombre"]) for a in cuerpo["archivos"]], [GLOBAL, SUB, PDF])
        self.assertEqual((cuerpo["pie"], cuerpo["texto_extra"], cuerpo["kpi"]),
                         ("Corte del domingo", "Detalle aparte", "CHASEP DIRECTO: 92%"))
        self.assertEqual(cuerpo["destinos"], ["LÍDERES BUDGET - POR 88% CRECIMIENTO"])
        self.assertEqual(self.tarjetas(), [ID])

    def test_reescribir_el_meta_no_duplica(self):
        self.dejar_tarjeta(meta_budget(), [GLOBAL, SUB, PDF])
        ahora = time.time() + 120
        with self.assertLogs("chasep", "INFO"):
            self.correr(ahora)
            # La tarea vuelve a correr: reescribe el mismo meta y los mismos archivos.
            self.escribir_meta(self.carpeta / ("%s.meta.json" % ID), meta_budget(), ahora + 60)
            self.correr(ahora + 200)
        self.assertEqual(self.tarjetas(), [ID])
        self.assertEqual({p.json()["id"] for p in self.srv.de("POST")}, {ID})
        ultimo = self.srv.de("POST")[-1].json()
        self.assertEqual(len(ultimo["archivos"]), 3)

    def test_meta_primero_y_un_archivo_falta(self):
        self.dejar_tarjeta(meta_budget(archivos=[GLOBAL, PDF]), [GLOBAL])
        meta = self.carpeta / ("%s.meta.json" % ID)
        t = meta.stat().st_mtime
        with self.assertLogs("chasep", "INFO") as registro:
            self.correr(t + 120)
            self.assertEqual(self.srv.de("POST"), [])  # espera al PDF hasta VENTANA_GRUPO_S
            self.correr(t + VENTANA_GRUPO_S + 1)
        [post] = self.srv.de("POST")
        self.assertEqual([a["nombre"] for a in post.json()["archivos"]], [GLOBAL])
        self.assertIn("FALTA %s (meta %s)" % (PDF, ID), "\n".join(registro.output))

    def test_carpeta_pendientes_se_clasifica_por_tipo(self):
        """Una carpeta de MODO PENDIENTES (sin meta) ya no cae en Otros: cuenta el tipo del archivo."""
        ruta = self.salida.ruta / "📚 Smartick · 06-dic → Smartick" / "archivos" / "Smartick_2026-12-06.pdf"
        self.pdf_de(ruta)
        with self.assertLogs("chasep", "INFO"):
            self.correr(time.time() + 120)
        [post] = self.srv.de("POST")
        self.assertEqual((post.json()["id"], post.json()["tipo"]), ("smartick-2026-12-06", "smartick"))

    def test_lo_visto_antes_no_se_reclasifica(self):
        """Con las reglas viejas (budget y otros) un Smartick quedó en Otros; con VIGILADAS no sale otra tarjeta."""
        [vieja] = self.carpetas("reportes_salida")
        self.pdf_de(vieja.ruta / "📚 Smartick · 05-dic → Smartick" / "archivos" / "Smartick_2026-12-05.pdf")
        ahora = time.time() + 120
        with self.assertLogs("chasep", "INFO"):
            ciclo([vieja], self.estado, self.cliente, ahora)
            ciclo([vieja], self.estado, self.cliente, ahora + ESPERA_ENVIO_S)
        [antes] = self.tarjetas()
        self.assertTrue(antes.startswith("otros-"), antes)
        posts = len(self.srv.de("POST"))
        ciclo([self.salida], self.estado, self.cliente, ahora + 300)
        ciclo([self.salida], self.estado, self.cliente, ahora + 300 + ESPERA_ENVIO_S)
        self.assertEqual(self.tarjetas(), [antes])
        self.assertEqual(len(self.srv.de("POST")), posts)


if __name__ == "__main__":
    import unittest
    unittest.main()
