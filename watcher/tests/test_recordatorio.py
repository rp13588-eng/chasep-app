"""Recordatorios en la app Recordatorios de esta Mac (iCloud de Alejandro): la orden del Worker y el osascript.

Ninguna prueba abre Recordatorios: `crear` se prueba con un `correr` falso y el cliente con un doble."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import recordatorio  # noqa: E402
from cliente import ErrorRed  # noqa: E402

R = {"uid": "oficina-2026-12-2", "titulo": "⚠️ No llegó la quincena", "nota": "Revisa con la administradora", "vence": "2026-12-29"}


class Corredor:
    def __init__(self, codigo=0, falla=None):
        self.codigo, self.falla, self.llamadas = codigo, falla, []

    def __call__(self, args, **kw):
        self.llamadas.append(list(args))
        if self.falla is not None:
            raise self.falla
        return SimpleNamespace(returncode=self.codigo, stdout="", stderr="error" if self.codigo else "")


class ClienteFalso:
    def __init__(self, pendientes=None, falla=None):
        self.pendientes, self.falla, self.hechos, self.lecturas = list(pendientes or []), falla, [], 0

    def recordatorios(self):
        self.lecturas += 1
        if self.falla:
            raise self.falla
        return list(self.pendientes)

    def recordatorio_hecho(self, uid):
        self.hechos.append(uid)
        self.pendientes = [p for p in self.pendientes if p["uid"] != uid]


class PruebaCrear(unittest.TestCase):
    def test_pasa_los_datos_como_argumentos_no_dentro_del_guion(self):
        c = Corredor()
        recordatorio.crear(R, correr=c)
        args = c.llamadas[0]
        self.assertEqual(args[0], "/usr/bin/osascript")
        self.assertEqual(args[-5:], ["⚠️ No llegó la quincena", "Revisa con la administradora", "2026-12-29", "09:00", "0"])
        self.assertNotIn("quincena", args[2])  # el guion no lleva el texto: no se puede inyectar AppleScript

    def test_urgente_con_hora_y_prioridad_alta(self):
        c = Corredor()
        recordatorio.crear(dict(R, hora="17:04", prioridad=1), correr=c)
        self.assertEqual(c.llamadas[0][-2:], ["17:04", "1"])
        self.assertIn("priority", c.llamadas[0][2])

    def test_rechaza_hora_mala(self):
        with self.assertRaises(ValueError):
            recordatorio.crear(dict(R, hora="25:00"), correr=Corredor())

    def test_falla_si_osascript_falla(self):
        with self.assertRaises(RuntimeError):
            recordatorio.crear(R, correr=Corredor(codigo=1))

    def test_rechaza_fecha_mala(self):
        with self.assertRaises(ValueError):
            recordatorio.crear(dict(R, vence="29-12-2026"), correr=Corredor())


class ClienteSinMarca(ClienteFalso):
    """El Worker entrega la orden pero no deja marcarla hecha (p. ej. D1 sin escrituras, 28-dic-2026)."""

    def __init__(self, pendientes, fallas):
        super().__init__(pendientes)
        self.fallas = fallas

    def recordatorio_hecho(self, uid):
        if self.fallas > 0:
            self.fallas -= 1
            raise ErrorRed("el Worker respondió 500")
        super().recordatorio_hecho(uid)


class PruebaRevisar(unittest.TestCase):
    def setUp(self):
        recordatorio._ultima = recordatorio._pausa_hasta = None
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self._antes = recordatorio.CREADOS
        recordatorio.CREADOS = Path(self.tmp.name) / "recordatorios-creados.json"
        self.addCleanup(setattr, recordatorio, "CREADOS", self._antes)

    def test_si_no_se_pudo_marcar_no_lo_vuelve_a_crear(self):
        # El 28-dic-2026 el Worker no dejó marcar la orden por 55 min y salieron 55 recordatorios iguales.
        cli, c = ClienteSinMarca([R], fallas=3), Corredor()
        with self.assertLogs("chasep", level="ERROR"):
            for t in (100.0, 161.0, 222.0):
                self.assertEqual(recordatorio.revisar(cli, ahora=lambda t=t: t, correr=c), 0)
        self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 283.0, correr=c), 1)
        self.assertEqual(len(c.llamadas), 1)
        self.assertEqual(cli.hechos, ["oficina-2026-12-2"])
        self.assertFalse(recordatorio.CREADOS.exists() and "oficina-2026-12-2" in recordatorio.CREADOS.read_text())

    def test_lo_creado_sin_marcar_sobrevive_a_un_reinicio(self):
        cli, c = ClienteSinMarca([R], fallas=1), Corredor()
        with self.assertLogs("chasep", level="ERROR"):
            recordatorio.revisar(cli, ahora=lambda: 100.0, correr=c)
        recordatorio._ultima = None  # el watcher se reinicia: solo queda el archivo
        self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 5.0, correr=c), 1)
        self.assertEqual(len(c.llamadas), 1)

    def test_crea_y_marca_hecho_una_vez(self):
        cli, c = ClienteFalso([R]), Corredor()
        self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 100.0, correr=c), 1)
        self.assertEqual(cli.hechos, ["oficina-2026-12-2"])
        self.assertEqual(len(c.llamadas), 1)

    def test_pregunta_a_lo_mas_cada_minuto(self):
        cli = ClienteFalso([])
        recordatorio.revisar(cli, ahora=lambda: 100.0, correr=Corredor())
        recordatorio.revisar(cli, ahora=lambda: 130.0, correr=Corredor())
        self.assertEqual(cli.lecturas, 1)
        recordatorio.revisar(cli, ahora=lambda: 161.0, correr=Corredor())
        self.assertEqual(cli.lecturas, 2)

    def test_si_no_se_pudo_crear_no_lo_marca(self):
        cli = ClienteFalso([R])
        with self.assertLogs("chasep", level="ERROR"):
            self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 100.0, correr=Corredor(codigo=1)), 0)
        self.assertEqual(cli.hechos, [])

    def test_sin_red_no_hace_nada(self):
        cli = ClienteFalso(falla=ErrorRed("sin conexión"))
        self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 100.0, correr=Corredor()), 0)

    def test_timeout_de_osascript_se_registra(self):
        cli = ClienteFalso([R])
        with self.assertLogs("chasep", level="ERROR"):
            recordatorio.revisar(cli, ahora=lambda: 100.0, correr=Corredor(falla=subprocess.TimeoutExpired("osascript", 60)))
        self.assertEqual(cli.hechos, [])

    def test_si_no_contesta_deja_los_demas_y_espera_10_min(self):
        # Cada intento detiene el bucle del watcher hasta 60 s: con la app trabada no se insiste cada minuto.
        cli, c = ClienteFalso([R, dict(R, uid="otro")]), Corredor(falla=subprocess.TimeoutExpired("osascript", 60))
        with self.assertLogs("chasep", level="ERROR"):
            recordatorio.revisar(cli, ahora=lambda: 100.0, correr=c)
        self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 699.0, correr=c), 0)
        self.assertEqual(len(c.llamadas), 1)
        self.assertEqual(recordatorio.revisar(cli, ahora=lambda: 700.0, correr=Corredor()), 2)


if __name__ == "__main__":
    unittest.main()
