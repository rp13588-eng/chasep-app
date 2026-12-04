"""Pruebas de la importación de 30 días (6.1). Solo carpetas temporales: nunca ~/Claude ni el estado real."""
import contextlib
import io
import logging
import os
import shutil
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ciclo as modulo_ciclo  # noqa: E402
import importar  # noqa: E402
from unittest import mock  # noqa: E402
from escaneo import escanear  # noqa: E402
from servidor_falso import PruebaEnvio  # noqa: E402
from util import ts  # noqa: E402


def ahora_de_prueba() -> float:
    return time.time() + 120


class TestImportar(PruebaEnvio):
    def setUp(self):
        super().setUp()
        [self.salida] = self.carpetas("whatsapp_salida")
        self.carpetas_ = [self.salida]
        self.ahora = ahora_de_prueba()

    def pdf(self, nombre, cuando):
        """Un PDF de verdad (con miniatura) con esa fecha, en la carpeta de salida."""
        self.n_pdf = getattr(self, "n_pdf", 0) + 1  # contenido distinto en cada uno: el mismo SHA se tomaría por copia
        ruta = self.pdf_de(self.salida.ruta / nombre, 600 + self.n_pdf)
        os.utime(ruta, (cuando, cuando))
        return ruta

    def datos(self, card_id):
        return self.estado.tarjeta(card_id).datos

    def test_antes_del_corte_es_reenviada_y_despues_por_reenviar(self):
        self.pdf("Smartick_2026-11-25.pdf", ts(2026, 11, 25, 12))
        self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        importar.preparar(self.carpetas_, self.estado, self.ahora)
        self.assertEqual(self.datos("smartick-2026-11-25")["estado_inicial"], "reenviada")
        self.assertEqual(self.datos("smartick-2026-12-03")["estado_inicial"], "por_reenviar")
        self.assertTrue(self.datos("smartick-2026-11-25")["importado"])

    def test_importacion_deja_una_copia_vieja_en_el_dia_de_su_nombre(self):
        # La regla de siempre (en vivo, en cambio, iría arriba con su hora de llegada): el seco aprobado no cambia.
        self.pdf("Icebreakers_CHASEP_MEJAB_corte_2026-09-30.pdf", ts(2026, 11, 20, 12))
        importar.preparar(self.carpetas_, self.estado, self.ahora)
        self.assertEqual(self.datos("icebreakers-2026-09-30")["fecha"], "2026-09-30T12:00:00-06:00")

    def test_invitacion_vieja_va_solo_a_historial(self):
        self.escribir(self.salida.ruta / "Invitacion_Brindis_Ana_Perez.png", b"png", ts(2026, 11, 20, 12))
        self.escribir(self.salida.ruta / "Invitacion_Brindis_Luis_Mora.png", b"png2", ts(2026, 12, 3, 12))
        importar.preparar(self.carpetas_, self.estado, self.ahora)
        viejas = [i for i in self.tarjetas() if "Ana_Perez" in i]
        nuevas = [i for i in self.tarjetas() if "Luis_Mora" in i]
        self.assertEqual(self.datos(viejas[0])["en_bandeja"], False)
        self.assertEqual(self.datos(viejas[0])["estado_inicial"], "reenviada")
        self.assertEqual(self.datos(nuevas[0])["en_bandeja"], True)

    def test_x02_queda_por_reenviar(self):
        [reportes] = self.carpetas("reportes_salida")
        for nombre in ("01 Global por subterritorio X02.png", "02 Detalle X02.png"):
            self.escribir(reportes.ruta / "X02" / nombre, nombre.encode(), ts(2026, 12, 3, 18, 38))
        importar.preparar([reportes], self.estado, self.ahora)
        [card] = [i for i in self.tarjetas() if i.startswith("budget")]
        self.assertEqual(self.datos(card)["estado_inicial"], "por_reenviar")
        self.assertEqual(self.estado.tarjeta(card).tipo, "budget")

    def test_reporte_imprime_la_fecha_de_la_tarjeta(self):
        # La misma que verá la app: el X02 se generó el 3 de diciembre, pero su tarjeta es del 2.
        [reportes] = self.carpetas("reportes_salida")
        for nombre in ("01 Global por subterritorio X02.png", "02 Detalle X02.png"):
            self.escribir(reportes.ruta / "X02" / nombre, nombre.encode(), ts(2026, 12, 3, 18, 38))
        importar.preparar([reportes], self.estado, self.ahora)
        [card] = [i for i in self.tarjetas() if i.startswith("budget")]
        self.assertEqual(self.datos(card)["fecha"], "2026-12-02T18:38:00-06:00")
        texto = importar.reporte(self.estado, [reportes])
        self.assertIn("\n2026-12-02 18:38 · budget · %s · " % card, texto)
        self.assertNotIn("2026-12-03 18:38", texto)

    def test_seco_no_envia_y_escribe_reporte(self):
        self.pdf("Smartick_2026-11-25.pdf", ts(2026, 11, 25, 12))
        self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        self.escribir(self.salida.ruta / "Invitacion_Brindis_Ana_Perez.png", b"png", ts(2026, 11, 20, 12))
        self.pdf("Smartick_2026-10-01.pdf", ts(2026, 10, 1, 12))
        raiz = self.tmp / "raiz"
        ruta = importar.seco(self.carpetas_, raiz, self.ahora)
        self.assertEqual(ruta, raiz / "estado" / "importacion-seco.txt")
        self.assertEqual(self.srv.peticiones, [])
        self.assertFalse((raiz / "estado" / "watcher.sqlite3").exists())  # el estado real ni se crea
        texto = ruta.read_text(encoding="utf-8")
        self.assertIn("smartick · por_reenviar: 1", texto)
        self.assertIn("smartick · reenviada: 1", texto)
        self.assertIn("invitaciones · reenviada: 1", texto)
        self.assertIn("smartick-2026-12-03 · Smartick · 3 dic · 1 archivos · por_reenviar · bandeja", texto)
        self.assertIn("historial", texto)
        self.assertIn("Smartick_2026-12-03.pdf", texto)  # los archivos de lo que se reenvía
        self.assertIn("MB a subir", texto)
        self.assertIn("whatsapp_salida: 1", texto)  # el archivo anterior a DESDE, solo como conteo
        self.assertNotIn("Smartick_2026-10-01", texto)

    def test_real_dos_veces_no_duplica(self):
        self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        self.pdf("Smartick_2026-11-25.pdf", ts(2026, 11, 25, 12))
        importar.real(self.carpetas_, self.estado, self.cliente, self.ahora, salida=lambda *_: None)
        ids = sorted(p.json()["id"] for p in self.srv.de("POST"))
        puts, posts = len(self.srv.de("PUT")), len(self.srv.de("POST"))
        self.assertEqual(ids, ["smartick-2026-11-25", "smartick-2026-12-03"])
        self.assertGreater(puts, 0)
        importar.real(self.carpetas_, self.estado, self.cliente, self.ahora, salida=lambda *_: None)
        self.assertEqual(len(self.srv.de("PUT")), puts)
        self.assertEqual(len(self.srv.de("POST")), posts)
        self.assertEqual(self.tarjetas(), ids)

    def test_real_pone_marca_importacion_hecha_y_manda_los_campos(self):
        self.pdf("Smartick_2026-11-25.pdf", ts(2026, 11, 25, 12))
        self.assertIsNone(self.estado.marca("importacion_hecha"))
        mensajes = []
        importar.real(self.carpetas_, self.estado, self.cliente, self.ahora, salida=mensajes.append)
        self.assertIsNotNone(self.estado.marca("importacion_hecha"))
        [post] = self.srv.de("POST")
        cuerpo = post.json()
        self.assertEqual((cuerpo["estado_inicial"], cuerpo["importado"]), ("reenviada", True))
        self.assertTrue(any("Enviando 1/1 · smartick-2026-11-25 (1 archivos)" in m for m in mensajes))
        self.assertNotIn("token", " ".join(mensajes).lower())

    def test_excluir_deja_los_archivos_ignorados(self):
        pdf = self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        self.pdf("Smartick_2026-12-02.pdf", ts(2026, 12, 2, 12))
        importar.real(self.carpetas_, self.estado, self.cliente, self.ahora, excluir=["smartick-2026-12-03"],
                      salida=lambda *_: None)
        self.assertEqual(self.tarjetas(), ["smartick-2026-12-02"])
        self.assertEqual([p.json()["id"] for p in self.srv.de("POST")], ["smartick-2026-12-02"])
        a = self.estado.archivo(pdf)
        self.assertEqual((a.situacion, a.card_id), ("ignorado", None))
        # el modo vivo no lo lista después, ni siquiera pasado el tiempo de estabilidad
        self.assertEqual(escanear(self.carpetas_, self.estado, self.ahora + 100, "vivo"), [])
        self.assertEqual(self.tarjetas(), ["smartick-2026-12-02"])

    def test_reporte_avisa_el_titulo_que_se_recorta_al_enviar(self):
        self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        importar.preparar(self.carpetas_, self.estado, self.ahora)
        t = self.estado.tarjeta("smartick-2026-12-03")
        self.estado.guardar_tarjeta(t._replace(datos=dict(t.datos, titulo="x" * 201)))
        texto = importar.reporte(self.estado, self.carpetas_)
        self.assertIn("⚠ título de más de 200 caracteres (se recorta a 200 al enviar)", texto)
        self.assertNotIn("el Worker lo recorta", texto)  # el Worker no recorta: respondería 400

    def correr_main(self, api, *flags):
        """`main(["--real", …])` con todo lo real sustituido: ni Llavero, ni sync.log, ni estado real, ni red."""
        estado_db, sync_log = self.tmp / "otra-raiz" / "estado" / "watcher.sqlite3", self.tmp / "otra-raiz" / "sync.log"
        estado_db.parent.mkdir(parents=True)
        salida, errores = io.StringIO(), io.StringIO()
        with mock.patch.object(importar, "API_BASE", api), mock.patch.object(importar, "ESTADO_DB", estado_db), \
                mock.patch.object(importar, "SYNC_LOG", sync_log), \
                mock.patch.object(importar, "leer_token", return_value="token-de-prueba") as leer_token, \
                mock.patch.object(importar, "ClienteAPI") as cliente_api, \
                mock.patch.object(importar, "real", return_value=0) as real, \
                mock.patch.object(importar.chasep_watcher, "configurar_registro",
                                  return_value=logging.NullHandler()) as registro, \
                contextlib.redirect_stdout(salida), contextlib.redirect_stderr(errores):
            rc = importar.main(["--real", *flags])
        return rc, salida.getvalue(), errores.getvalue(), estado_db, (leer_token, cliente_api, real, registro)

    def test_real_se_niega_si_la_api_no_es_la_de_produccion(self):
        rc, salida, errores, estado_db, (leer_token, cliente_api, real, registro) = self.correr_main(
            "http://localhost:8787")
        self.assertNotEqual(rc, 0)
        self.assertIn("API: http://localhost:8787", salida)
        self.assertIn("Estado: %s" % estado_db, salida)
        self.assertIn("no es la de producción", errores)
        self.assertIn("--ensayo", errores)
        for no_tocado in (leer_token, cliente_api, real, registro):  # ni el Llavero, ni la red, ni sync.log
            no_tocado.assert_not_called()
        self.assertFalse(estado_db.exists())  # ni el estado

    def test_real_dice_a_que_api_y_estado_manda(self):
        produccion = "https://chasep-reportes.chasep13588.workers.dev"
        for api, flags in ((produccion, ()), ("http://localhost:8787", ("--ensayo",))):
            with self.subTest(api=api):
                rc, salida, errores, estado_db, (_, cliente_api, real, _) = self.correr_main(api, *flags)
                self.assertEqual(rc, 0)
                self.assertEqual(errores, "")
                self.assertIn("API: %s" % api, salida)
                self.assertIn("Estado: %s" % estado_db, salida)
                cliente_api.assert_called_once_with(api, "token-de-prueba")
                real.assert_called_once()
            shutil.rmtree(self.tmp / "otra-raiz")

    def test_ayuda_documenta_ensayo(self):
        salida = io.StringIO()
        with contextlib.redirect_stdout(salida), self.assertRaises(SystemExit):
            importar.main(["--help"])
        self.assertIn("--ensayo", salida.getvalue())

    def test_real_no_pone_marca_si_quedan_archivos_sin_agrupar(self):
        self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        mensajes = []
        with mock.patch.object(modulo_ciclo, "reservados", side_effect=OSError("EIO")), \
                self.assertLogs("chasep", "INFO") as registro:
            rc = importar.real(self.carpetas_, self.estado, self.cliente, self.ahora, salida=mensajes.append)
        self.assertEqual(rc, 1)
        self.assertIsNone(self.estado.marca("importacion_hecha"))
        self.assertTrue(any("SIN AGRUPAR Smartick_2026-12-03.pdf" in m for m in mensajes))
        self.assertIn("SIN AGRUPAR Smartick_2026-12-03.pdf", "\n".join(registro.output))

    def test_seco_avisa_archivos_sin_agrupar(self):
        self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        with mock.patch.object(modulo_ciclo, "reservados", side_effect=OSError("EIO")), self.assertLogs("chasep"):
            ruta = importar.seco(self.carpetas_, self.tmp / "raiz", self.ahora)
        texto = ruta.read_text(encoding="utf-8")
        self.assertIn("⚠ Archivos sin agrupar: 1", texto)
        self.assertIn("Smartick_2026-12-03.pdf", texto)

    def test_excluir_una_tarjeta_ya_enviada_avisa(self):
        pdf = self.pdf("Smartick_2026-12-03.pdf", ts(2026, 12, 3, 12))
        importar.real(self.carpetas_, self.estado, self.cliente, self.ahora, salida=lambda *_: None)
        peticiones = len(self.srv.peticiones)
        mensajes = []
        with self.assertLogs("chasep", "INFO") as registro:
            importar.real(self.carpetas_, self.estado, self.cliente, self.ahora,
                          excluir=["smartick-2026-12-03"], salida=mensajes.append)
        aviso = ("AVISO smartick-2026-12-03 ya está en el servidor; para quitarla: npx wrangler d1 execute "
                 "chasep-reportes --remote --command \"delete from cards where id='smartick-2026-12-03'\"")
        self.assertIn(aviso, mensajes)
        self.assertIn(aviso, "\n".join(registro.output))
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(self.estado.archivo(pdf).situacion, "ignorado")
        self.assertEqual(len(self.srv.peticiones), peticiones)  # no se pidió nada al servidor


if __name__ == "__main__":
    unittest.main()
