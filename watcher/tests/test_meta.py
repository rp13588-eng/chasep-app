"""Pruebas de `.meta.json`: contrato, espera de sus archivos, reemplazo de tarjetas automáticas y reservados."""
import json
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agrupar import asignar_meta  # noqa: E402
from constantes import MX  # noqa: E402
from meta import MetaInvalido, leer_meta, reservados  # noqa: E402
from util import PruebaWatcher, sha, ts  # noqa: E402

PNG = "V3_Global_Subterritorios_X09.png"
PDF = "Corte_Budget_CHASEP_X09_2026-12-09.pdf"


def meta_budget(**cambios):
    m = {
        "id": "budget-X-2026-12-09", "tipo": "budget", "titulo": "Corte budget miércoles",
        "fecha": "2026-12-09T17:05:00-06:00", "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"],
        "archivos": [PNG, PDF], "pie": "Corte del miércoles", "texto_extra": "Detalle aparte",
        "link": "https://example.com/budget", "kpi": "Budget X: 92% · +4 pts vs D", "confirmacion": False,
    }
    m.update(cambios)
    return m


class TestMeta(PruebaWatcher):
    def setUp(self):
        super().setUp()
        [self.salida] = self.carpetas("whatsapp_salida")

    def archivos_budget(self):
        png = self.escribir(self.salida.ruta / PNG, b"png", ts(2026, 12, 9, 17, 5))
        pdf = self.escribir(self.salida.ruta / PDF, b"pdf", ts(2026, 12, 9, 17, 5))
        return png, pdf

    def listo_de(self, ruta, ahora, carpetas=None):
        return next(l for l in self.listos(carpetas or [self.salida], ahora) if l.ruta == ruta)

    def nombres(self, card_id):
        return sorted(m.nombre for m in self.estado.miembros(card_id))

    def test_meta_despues_de_los_archivos_reemplaza(self):
        self.archivos_budget()
        ahora = ts(2026, 12, 9, 17, 6)
        self.asignar(self.listos([self.salida], ahora), ahora)
        self.assertEqual(self.tarjetas(), ["budget-X-2026-12-09"])
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(id="budget-X09-envio"),
                                  ts(2026, 12, 9, 17, 10))
        ahora = ts(2026, 12, 9, 17, 11)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X09-envio")
        self.assertEqual(self.estado.tarjeta("budget-X09-envio").datos["reemplaza"], ["budget-X-2026-12-09"])
        self.assertEqual(self.nombres("budget-X09-envio"), sorted([PNG, PDF]))
        # La automática sale del estado y de la cola: si se mandara después, volvería a aparecer.
        self.assertEqual(self.tarjetas(), ["budget-X09-envio"])
        self.assertEqual(self.pendientes(), ["budget-X09-envio"])
        # El meta reescrito (mismo id) conserva el reemplazo aunque la automática ya no exista.
        self.escribir_meta(ruta, meta_budget(id="budget-X09-envio", kpi="Budget X: 93%"), ts(2026, 12, 9, 17, 20))
        ahora = ts(2026, 12, 9, 17, 21)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X09-envio")
        datos = self.estado.tarjeta("budget-X09-envio").datos
        self.assertEqual((datos["kpi"], datos["reemplaza"]), ("Budget X: 93%", ["budget-X-2026-12-09"]))

    def test_meta_con_el_mismo_id_toma_la_tarjeta(self):
        png, _ = self.archivos_budget()
        ahora = ts(2026, 12, 9, 17, 6)
        self.asignar(self.listos([self.salida], ahora), ahora)
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 10))
        ahora = ts(2026, 12, 9, 17, 11)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        t = self.estado.tarjeta("budget-X-2026-12-09")
        self.assertEqual((t.tipo, t.meta_ruta, t.primer_tiempo), ("budget", str(ruta), ts(2026, 12, 9, 17, 5)))
        campos = ("titulo", "fecha", "destinos", "pie", "texto_extra", "link", "kpi", "confirmacion", "reemplaza")
        self.assertEqual({k: t.datos[k] for k in campos}, {
            "titulo": "Corte budget miércoles", "fecha": "2026-12-09T17:05:00-06:00",
            "destinos": ["LÍDERES BUDGET - POR 88% CRECIMIENTO"], "pie": "Corte del miércoles",
            "texto_extra": "Detalle aparte", "link": "https://example.com/budget",
            "kpi": "Budget X: 92% · +4 pts vs D", "confirmacion": False, "reemplaza": [],
        })
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        self.assertEqual(self.estado.archivo(png).card_id, "budget-X-2026-12-09")
        self.assertEqual(self.tarjetas(), ["budget-X-2026-12-09"])
        self.assertEqual(self.listos([self.salida], ahora + 60), [])  # ni el meta ni sus archivos vuelven a salir

    def test_meta_con_archivo_faltante_espera(self):
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.escribir(self.salida.ruta / PNG, b"png", ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 6)
        self.assertIsNone(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora))
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(self.estado.archivo(ruta).situacion, "esperando")
        # Llega el PDF; cuando ya está estable, el meta sigue con los dos.
        self.escribir(self.salida.ruta / PDF, b"pdf", ts(2026, 12, 9, 17, 7))
        ahora = ts(2026, 12, 9, 17, 8)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        self.assertEqual(self.listos([self.salida], ahora + 60), [])

    def test_meta_tras_10_min_sigue_con_lo_que_hay_y_registra_lo_que_falta(self):
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.escribir(self.salida.ruta / PNG, b"png", ts(2026, 12, 9, 17, 5))
        listo = self.listo_de(ruta, ts(2026, 12, 9, 17, 6))
        self.assertIsNone(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 14, 59)))
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 15)), "budget-X-2026-12-09")
        self.assertIn("FALTA %s" % PDF, "\n".join(registro.output))
        self.assertEqual(self.nombres("budget-X-2026-12-09"), [PNG])

    def test_meta_invalido_se_ignora_y_se_registra(self):
        roto = self.escribir(self.salida.ruta / "roto.meta.json", b'{"id": "budget-X-2026-12-09", ', ts(2026, 12, 9, 17, 5))
        sin_id = self.escribir_meta(self.salida.ruta / "sin_id.meta.json", meta_budget(id=None), ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 6)
        with self.assertLogs("chasep", "INFO") as registro:
            for listo in self.listos([self.salida], ahora):
                self.assertIsNone(asignar_meta(listo, self.estado, ahora))
        salida = "\n".join(registro.output)
        self.assertIn("IGNORADO roto.meta.json (meta inválido", salida)
        self.assertIn("IGNORADO sin_id.meta.json (meta inválido", salida)
        self.assertEqual([self.estado.archivo(p).situacion for p in (roto, sin_id)], ["ignorado", "ignorado"])
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(self.listos([self.salida], ahora + 60), [])
        with self.assertRaises(MetaInvalido):
            leer_meta(roto)

    def test_leer_meta_valida_el_contrato(self):
        sin_archivos = meta_budget()
        del sin_archivos["archivos"]
        casos = {
            "no es objeto": [meta_budget()],
            "sin archivos": sin_archivos,
            "id con espacios": meta_budget(id="budget X"),
            "id vacío": meta_budget(id=""),
            "sin tipo": meta_budget(tipo=None),
            "título vacío": meta_budget(titulo=""),
            "título de 201": meta_budget(titulo="x" * 201),
            "fecha que no es ISO": meta_budget(fecha="9 de diciembre"),
            "archivos que no son lista": meta_budget(archivos=PNG),
            "archivo en otra carpeta": meta_budget(archivos=["../otra/secreto.pdf"]),
            "archivo repetido": meta_budget(archivos=[PNG, PNG]),
            "61 archivos": meta_budget(archivos=["f%02d.png" % i for i in range(61)]),
            "destinos que no son lista": meta_budget(destinos="LÍDERES"),
            "destino vacío": meta_budget(destinos=[""]),
            "pie que no es texto": meta_budget(pie=5),
            "confirmación que no es booleano": meta_budget(confirmacion="sí"),
        }
        for motivo, contenido in casos.items():
            with self.subTest(motivo):
                p = self.escribir_meta(self.tmp / "caso.meta.json", contenido, None)
                with self.assertRaises(MetaInvalido):
                    leer_meta(p)

    def test_leer_meta_lee_el_contrato_completo(self):
        texto = "﻿" + json.dumps(meta_budget(fecha="2026-12-09T23:05:00Z"), ensure_ascii=False)
        m = leer_meta(self.escribir(self.tmp / "completo.meta.json", texto.encode("utf-8")))
        self.assertEqual((m.id, m.tipo, m.titulo), ("budget-X-2026-12-09", "budget", "Corte budget miércoles"))
        self.assertEqual(m.fecha, datetime(2026, 12, 9, 17, 5, tzinfo=MX))
        self.assertEqual(m.fecha.isoformat(), "2026-12-09T17:05:00-06:00")
        self.assertEqual(m.archivos, (PNG, PDF))
        self.assertEqual(m.destinos, ("LÍDERES BUDGET - POR 88% CRECIMIENTO",))
        self.assertEqual((m.pie, m.texto_extra, m.link, m.kpi, m.confirmacion),
                         ("Corte del miércoles", "Detalle aparte", "https://example.com/budget",
                          "Budget X: 92% · +4 pts vs D", False))
        # Los opcionales pueden faltar.
        minimo = {k: v for k, v in meta_budget().items() if k in ("id", "tipo", "titulo", "fecha", "archivos")}
        m = leer_meta(self.escribir_meta(self.tmp / "minimo.meta.json", minimo, None))
        self.assertEqual((m.destinos, m.pie, m.texto_extra, m.link, m.kpi, m.confirmacion),
                         (None, None, None, None, None, False))

    def test_meta_de_solo_texto_crea_tarjeta_con_pie(self):
        meta = {
            "id": "tmr_recordatorio-2026-12-08", "tipo": "tmr_recordatorio", "titulo": "TMR · recordatorio del martes",
            "fecha": "2026-12-08T09:45:00-06:00", "destinos": ["CHASEP GLOBAL"], "archivos": [],
            "pie": "⏰ Hoy a las 8 pm, The Mentor's Room con Ana Perez", "confirmacion": False,
        }
        ruta = self.escribir_meta(self.salida.ruta / "recordatorio.meta.json", meta, ts(2026, 12, 8, 9, 45))
        ahora = ts(2026, 12, 8, 9, 46)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "tmr_recordatorio-2026-12-08")
        t = self.estado.tarjeta("tmr_recordatorio-2026-12-08")
        self.assertEqual((t.tipo, t.datos["titulo"], t.datos["pie"], t.datos["destinos"], t.datos["generado"]),
                         ("tmr_recordatorio", meta["titulo"], meta["pie"], ["CHASEP GLOBAL"], "2026-12-08T09:45:00-06:00"))
        self.assertEqual(self.estado.miembros("tmr_recordatorio-2026-12-08"), [])
        self.assertEqual(self.pendientes(), ["tmr_recordatorio-2026-12-08"])

    def test_meta_sin_pie_conserva_el_del_caption(self):
        self.archivos_budget()
        self.escribir(self.salida.ruta / "caption.txt", "Pie del caption".encode("utf-8"), ts(2026, 12, 9, 17, 5))
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(pie=None, texto_extra=None),
                                  ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 6)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        self.asignar(self.listos([self.salida], ahora), ahora)  # el caption.txt llena el pie
        self.assertEqual(self.estado.tarjeta("budget-X-2026-12-09").datos["pie"], "Pie del caption")
        # El meta reescrito sin pie no lo borra.
        self.escribir_meta(ruta, meta_budget(pie=None, texto_extra=None, kpi="Budget X: 93%"), ts(2026, 12, 9, 17, 20))
        ahora = ts(2026, 12, 9, 17, 21)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        datos = self.estado.tarjeta("budget-X-2026-12-09").datos
        self.assertEqual((datos["pie"], datos["kpi"]), ("Pie del caption", "Budget X: 93%"))

    def test_meta_puede_repetir_un_archivo_de_otra_tarjeta(self):
        [flyers] = self.carpetas("tmr_flyers")
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer", ts(2026, 12, 4, 10, 0))
        envio_flyer = {
            "id": "tmr_flyer-2026-12-07", "tipo": "tmr_flyer", "titulo": "Flyer TMR · 7 dic",
            "fecha": "2026-12-04T10:00:00-06:00", "destinos": ["CHASEP GLOBAL"], "archivos": ["2026-12-07.png"],
        }
        a_ponente = {
            "id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes", "titulo": "TMR · mensaje a Ana Perez",
            "fecha": "2026-12-05T10:00:00-06:00", "destinos": ["Ana Perez"], "archivos": ["2026-12-07.png"],
            "pie": "Hola Ana, te comparto el flyer del lunes.",
        }
        m1 = self.escribir_meta(flyers.ruta / "flyer.meta.json", envio_flyer, ts(2026, 12, 4, 10, 0))
        ahora = ts(2026, 12, 4, 10, 1)
        self.assertEqual(asignar_meta(self.listo_de(m1, ahora, [flyers]), self.estado, ahora), "tmr_flyer-2026-12-07")
        m2 = self.escribir_meta(flyers.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 5, 10, 0))
        ahora = ts(2026, 12, 5, 10, 1)
        self.assertEqual(asignar_meta(self.listo_de(m2, ahora, [flyers]), self.estado, ahora),
                         "tmr_ponentes-ana_perez-2026-12-07")
        for card in ("tmr_flyer-2026-12-07", "tmr_ponentes-ana_perez-2026-12-07"):
            with self.subTest(card=card):
                [m] = self.estado.miembros(card)
                self.assertEqual((Path(m.ruta), m.sha256), (flyer, sha(b"flyer")))
        self.assertEqual(self.estado.tarjeta("tmr_ponentes-ana_perez-2026-12-07").datos["reemplaza"], [])

    def test_reservados_son_los_archivos_que_nombra_un_meta(self):
        [reportes] = self.carpetas("reportes_salida")
        self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), None)
        self.escribir_meta(reportes.ruta / "X09" / "envio.meta.json",
                           meta_budget(id="budget-X09-reportes", archivos=["01 Global por subterritorio X09.png"]), None)
        self.escribir(self.salida.ruta / "roto.meta.json", b"{")
        self.assertEqual(reservados([self.salida, reportes]), {
            self.salida.ruta / PNG,
            self.salida.ruta / PDF,
            reportes.ruta / "X09" / "01 Global por subterritorio X09.png",
        })


if __name__ == "__main__":
    unittest.main()
