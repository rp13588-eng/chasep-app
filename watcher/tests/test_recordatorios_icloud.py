"""Recordatorios de iCloud: leer la app Recordatorios, subir la foto y aplicar lo palomeado en la app.

Ninguna prueba abre Recordatorios: osascript se reemplaza con un `correr` falso y el Worker con un cliente doble."""
import json
import subprocess
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import recordatorios_icloud as ri  # noqa: E402
from cliente import ErrorRed  # noqa: E402

FOTO = [
    {"id": "x-apple-reminder://A", "titulo": "Pagar la tarjeta", "lista": "Personal", "vence": "2026-12-14T06:00:00.000Z", "todo_el_dia": True},
    {"id": "x-apple-reminder://B", "titulo": "Llamar", "lista": "Trabajo", "vence": "2026-12-15T18:00:00.000Z", "todo_el_dia": False},
]


class Corredor:
    """osascript falso: a `leer` responde la foto; a `marcar`, ok o el error que se pida."""

    def __init__(self, foto=None, codigo=0, stderr="", falla=None, salida=None):
        self.foto, self.codigo, self.stderr, self.falla, self.salida = foto or [], codigo, stderr, falla, salida
        self.llamadas = []

    def __call__(self, args, **kw):
        self.llamadas.append(list(args))
        if self.falla is not None:
            raise self.falla
        if self.codigo:
            return SimpleNamespace(returncode=self.codigo, stdout="", stderr=self.stderr)
        es_lectura = args[4] == ri.LEER
        salida = self.salida if self.salida is not None else (json.dumps(self.foto) if es_lectura else "ok")
        return SimpleNamespace(returncode=0, stdout=salida, stderr="")


class ClienteFalso:
    def __init__(self, acciones=None, falla=None):
        self.acciones, self.falla = list(acciones or []), falla
        self.subidas, self.hechas = [], []

    def recordatorios_acciones(self):
        if self.falla:
            raise self.falla
        return list(self.acciones)

    def recordatorio_accion_hecha(self, id_accion, error=None):
        self.hechas.append((id_accion, error))
        self.acciones = [a for a in self.acciones if a["id"] != id_accion]

    def recordatorios_lista(self, lista):
        if self.falla:
            raise self.falla
        self.subidas.append(lista)
        return len(lista)


class Reloj:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def revisar(cliente, reloj, correr):
    """En el mismo hilo: el resultado se sube en la misma vuelta."""
    return ri.revisar(cliente, reloj, correr, lanzar=lambda f: f())


def reiniciar():
    ri._ultima_lectura = ri._ultimas_acciones = ri._ultimo_error = ri._trabajo = None
    ri._listas = {}
    ri._pronto = False


class PruebaLeer(unittest.TestCase):
    def test_lee_con_jxa_y_pasa_los_dias_como_argumento(self):
        c = Corredor(FOTO)
        self.assertEqual(ri.leer(c), FOTO)
        args = c.llamadas[0]
        self.assertEqual(args[:5], ["/usr/bin/osascript", "-l", "JavaScript", "-e", ri.LEER])
        self.assertEqual(args[5:], [str(ri.DIAS)])

    def test_descarta_lo_raro_y_falla_si_no_es_json(self):
        self.assertEqual(ri.leer(Corredor(FOTO + [{"id": 3}, "x", {"id": "c"}])), FOTO)
        with self.assertRaises(RuntimeError):
            ri.leer(Corredor(salida="no json"))
        with self.assertRaises(RuntimeError):
            ri.leer(Corredor(codigo=1, stderr="Not authorized to send Apple events to Reminders. (-1743)"))

    def test_marcar_pasa_el_id_como_argumento(self):
        c = Corredor()
        ri.marcar("x-apple-reminder://A\"); hack(", True, c)
        self.assertEqual(c.llamadas[0][4], ri.MARCAR)
        self.assertEqual(c.llamadas[0][5:], ["x-apple-reminder://A\"); hack(", "1", "", "4"])
        with self.assertRaises(ri.NoExiste):
            ri.marcar("x", False, Corredor(codigo=1, stderr="Error: Can't get object. (-1728)"))

    def test_marcar_busca_en_su_lista(self):
        # 14-dic-2026: buscar el id entre todos los recordatorios (completados incluidos) tardaba más de 90 s.
        c = Corredor()
        ri.marcar("x-apple-reminder://A", True, c, lista="pagos 15")
        self.assertEqual(c.llamadas[0][5:], ["x-apple-reminder://A", "1", "pagos 15", "4"])
        self.assertIn("argv[2]", ri.MARCAR)
        self.assertIn("completed: false", ri.MARCAR)  # el mismo filtro que la lectura, no el id entre todos


class PruebaRevisar(unittest.TestCase):
    def setUp(self):
        reiniciar()

    def test_sube_la_foto_cada_5_min(self):
        cli, reloj, c = ClienteFalso(), Reloj(), Corredor(FOTO)
        self.assertEqual(revisar(cli, reloj, c), 2)
        reloj.t += 60
        self.assertIsNone(revisar(cli, reloj, c))
        reloj.t += ri.LEER_CADA_S
        self.assertEqual(revisar(cli, reloj, c), 2)
        self.assertEqual(len(cli.subidas), 2)

    def test_aplica_lo_palomeado_y_lee_ya(self):
        cli, reloj, c = ClienteFalso([{"id": 7, "rid": "x-apple-reminder://A", "accion": "completar"},
                                      {"id": 8, "rid": "x-apple-reminder://B", "accion": "reabrir"}]), Reloj(), Corredor(FOTO)
        revisar(cli, reloj, c)
        self.assertEqual(cli.hechas, [(7, None), (8, None)])
        marcados = [l[5:] for l in c.llamadas if l[4] == ri.MARCAR]
        self.assertEqual(marcados, [["x-apple-reminder://A", "1", "", "4"], ["x-apple-reminder://B", "0", "", "4"]])
        # A los 60 s llega otra acción: se aplica y la foto sale ya, sin esperar los 5 min.
        reloj.t += ri.ACCIONES_CADA_S
        cli.acciones = [{"id": 9, "rid": "x-apple-reminder://A", "accion": "completar"}]
        self.assertEqual(revisar(cli, reloj, c), 2)
        self.assertEqual(len(cli.subidas), 2)
        # Ya leyó la foto: la acción 9 se busca en la lista de A.
        self.assertEqual([l[5:] for l in c.llamadas if l[4] == ri.MARCAR][-1], ["x-apple-reminder://A", "1", "Personal", "4"])

    def test_si_ya_no_existe_la_accion_queda_hecha_con_error(self):
        cli = ClienteFalso([{"id": 7, "rid": "x", "accion": "completar"}])
        revisar(cli, Reloj(), Corredor(codigo=1, stderr="Can't get object. (-1728)"))
        self.assertEqual(cli.hechas, [(7, "ya no existe en Recordatorios")])

    def test_sin_permiso_no_truena_y_anota_una_vez_por_hora(self):
        cli, reloj = ClienteFalso(), Reloj()
        c = Corredor(codigo=1, stderr="Not authorized to send Apple events to Reminders. (-1743)")
        with self.assertLogs("chasep", level="ERROR") as registro:
            self.assertIsNone(revisar(cli, reloj, c))
            reloj.t += ri.LEER_CADA_S
            revisar(cli, reloj, c)
            reloj.t += ri.ERROR_CADA_S
            revisar(cli, reloj, c)
        self.assertEqual(len(registro.output), 2)
        self.assertEqual(cli.subidas, [])

    def test_sin_conexion_no_truena(self):
        self.assertIsNone(revisar(ClienteFalso(falla=ErrorRed("sin red")), Reloj(), Corredor(FOTO)))
        reiniciar()
        self.assertIsNone(revisar(ClienteFalso(), Reloj(), Corredor(falla=subprocess.TimeoutExpired("osascript", 90))))

    def test_pedir_lectura(self):
        cli, reloj, c = ClienteFalso(), Reloj(), Corredor(FOTO)
        revisar(cli, reloj, c)
        reloj.t += 10
        ri.pedir_lectura()
        self.assertEqual(revisar(cli, reloj, c), 2)


    def test_en_su_hilo_no_detiene_el_bucle(self):
        import threading
        sigue = threading.Event()
        lento = Corredor(FOTO)

        def correr(args, **kw):
            sigue.wait(5)
            return lento(args, **kw)

        cli, reloj = ClienteFalso(), Reloj()
        self.assertIsNone(ri.revisar(cli, reloj, correr))  # arranca y regresa sin esperar a osascript
        reloj.t += 5
        self.assertIsNone(ri.revisar(cli, reloj, correr))  # sigue leyendo: no arranca otra
        sigue.set()
        for _ in range(100):
            if ri._trabajo.listo:
                break
            threading.Event().wait(0.02)
        self.assertEqual(ri.revisar(cli, reloj, correr), 2)  # la vuelta siguiente sube lo leído
        self.assertEqual(len(cli.subidas), 1)


if __name__ == "__main__":
    unittest.main()
