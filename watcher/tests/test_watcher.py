"""Pruebas del punto de entrada: registro rotativo, bucle que no se cae, espera de la importación y del token."""
import logging
import logging.handlers
import signal
import sqlite3
import sys
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import chasep_watcher  # noqa: E402
from servidor_falso import TOKEN_DE_PRUEBA, PruebaEnvio  # noqa: E402


def parado() -> threading.Event:
    """Un Event ya activo: el bucle hace un ciclo y sale."""
    e = threading.Event()
    e.set()
    return e


class Parar:
    """Un `parar` que se activa en su n-ésima espera: el bucle da n vueltas, sin dormir."""

    def __init__(self, vueltas: int):
        self.faltan = vueltas

    def is_set(self) -> bool:
        return self.faltan <= 0

    def wait(self, pausa=None) -> bool:
        self.faltan -= 1
        return self.faltan <= 0


class TestWatcher(PruebaEnvio):
    def test_registro_rotativo_de_5_mb_por_3(self):
        ruta = self.tmp / "sync.log"
        manejador = chasep_watcher.configurar_registro(ruta)
        self.addCleanup(manejador.close)
        self.addCleanup(chasep_watcher.log.removeHandler, manejador)
        self.assertIsInstance(manejador, logging.handlers.RotatingFileHandler)
        self.assertEqual((manejador.maxBytes, manejador.backupCount), (5 * 1024 * 1024, 3))
        chasep_watcher.log.info("ENVIADA x-1 (2 archivos)")
        manejador.flush()
        [linea] = ruta.read_text(encoding="utf-8").splitlines()
        self.assertRegex(linea, r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3} ENVIADA x-1 \(2 archivos\)$")

    def test_sin_importacion_espera_y_lo_dice_una_vez(self):
        with mock.patch.object(chasep_watcher._ciclo, "ciclo") as ciclo, self.assertLogs("chasep", "INFO") as registro:
            chasep_watcher.bucle(self.estado, self.cliente, [], Parar(3), pausa=0)  # tres vueltas
        ciclo.assert_not_called()
        self.assertEqual(len([l for l in registro.output if "FALTA LA IMPORTACIÓN" in l]), 1)

    def test_con_importacion_corre_el_ciclo(self):
        self.estado.poner_marca("importacion_hecha", "1")
        with mock.patch.object(chasep_watcher._ciclo, "ciclo") as ciclo:
            chasep_watcher.bucle(self.estado, self.cliente, ["carpetas"], parado(), pausa=0, reloj=lambda: 123.0)
        self.assertEqual(ciclo.call_args[0][:4], (["carpetas"], self.estado, self.cliente, 123.0))

    def test_una_excepcion_se_registra_con_traceback_y_el_bucle_sigue(self):
        self.estado.poner_marca("importacion_hecha", "1")
        parar = threading.Event()
        llamadas = []

        def ciclo_roto(*args):
            llamadas.append(1)
            if len(llamadas) == 3:
                parar.set()
            raise RuntimeError("falló algo")
        with mock.patch.object(chasep_watcher._ciclo, "ciclo", side_effect=ciclo_roto), \
                self.assertLogs("chasep", "ERROR") as registro:
            chasep_watcher.bucle(self.estado, self.cliente, [], parar, pausa=0)
        self.assertEqual(len(llamadas), 3)  # no se cayó
        self.assertEqual(len(registro.records), 1)  # la misma falla no se repite en cada ciclo
        self.assertEqual(registro.records[0].getMessage(), "ERROR ciclo: falló algo")
        self.assertIn("Traceback", "".join(registro.output))
        self.assertNotIn(TOKEN_DE_PRUEBA, "".join(registro.output))

    def test_espera_el_token_y_lo_reintenta(self):
        intentos = []

        def leer():
            intentos.append(1)
            if len(intentos) < 3:
                raise RuntimeError("Llavero bloqueado")
            return "el-token"
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(chasep_watcher.esperar_token(threading.Event(), leer, pausa=0), "el-token")
        self.assertEqual(registro.output, ["ERROR:chasep:ERROR token: Llavero bloqueado"])  # una sola línea

    def test_esperar_token_se_detiene_con_sigterm(self):
        def leer():
            raise RuntimeError("no hay")
        with self.assertLogs("chasep", "INFO"):
            self.assertIsNone(chasep_watcher.esperar_token(Parar(2), leer, pausa=0))

    def test_main_con_sigterm_termina_con_cero_y_suelta_el_registro(self):
        manejador = logging.NullHandler()
        manejadores = {}

        def bucle_falso(estado, cliente, carpetas, parar, *a, **k):
            manejadores[signal.SIGTERM](signal.SIGTERM, None)  # llega SIGTERM en pleno ciclo
            self.assertTrue(parar.is_set())  # solo avisa: el ciclo en curso no se corta
        with mock.patch.object(chasep_watcher, "configurar_registro", return_value=manejador), \
                mock.patch.object(chasep_watcher, "esperar_token", return_value=TOKEN_DE_PRUEBA), \
                mock.patch.object(chasep_watcher, "Estado"), mock.patch.object(chasep_watcher, "bucle", bucle_falso), \
                mock.patch.object(chasep_watcher.signal, "signal", lambda n, f: manejadores.update({n: f})), \
                self.assertLogs("chasep", "INFO"):
            self.assertEqual(chasep_watcher.main(), 0)

    def test_senal_pone_la_bandera_y_main_sale_con_cero(self):
        manejadores, vistos = {}, {}

        def bucle_falso(estado, cliente, carpetas, parar, *a, **k):
            vistos["parar"] = parar
            self.assertFalse(parar.is_set())
            manejadores[signal.SIGINT](signal.SIGINT, None)
            self.assertTrue(parar.is_set())
        with mock.patch.object(chasep_watcher, "configurar_registro", return_value=logging.NullHandler()), \
                mock.patch.object(chasep_watcher, "esperar_token", return_value=TOKEN_DE_PRUEBA), \
                mock.patch.object(chasep_watcher, "Estado"), mock.patch.object(chasep_watcher, "bucle", bucle_falso), \
                mock.patch.object(chasep_watcher.signal, "signal", lambda n, f: manejadores.update({n: f})), \
                self.assertLogs("chasep", "INFO"):
            self.assertEqual(chasep_watcher.main(), 0)
        self.assertEqual(set(manejadores), {signal.SIGTERM, signal.SIGINT})
        # La bandera no usa candados: es lo que hace seguro tocarla desde un manejador de señal.
        self.assertNotIsInstance(vistos["parar"], threading.Event)

    def test_la_bandera_duerme_en_tramos_y_sale_al_levantarse(self):
        bandera = chasep_watcher.Bandera()
        tramos = []
        bandera.dormir = lambda s: (tramos.append(s), bandera.set())  # la señal llega durante el primer tramo
        self.assertTrue(bandera.wait(60))
        self.assertEqual(tramos, [chasep_watcher.TRAMO_S])
        self.assertTrue(chasep_watcher.Bandera().wait(0) is False)

    def test_estado_que_no_abre_se_registra_y_se_reintenta(self):
        intentos = []

        def abrir(ruta):
            intentos.append(ruta)
            if len(intentos) < 3:
                raise sqlite3.OperationalError("unable to open database file")
            return "el-estado"
        with mock.patch.object(chasep_watcher, "Estado", abrir), self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(chasep_watcher.abrir_estado(Parar(10), "ruta", pausa=0), "el-estado")
        errores = [r for r in registro.records if r.levelname == "ERROR"]
        self.assertEqual([r.getMessage() for r in errores], ["ERROR estado: unable to open database file"])
        self.assertIsNotNone(errores[0].exc_info)  # log.exception: con su traceback

    def test_main_reintenta_el_estado_y_sigue_con_el_bucle(self):
        llamadas = []

        def abrir(ruta):
            llamadas.append(1)
            if len(llamadas) == 1:
                raise sqlite3.OperationalError("disk I/O error")
            return mock.sentinel.estado
        with mock.patch.object(chasep_watcher, "configurar_registro", return_value=logging.NullHandler()), \
                mock.patch.object(chasep_watcher, "esperar_token", return_value=TOKEN_DE_PRUEBA), \
                mock.patch.object(chasep_watcher, "ESPERA_TOKEN_S", 0), mock.patch.object(chasep_watcher, "Estado", abrir), \
                mock.patch.object(chasep_watcher, "bucle") as bucle, mock.patch.object(chasep_watcher.signal, "signal"), \
                self.assertLogs("chasep", "INFO"):
            self.assertEqual(chasep_watcher.main(), 0)
        self.assertEqual(len(llamadas), 2)
        self.assertIs(bucle.call_args[0][0], mock.sentinel.estado)

    def test_main_con_ctrl_c_termina_con_cero(self):
        with mock.patch.object(chasep_watcher, "configurar_registro", return_value=logging.NullHandler()), \
                mock.patch.object(chasep_watcher, "esperar_token", return_value=TOKEN_DE_PRUEBA), \
                mock.patch.object(chasep_watcher, "Estado"), \
                mock.patch.object(chasep_watcher, "bucle", side_effect=KeyboardInterrupt), \
                mock.patch.object(chasep_watcher.signal, "signal"), self.assertLogs("chasep", "INFO"):
            self.assertEqual(chasep_watcher.main(), 0)

    def test_main_sin_token_porque_se_pidio_parar_no_arranca_el_bucle(self):
        with mock.patch.object(chasep_watcher, "configurar_registro", return_value=logging.NullHandler()), \
                mock.patch.object(chasep_watcher, "esperar_token", return_value=None), \
                mock.patch.object(chasep_watcher, "bucle") as bucle, mock.patch.object(chasep_watcher.signal, "signal"), \
                self.assertLogs("chasep", "INFO"):
            self.assertEqual(chasep_watcher.main(), 0)
        bucle.assert_not_called()


if __name__ == "__main__":
    unittest.main()
