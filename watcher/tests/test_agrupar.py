"""Pruebas de la agrupación: versiones, duplicados, ventana de 10 min, espera sin grupo y textos."""
import sqlite3
import sys
import threading
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agrupar import asignar, asignar_texto, leer_texto  # noqa: E402
from constantes import MX  # noqa: E402
from escaneo import escanear  # noqa: E402
from estado import Estado  # noqa: E402
from tipos import clasificar  # noqa: E402
from util import PruebaWatcher, sha, ts  # noqa: E402

X02 = "01 Global por subterritorio X02.png"


def clasif_de(listo):
    return clasificar(listo.ruta.name, listo.carpeta, datetime.fromtimestamp(listo.tiempo, MX))


class TestAgrupar(PruebaWatcher):
    def test_versiones_en_subcarpetas_quedan_en_una_tarjeta(self):
        [reportes] = self.carpetas("reportes_salida")
        for sub, hora, contenido in (("p4", (18, 38), b"v-18:38"), ("p7/imagenes", (19, 5), b"v-19:05"),
                                     ("X02/imagenes", (19, 59), b"v-19:59")):
            self.escribir(reportes.ruta / sub / X02, contenido, ts(2026, 12, 3, *hora))
        ahora = ts(2026, 12, 3, 20, 30)
        ids = self.asignar(self.listos([reportes], ahora), ahora)
        self.assertEqual(set(ids.values()), {"budget-X-2026-12-02"})
        self.assertEqual(self.tarjetas(), ["budget-X-2026-12-02"])
        [m] = self.estado.miembros("budget-X-2026-12-02")
        self.assertEqual((m.nombre_norm, m.nombre), ("Global por subterritorio X02.png", X02))
        self.assertEqual(Path(m.ruta), reportes.ruta / "X02" / "imagenes" / X02)
        self.assertEqual((m.sha256, m.tiempo), (sha(b"v-19:59"), ts(2026, 12, 3, 19, 59)))

    def test_version_vieja_que_llega_despues_no_reemplaza(self):
        [reportes] = self.carpetas("reportes_salida")
        self.escribir(reportes.ruta / "p4" / X02, b"v-18:38", ts(2026, 12, 3, 18, 38))
        self.escribir(reportes.ruta / "X02" / X02, b"v-19:59", ts(2026, 12, 3, 19, 59))
        ahora = ts(2026, 12, 3, 20, 30)
        self.asignar(list(reversed(self.listos([reportes], ahora))), ahora)  # la nueva primero
        [m] = self.estado.miembros("budget-X-2026-12-02")
        self.assertEqual(m.sha256, sha(b"v-19:59"))

    def test_copia_en_dos_carpetas_no_duplica(self):
        salida, bootcamp = self.carpetas("whatsapp_salida", "bootcamp")
        original = self.escribir(bootcamp.ruta / "Bootcamp_corte_2026-11-30.png", b"PNG-corte", ts(2026, 11, 30, 18, 5))
        copia = self.escribir(salida.ruta / "Bootcamp_corte_2026-11-30.png", b"PNG-corte", ts(2026, 11, 30, 18, 6))
        renombrada = self.escribir(salida.ruta / "corte bootcamp.png", b"PNG-corte", ts(2026, 11, 30, 18, 7))
        ahora = ts(2026, 11, 30, 18, 30)
        ids = self.asignar(self.listos([salida, bootcamp], ahora), ahora)
        card = "bootcamp_corte-2026-11-30"
        self.assertEqual(ids, {original: card, copia: card, renombrada: card})
        self.assertEqual(self.tarjetas(), [card])
        [m] = self.estado.miembros(card)
        self.assertEqual(Path(m.ruta), original)  # la copia, aunque sea más nueva, no lo reemplaza
        for p in (copia, renombrada):
            a = self.estado.archivo(p)
            self.assertEqual((a.situacion, a.card_id, a.sha256), ("listo", card, sha(b"PNG-corte")))

    def test_copia_que_seria_otros_es_duplicado(self):
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF-compras", ts(2026, 12, 2, 9, 0))
        ahora = ts(2026, 12, 2, 9, 1)
        self.asignar(self.listos([salida], ahora), ahora)
        # La misma compra con otro nombre: sola sería "otros", pero su SHA ya está en una tarjeta.
        copia = self.escribir(salida.ruta / "compras de hoy.pdf", b"%PDF-compras", ts(2026, 12, 2, 9, 30))
        ahora = ts(2026, 12, 2, 9, 32)
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(self.asignar(self.listos([salida], ahora), ahora), {copia: "compras-2026-12-02"})
        self.assertIn("INFO:chasep:DUPLICADO compras de hoy.pdf = compras-2026-12-02", registro.output)
        self.assertEqual(self.tarjetas(), ["compras-2026-12-02"])

    def test_flyer_despues_del_meta_del_ponente_crea_su_tarjeta(self):
        salida, flyers = self.carpetas("whatsapp_salida", "tmr_flyers")
        a_ponente = {"id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes",
                     "titulo": "TMR · mensaje a Ana Perez", "fecha": "2026-12-05T10:00:00-06:00",
                     "archivos": ["flyer_ana.png"]}
        self.escribir(salida.ruta / "flyer_ana.png", b"flyer", ts(2026, 12, 5, 10, 0))
        self.escribir_meta(salida.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 5, 10, 0))
        self.ciclo([salida, flyers], ts(2026, 12, 5, 10, 1))
        del_meta = "tmr_ponentes-ana_perez-2026-12-07"
        self.assertEqual(self.tarjetas(), [del_meta])
        self.enviada(del_meta)
        antes = (self.estado.tarjeta(del_meta), self.estado.miembros(del_meta))
        # Luego llega a su carpeta el mismo flyer: es el envío a CHASEP GLOBAL, de otro tipo; no es una copia.
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer", ts(2026, 12, 5, 11, 0))
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(self.ciclo([salida, flyers], ts(2026, 12, 5, 11, 1)), {flyer: "tmr_flyer-2026-12-07"})
        self.assertNotIn("DUPLICADO", "\n".join(registro.output))
        [m] = self.estado.miembros("tmr_flyer-2026-12-07")
        self.assertEqual((Path(m.ruta), m.sha256), (flyer, sha(b"flyer")))
        self.assertEqual((self.estado.tarjeta(del_meta), self.estado.miembros(del_meta)), antes)  # no cambia
        self.assertEqual(self.pendientes(), ["tmr_flyer-2026-12-07"])
        # Otra copia del flyer en su carpeta sí es copia: su SHA ya está en una tarjeta de su tipo.
        otra = self.escribir(flyers.ruta / "Flyer_TMR_2026-12-07.png", b"flyer", ts(2026, 12, 5, 11, 5))
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(self.ciclo([salida, flyers], ts(2026, 12, 5, 11, 6)), {otra: "tmr_flyer-2026-12-07"})
        self.assertIn("INFO:chasep:DUPLICADO Flyer_TMR_2026-12-07.png = tmr_flyer-2026-12-07", registro.output)
        self.assertEqual(len(self.estado.miembros("tmr_flyer-2026-12-07")), 1)

    def test_copia_de_una_version_anterior_no_cambia_la_tarjeta(self):
        salida, bootcamp = self.carpetas("whatsapp_salida", "bootcamp")
        corte = self.escribir(bootcamp.ruta / "Bootcamp_corte_2026-11-30.png", b"PNG v1", ts(2026, 11, 30, 18, 5))
        ahora = ts(2026, 11, 30, 18, 6)
        self.asignar(self.listos([bootcamp], ahora), ahora)
        self.escribir(corte, b"PNG v2", ts(2026, 11, 30, 18, 20))  # la tarea lo corrige
        ahora = ts(2026, 11, 30, 18, 21)
        self.asignar(self.listos([bootcamp], ahora), ahora)
        # Llega a salida una copia de la versión anterior: esa tarjeta ya tuvo su SHA y no regresa a v1.
        copia = self.escribir(salida.ruta / "Bootcamp_corte_2026-11-30.png", b"PNG v1", ts(2026, 11, 30, 18, 30))
        ahora = ts(2026, 11, 30, 18, 31)
        card = "bootcamp_corte-2026-11-30"
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(self.asignar(self.listos([salida, bootcamp], ahora), ahora), {copia: card})
        self.assertIn("INFO:chasep:DUPLICADO Bootcamp_corte_2026-11-30.png = %s" % card, registro.output)
        [m] = self.estado.miembros(card)
        self.assertEqual(m.sha256, sha(b"PNG v2"))

    def test_sin_clave_se_une_a_su_tipo_en_10_min(self):
        [smartick] = self.carpetas("smartick")
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        html = self.escribir(smartick.ruta / "Smartick_dashboard.html", b"<html>", ts(2026, 12, 2, 21, 43))
        ahora = ts(2026, 12, 2, 21, 44)
        ids = self.asignar(self.listos([smartick], ahora), ahora)
        self.assertEqual(ids[html], "smartick-2026-12-02")
        self.assertEqual(sorted(m.nombre for m in self.estado.miembros("smartick-2026-12-02")),
                         ["Smartick_2026-12-02.pdf", "Smartick_dashboard.html"])

    def test_sin_clave_fuera_de_la_ventana_no_se_une(self):
        [smartick] = self.carpetas("smartick")
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        html = self.escribir(smartick.ruta / "Smartick_dashboard.html", b"<html>", ts(2026, 12, 2, 21, 50, 1))
        ahora = ts(2026, 12, 2, 21, 52)
        ids = self.asignar(self.listos([smartick], ahora), ahora)
        self.assertEqual(ids[html], "smartick-20261202-2150")

    def test_sin_clave_sin_grupo_espera_60_s(self):
        [smartick] = self.carpetas("smartick")
        html = self.escribir(smartick.ruta / "Smartick_dashboard.html", b"<html>", ts(2026, 12, 2, 21, 43))
        [listo] = self.listos([smartick], ts(2026, 12, 2, 21, 43, 59))
        clasif = clasif_de(listo)
        self.assertIsNone(asignar(listo, sha(b"<html>"), clasif, self.estado, ts(2026, 12, 2, 21, 43, 59)))
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(self.estado.archivo(html).situacion, "esperando")
        self.assertEqual(asignar(listo, sha(b"<html>"), clasif, self.estado, ts(2026, 12, 2, 21, 44)),
                         "smartick-20261202-2143")

    def test_un_archivo_suelto_espera_la_gracia_del_meta(self):
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 9, 0))
        [listo] = self.listos([salida], ts(2026, 12, 2, 9, 0, 29))
        clasif = clasif_de(listo)
        self.assertIsNone(asignar(listo, sha(b"%PDF"), clasif, self.estado, ts(2026, 12, 2, 9, 0, 29)))
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(asignar(listo, sha(b"%PDF"), clasif, self.estado, ts(2026, 12, 2, 9, 0, 30)),
                         "compras-2026-12-02")

    def test_otros_se_agrupan_por_10_min(self):
        [salida] = self.carpetas("whatsapp_salida")
        png = self.escribir(salida.ruta / "prueba.png", b"png", ts(2026, 11, 19, 10, 57))
        pdf = self.escribir(salida.ruta / "prueba.pdf", b"pdf", ts(2026, 11, 19, 10, 58))
        ahora = ts(2026, 11, 19, 11, 0)
        ids = self.asignar(self.listos([salida], ahora), ahora)
        self.assertEqual(ids, {png: "otros-20261119-1057", pdf: "otros-20261119-1057"})
        datos = self.estado.tarjeta("otros-20261119-1057").datos
        self.assertEqual((datos["titulo"], datos["fecha"]), ("prueba.png", "2026-11-19T10:57:00-06:00"))

    def test_vivo_agrupa_con_la_hora_de_la_copia(self):
        [salida] = self.carpetas("whatsapp_salida")
        # Finder conserva el mtime de origen; en vivo cuenta la hora en que llegó la copia (su ctime).
        copia = self.escribir(salida.ruta / "prueba.pdf", b"copia", ts(2026, 10, 1, 9, 0))
        llegada = time.time()
        escanear([salida], self.estado, llegada, "vivo")
        [listo] = escanear([salida], self.estado, llegada + 10, "vivo")
        self.assertAlmostEqual(listo.tiempo, llegada, delta=5)
        ids = self.asignar([listo], llegada + 61)  # pasada la espera sin grupo
        hora = datetime.fromtimestamp(listo.tiempo, MX)
        self.assertEqual(ids, {copia: "otros-" + hora.strftime("%Y%m%d-%H%M")})
        datos = self.estado.tarjeta(ids[copia]).datos
        self.assertEqual(datos["fecha"], hora.isoformat(timespec="seconds"))

    def llega_hoy(self, carpeta, nombre: str, contenido: bytes, mtime=None):
        """Escribe el archivo ahora (su ctime es la llegada) y lo devuelve ya estable, como en el ciclo vivo."""
        ruta = self.escribir(carpeta.ruta / nombre, contenido, mtime)
        llegada = time.time()
        escanear([carpeta], self.estado, llegada, "vivo")
        [listo] = escanear([carpeta], self.estado, llegada + 10, "vivo")
        return ruta, listo

    def test_vivo_copia_de_un_reporte_viejo_va_arriba_con_la_hora_de_llegada(self):
        [salida] = self.carpetas("whatsapp_salida")
        # Una copia del corte del 30-sep que llega hoy (Finder conserva el mtime de origen).
        pdf, listo = self.llega_hoy(salida, "Icebreakers_CHASEP_MEJAB_corte_2026-09-30.pdf", b"%PDF-copia",
                                    ts(2026, 9, 30, 9, 0))
        ids = self.asignar([listo], listo.tiempo + 31)  # pasada la gracia del meta
        self.assertEqual(ids, {pdf: "icebreakers-2026-09-30"})
        datos = self.estado.tarjeta("icebreakers-2026-09-30").datos
        llegada = datetime.fromtimestamp(listo.tiempo, MX)
        self.assertEqual(datos["fecha"], llegada.isoformat(timespec="seconds"))
        self.assertEqual(datos["titulo"], "Icebreakers · corte 30 sep")  # el nombre sigue diciendo de qué corte es

    def test_vivo_fecha_de_ayer_en_el_nombre_queda_en_ayer_con_la_hora_de_llegada(self):
        [salida] = self.carpetas("whatsapp_salida")
        ayer = datetime.now(MX).date() - timedelta(days=1)
        # Como el X02 regenerado al día siguiente.
        png, listo = self.llega_hoy(salida, "V3_Global_Subterritorios_X%02d.png" % ayer.day, b"png-regenerado")
        card = "budget-X-%s" % ayer.isoformat()
        self.assertEqual(self.asignar([listo], listo.tiempo + 31), {png: card})
        llegada = datetime.fromtimestamp(listo.tiempo, MX)
        self.assertEqual(self.estado.tarjeta(card).datos["fecha"],
                         datetime.combine(ayer, llegada.timetz()).isoformat(timespec="seconds"))

    def test_archivo_sin_tipo_se_ignora_y_se_registra(self):
        [bootcamp] = self.carpetas("bootcamp")
        p = self.escribir(bootcamp.ruta / "notas de la junta.pdf", b"%PDF", ts(2026, 11, 30, 9, 0))
        ahora = ts(2026, 11, 30, 9, 5)
        [listo] = self.listos([bootcamp], ahora)
        self.assertIsNone(clasif_de(listo))
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar(listo, sha(b"%PDF"), None, self.estado, ahora))
        self.assertIn("IGNORADO notas de la junta.pdf", "\n".join(registro.output))
        self.assertEqual(self.estado.archivo(p).situacion, "ignorado")
        self.assertEqual(self.listos([bootcamp], ahora + 60), [])

    def test_tarjeta_automatica_lleva_sus_datos(self):
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Invitacion_Cena_VIP_Ana_Perez.png", b"png", ts(2026, 11, 23, 12, 0))
        ahora = ts(2026, 11, 23, 12, 5)
        self.asignar(self.listos([salida], ahora), ahora)
        card = "invitaciones-Cena_VIP-Ana_Perez-2026-11-23"
        t = self.estado.tarjeta(card)
        self.assertEqual((t.tipo, t.clave, t.primer_tiempo, t.ultimo_tiempo, t.meta_ruta),
                         ("invitaciones", "Cena_VIP-Ana_Perez-2026-11-23", ts(2026, 11, 23, 12, 0),
                          ts(2026, 11, 23, 12, 0), None))
        self.assertEqual(t.datos, {
            "titulo": "Invitación Cena VIP · Ana Perez",
            "fecha": "2026-11-23T12:00:00-06:00",
            "generado": "2026-11-23T12:00:00-06:00",
            "variables": {"fecha": "23 nov 2026", "nombre": "Invitacion_Cena_VIP_Ana_Perez.png"},
            "persona": "Ana Perez",
            "pie": None, "texto_extra": None, "destinos": None, "kpi": None, "link": None,
            "confirmacion": False, "reemplaza": [],
        })
        [m] = self.estado.miembros(card)
        self.assertEqual((m.mime, m.bytes), ("image/png", 3))
        self.assertEqual(self.pendientes(), [card])

    def test_actualizar_conserva_llaves_que_no_conoce(self):
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        ahora = ts(2026, 12, 2, 21, 41)
        self.asignar(self.listos([salida], ahora), ahora)
        t = self.estado.tarjeta("smartick-2026-12-02")
        self.estado.guardar_tarjeta(t._replace(datos={**t.datos, "estado_inicial": "reenviada", "en_bandeja": False}))
        self.escribir(salida.ruta / "Smartick_dashboard.html", b"<html>", ts(2026, 12, 2, 21, 42))
        self.escribir(salida.ruta / "resumen.txt", b"Resumen", ts(2026, 12, 2, 21, 42))
        ahora = ts(2026, 12, 2, 21, 45)
        self.asignar(self.listos([salida], ahora), ahora)
        datos = self.estado.tarjeta("smartick-2026-12-02").datos
        self.assertEqual((datos["estado_inicial"], datos["en_bandeja"], datos["pie"]), ("reenviada", False, "Resumen"))
        self.assertEqual(len(self.estado.miembros("smartick-2026-12-02")), 2)

    def test_texto_del_mismo_directorio_va_al_pie(self):
        smartick, salida = self.carpetas("smartick", "whatsapp_salida")
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        # Otra tarjeta, más cerca en el tiempo pero en otra carpeta: no cuenta.
        self.escribir(salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF-compras", ts(2026, 12, 2, 21, 41))
        resumen = self.escribir(smartick.ruta / "resumen.txt", "Resumen del día\n✅ 12 alumnos\n".encode("utf-8"),
                                ts(2026, 12, 2, 21, 41))
        ahora = ts(2026, 12, 2, 21, 45)
        with self.assertLogs("chasep", "INFO") as registro:
            ids = self.asignar(self.listos([smartick, salida], ahora), ahora)
        self.assertEqual(ids[resumen], "smartick-2026-12-02")
        self.assertEqual(self.estado.tarjeta("smartick-2026-12-02").datos["pie"], "Resumen del día\n✅ 12 alumnos")
        # Misma línea que cualquier archivo: el tipo es el de la tarjeta a la que se unió.
        self.assertIn("INFO:chasep:CLASIFICADO resumen.txt tipo=smartick card=smartick-2026-12-02", registro.output)
        self.assertIsNone(self.estado.tarjeta("compras-2026-12-02").datos["pie"])

    def test_texto_va_a_la_tarjeta_mas_cercana(self):
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"a", ts(2026, 12, 2, 10, 0))
        self.escribir(salida.ruta / "Icebreakers_CHASEP_MEJAB_corte_2026-12-02.pdf", b"b", ts(2026, 12, 2, 10, 6))
        caption = self.escribir(salida.ruta / "caption.txt", "Corte de Icebreakers".encode("utf-8"),
                                ts(2026, 12, 2, 10, 5))
        self.escribir(salida.ruta / "whatsapp.txt", "Texto aparte".encode("utf-8"), ts(2026, 12, 2, 10, 5))
        ahora = ts(2026, 12, 2, 10, 10)
        ids = self.asignar(self.listos([salida], ahora), ahora)
        self.assertEqual(ids[caption], "icebreakers-2026-12-02")
        datos = self.estado.tarjeta("icebreakers-2026-12-02").datos
        self.assertEqual((datos["pie"], datos["texto_extra"]), ("Corte de Icebreakers", "Texto aparte"))
        self.assertIsNone(self.estado.tarjeta("compras-2026-12-02").datos["pie"])

    def test_texto_espera_a_su_tarjeta(self):
        [smartick] = self.carpetas("smartick")
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        resumen = self.escribir(smartick.ruta / "resumen.txt", b"Resumen", ts(2026, 12, 2, 21, 40))
        # A los 15 s el PDF todavía espera la gracia del meta y el texto no tiene tarjeta: espera, no se pierde.
        ahora = ts(2026, 12, 2, 21, 40, 15)
        ids = self.asignar(self.listos([smartick], ahora), ahora)
        self.assertEqual(set(ids.values()), {None})
        self.assertEqual(self.estado.archivo(resumen).situacion, "esperando")
        ahora = ts(2026, 12, 2, 21, 40, 45)
        ids = self.asignar(escanear([smartick], self.estado, ahora, "importacion"), ahora)
        self.assertEqual(ids[resumen], "smartick-2026-12-02")
        self.assertEqual(self.estado.tarjeta("smartick-2026-12-02").datos["pie"], "Resumen")

    def test_texto_sin_tarjeta_en_10_min_se_ignora_y_se_registra(self):
        [smartick] = self.carpetas("smartick")
        resumen = self.escribir(smartick.ruta / "resumen.txt", b"Resumen", ts(2026, 12, 2, 21, 40))
        [listo] = self.listos([smartick], ts(2026, 12, 2, 21, 41))
        self.assertIsNone(asignar_texto(listo, "pie", "Resumen", self.estado, ts(2026, 12, 2, 21, 49, 59)))
        self.assertEqual(self.estado.archivo(resumen).situacion, "esperando")
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_texto(listo, "pie", "Resumen", self.estado, ts(2026, 12, 2, 21, 50)))
        self.assertIn("IGNORADO resumen.txt", "\n".join(registro.output))
        self.assertEqual(self.estado.archivo(resumen).situacion, "ignorado")

    def test_texto_cp1252_se_lee(self):
        [smartick] = self.carpetas("smartick")
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        self.escribir(smartick.ruta / "resumen.txt", "Resumen del día".encode("cp1252"), ts(2026, 12, 2, 21, 41))
        ahora = ts(2026, 12, 2, 21, 45)
        self.asignar(self.listos([smartick], ahora), ahora)
        self.assertEqual(self.estado.tarjeta("smartick-2026-12-02").datos["pie"], "Resumen del día")

    # ---------- una llamada escribe todo o nada ----------

    def test_falla_a_media_asignacion_no_deja_nada(self):
        [salida] = self.carpetas("whatsapp_salida")
        p = self.escribir(salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 9, 0))
        ahora = ts(2026, 12, 2, 9, 1)
        [listo] = self.listos([salida], ahora)
        antes = self.volcado()
        with mock.patch.object(self.estado, "marcar_pendiente", side_effect=sqlite3.OperationalError("disco lleno")):
            with self.assertRaises(sqlite3.OperationalError):
                asignar(listo, sha(b"%PDF"), clasif_de(listo), self.estado, ahora)
        self.assertEqual(self.volcado(), antes)  # ni tarjeta, ni miembro, ni SHA
        self.assertIsNone(self.estado.card_de_sha(sha(b"%PDF")))
        self.assertEqual(self.estado.archivo(p).situacion, "esperando")
        # El siguiente ciclo lo vuelve a intentar: entra a su tarjeta y a la cola, sin salir como copia de sí mismo.
        ahora = ts(2026, 12, 2, 9, 2)
        with self.assertLogs("chasep", "INFO") as registro:
            ids = self.asignar(escanear([salida], self.estado, ahora, "importacion"), ahora)
        self.assertEqual(ids, {p: "compras-2026-12-02"})
        self.assertNotIn("DUPLICADO", "\n".join(registro.output))
        self.assertEqual(len(self.estado.miembros("compras-2026-12-02")), 1)
        self.assertEqual(self.pendientes(), ["compras-2026-12-02"])

    def test_falla_a_media_de_un_texto_no_deja_nada(self):
        [smartick] = self.carpetas("smartick")
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        resumen = self.escribir(smartick.ruta / "resumen.txt", b"Resumen", ts(2026, 12, 2, 21, 41))
        ahora = ts(2026, 12, 2, 21, 45)
        listos = self.listos([smartick], ahora)
        self.asignar([l for l in listos if l.ruta != resumen], ahora)
        [del_texto] = [l for l in listos if l.ruta == resumen]
        antes = self.volcado()
        with mock.patch.object(self.estado, "marcar_pendiente", side_effect=sqlite3.OperationalError("disco lleno")):
            with self.assertRaises(sqlite3.OperationalError):
                asignar_texto(del_texto, "pie", "Resumen", self.estado, ahora)
        self.assertEqual(self.volcado(), antes)  # el pie no quedó puesto y el texto sigue esperando
        self.assertIsNone(self.estado.tarjeta("smartick-2026-12-02").datos["pie"])

    def test_dos_procesos_esperan_su_turno(self):
        # El watcher (launchd) e importar.py --real usan el mismo archivo. Aquí un hilo con su propio Estado hace
        # de ese otro proceso: mientras escribe, `asignar` espera su turno en vez de fallar con "database is locked".
        [salida] = self.carpetas("whatsapp_salida")
        self.escribir(salida.ruta / "Compras_CHASEP_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 9, 0))
        ahora = ts(2026, 12, 2, 9, 1)
        [listo] = self.listos([salida], ahora)
        ocupado, tiempos, fallas = threading.Event(), {}, []

        def otro_proceso():
            otro = Estado(self.ruta_db)
            try:
                with otro.transaccion():
                    otro.poner_marca("otro_proceso", "escribió")  # ya tiene el candado de escritura
                    tiempos["tomado"] = time.monotonic()
                    ocupado.set()
                    time.sleep(0.5)
                    tiempos["soltando"] = time.monotonic()
            except BaseException as e:
                fallas.append(e)
            finally:
                ocupado.set()
                otro.con.close()

        hilo = threading.Thread(target=otro_proceso)
        hilo.start()
        self.addCleanup(hilo.join)
        self.assertTrue(ocupado.wait(2))
        card = asignar(listo, sha(b"%PDF"), clasif_de(listo), self.estado, ahora)
        fin = time.monotonic()
        hilo.join()
        self.assertEqual(fallas, [])
        self.assertEqual(card, "compras-2026-12-02")
        self.assertGreaterEqual(fin, tiempos["soltando"])  # terminó hasta que el otro soltó el archivo
        self.assertTrue(0.4 <= fin - tiempos["tomado"] < 2, fin - tiempos["tomado"])
        self.assertEqual(self.tarjetas(), ["compras-2026-12-02"])
        self.assertEqual(self.estado.marca("otro_proceso"), "escribió")  # lo del otro también quedó

    def test_texto_utf8_con_y_sin_bom(self):
        con_bom = self.escribir(self.tmp / "a.txt", "﻿Resumen del día\r\nLínea 2".encode("utf-8"))
        sin_bom = self.escribir(self.tmp / "b.txt", "Resumen del día".encode("utf-8"))
        self.assertEqual(leer_texto(con_bom), "Resumen del día\nLínea 2")
        self.assertEqual(leer_texto(sin_bom), "Resumen del día")

    # ---------- lo que se une a la tarjeta de un meta se queda ----------

    def test_meta_rehecho_conserva_lo_que_se_unio_por_clave(self):
        salida, reportes = self.carpetas("whatsapp_salida", "reportes_salida")
        png, pdf = "V3_Global_Subterritorios_X09.png", "Corte_Budget_CHASEP_X09_2026-12-09.pdf"
        meta = {"id": "budget-X-2026-12-09", "tipo": "budget", "titulo": "Corte budget miércoles",
                "fecha": "2026-12-09T17:05:00-06:00", "archivos": [png, pdf]}
        self.escribir_meta(salida.ruta / "corte.meta.json", meta, ts(2026, 12, 9, 17, 5))
        self.escribir(salida.ruta / png, b"png", ts(2026, 12, 9, 17, 5))
        self.ciclo([salida, reportes], ts(2026, 12, 9, 17, 15))  # el PDF no llegó: sigue sin él
        # Una imagen con la misma clave se une a la tarjeta del meta (regla 1).
        self.escribir(reportes.ruta / "X09" / "imagenes" / "02 Ranking X09.png", b"ranking", ts(2026, 12, 9, 17, 16))
        self.ciclo([salida, reportes], ts(2026, 12, 9, 17, 17))
        nombres = lambda: sorted(m.nombre for m in self.estado.miembros("budget-X-2026-12-09"))  # noqa: E731
        self.assertEqual(nombres(), sorted([png, "02 Ranking X09.png"]))
        # El PDF llega tarde y el meta se vuelve a armar: la imagen de la regla 1 se queda.
        self.escribir(salida.ruta / pdf, b"pdf", ts(2026, 12, 9, 17, 20))
        self.ciclo([salida, reportes], ts(2026, 12, 9, 17, 21))
        self.assertEqual(nombres(), sorted([png, pdf, "02 Ranking X09.png"]))

    def test_meta_rehecho_conserva_lo_que_se_unio_por_ventana(self):
        [smartick] = self.carpetas("smartick")
        meta = {"id": "smartick-envio-2026-12-02", "tipo": "smartick", "titulo": "Smartick · 2 dic",
                "fecha": "2026-12-02T21:40:00-06:00", "archivos": ["Smartick_2026-12-02.pdf"]}
        ruta = self.escribir_meta(smartick.ruta / "envio.meta.json", meta, ts(2026, 12, 2, 21, 40))
        self.escribir(smartick.ruta / "Smartick_2026-12-02.pdf", b"%PDF", ts(2026, 12, 2, 21, 40))
        self.ciclo([smartick], ts(2026, 12, 2, 21, 41))
        # El dashboard no tiene clave: se une a la tarjeta de su tipo más cercana, la del meta (regla 2).
        self.escribir(smartick.ruta / "Smartick_dashboard.html", b"<html>", ts(2026, 12, 2, 21, 43))
        self.ciclo([smartick], ts(2026, 12, 2, 21, 44))
        nombres = lambda: sorted(m.nombre for m in self.estado.miembros("smartick-envio-2026-12-02"))  # noqa: E731
        self.assertEqual(nombres(), ["Smartick_2026-12-02.pdf", "Smartick_dashboard.html"])
        # El meta se reescribe y se vuelve a armar: el dashboard se queda.
        self.escribir_meta(ruta, dict(meta, kpi="12 alumnos"), ts(2026, 12, 2, 21, 50))
        self.ciclo([smartick], ts(2026, 12, 2, 21, 51))
        self.assertEqual(nombres(), ["Smartick_2026-12-02.pdf", "Smartick_dashboard.html"])


if __name__ == "__main__":
    unittest.main()
