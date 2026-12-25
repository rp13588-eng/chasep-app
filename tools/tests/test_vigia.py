"""tools/vigia.py: la lista de vigilancias y la alerta a la app. Nada sale a la red: `enviar` es un doble."""
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import vigia  # noqa: E402


class Prueba(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.archivo = os.path.join(self.dir.name, "estado", "vigilancias.json")
        self.enviados = []

    def tearDown(self):
        self.dir.cleanup()

    def correr(self, *args, status=201):
        def enviar(c):
            self.enviados.append(c)
            return status
        out, err = io.StringIO(), io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            codigo = vigia.main(list(args), archivo=self.archivo, enviar=enviar)
        return codigo, out.getvalue().strip(), err.getvalue().strip()

    def datos(self):
        with open(self.archivo, encoding="utf-8") as f:
            return json.load(f)

    def agregar(self):
        return self.correr("agregar", "apple-pedido", "--que", "Pedido de Apple X", "--buscar", "from:apple.com X",
                           "--hasta", "correo de entrega")

    def test_sin_archivo_no_hay_vigilancias(self):
        self.assertEqual(self.correr("lista")[1], "SIN VIGILANCIAS ACTIVAS")

    def test_agregar_y_listar(self):
        self.assertEqual(self.agregar()[1], "AGREGADA apple-pedido")
        out = self.correr("lista")[1]
        self.assertIn("== apple-pedido", out)
        self.assertIn("Buscar en Spark: from:apple.com X", out)
        self.assertIn("Ya avisados (ids de correo): ninguno", out)
        self.assertEqual(self.agregar()[0], 1)  # no se repite
        self.assertEqual(self.correr("agregar", "Con Espacio", "--que", "q", "--buscar", "b", "--hasta", "h")[0], 1)

    def test_alertar_una_sola_vez_por_correo(self):
        self.agregar()
        c, out, _ = self.correr("alertar", "apple-pedido", "90001", "--titulo", "⚠️ Verifica tu pago", "--cuerpo", "Antes del 31",
                                "--link", "https://secure.store.apple.com/mx/shop/order/list/")
        self.assertEqual((c, out), (0, "AVISADO 90001 (nuevo)"))
        self.assertEqual(self.enviados, [{"id": "apple-pedido-90001", "titulo": "⚠️ Verifica tu pago", "cuerpo": "Antes del 31",
                                          "recordatorio": True, "link": "https://secure.store.apple.com/mx/shop/order/list/"}])
        self.assertEqual(self.correr("alertar", "apple-pedido", "90001", "--titulo", "x")[1], "YA AVISADO 90001")
        self.assertEqual(len(self.enviados), 1)
        self.assertEqual(self.datos()["vigilancias"][0]["vistos"], ["90001"])

    def test_si_el_worker_falla_no_queda_visto(self):
        self.agregar()

        def falla(c):
            raise vigia.ErrorVigia("sin red")
        with redirect_stderr(io.StringIO()):
            self.assertEqual(vigia.main(["alertar", "apple-pedido", "1", "--titulo", "t"], archivo=self.archivo, enviar=falla), 1)
        self.assertEqual(self.datos()["vigilancias"][0]["vistos"], [])

    def test_terminar_la_quita_de_la_lista(self):
        self.agregar()
        self.assertEqual(self.correr("terminar", "apple-pedido", "--motivo", "Llegó el correo de entrega")[1], "TERMINADA apple-pedido")
        self.assertEqual(self.correr("lista")[1], "SIN VIGILANCIAS ACTIVAS")
        self.assertEqual(self.correr("alertar", "apple-pedido", "2", "--titulo", "t")[0], 1)

    def test_id_de_alerta_valido_para_el_worker(self):
        self.assertEqual(vigia.id_alerta("apple", "AB 12/x"), "apple-ab-12-x")
        self.assertRegex(vigia.id_alerta("apple", "x" * 100), r"^[a-z0-9][a-z0-9_.-]{0,100}$")


if __name__ == "__main__":
    unittest.main()
