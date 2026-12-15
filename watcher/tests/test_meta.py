"""Pruebas de `.meta.json`: contrato, espera de sus archivos, reemplazo de tarjetas automáticas y reservados."""
import json
import os
import sqlite3
import sys
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agrupar import asignar_meta, asignar_reservado  # noqa: E402
from constantes import MX  # noqa: E402
from escaneo import escanear  # noqa: E402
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

    def test_archivo_que_llega_tarde_a_un_meta_procesado_se_suma(self):
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.escribir(self.salida.ruta / PNG, b"png", ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 15)
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        self.assertIn("FALTA %s" % PDF, "\n".join(registro.output))
        self.enviada("budget-X-2026-12-09")
        # El PDF llega pasados los 10 min; ya estable, su meta lo suma a la tarjeta.
        pdf = self.escribir(self.salida.ruta / PDF, b"pdf", ts(2026, 12, 9, 17, 20))
        ahora = ts(2026, 12, 9, 17, 21)
        [listo] = self.listos([self.salida], ahora)
        self.assertEqual(listo.ruta, pdf)
        res = reservados([self.salida])
        self.assertEqual(asignar_reservado(listo, res[pdf], self.estado, ahora), "budget-X-2026-12-09")
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        self.assertEqual(self.pendientes(), ["budget-X-2026-12-09"])
        self.assertEqual(self.listos([self.salida], ahora + 60), [])

    def test_reescribir_un_archivo_de_un_meta_actualiza_la_tarjeta(self):
        png, _ = self.archivos_budget()
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 6)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        self.enviada("budget-X-2026-12-09")
        # La tarea vuelve a generar el PNG; el meta no cambia.
        self.escribir(png, b"png corregido", ts(2026, 12, 9, 17, 30))
        ahora = ts(2026, 12, 9, 17, 31)
        [listo] = self.listos([self.salida], ahora)
        self.assertEqual(listo.ruta, png)
        self.assertEqual(asignar_reservado(listo, reservados([self.salida])[png], self.estado, ahora),
                         "budget-X-2026-12-09")
        miembro = {m.nombre: m for m in self.estado.miembros("budget-X-2026-12-09")}[PNG]
        self.assertEqual((miembro.sha256, miembro.tiempo), (sha(b"png corregido"), ts(2026, 12, 9, 17, 30)))
        self.assertEqual(self.pendientes(), ["budget-X-2026-12-09"])

    def test_reservado_que_su_meta_ya_tomo_no_rehace_la_tarjeta(self):
        self.archivos_budget()
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 6)
        listos = self.listos([self.salida], ahora)  # un mismo escaneo trae el meta y sus archivos
        res = reservados([self.salida])
        with self.assertLogs("chasep", "INFO") as registro:
            for l in listos:  # el orden del ciclo: primero el meta y luego sus archivos
                if l.ruta == ruta:
                    self.assertEqual(asignar_meta(l, self.estado, ahora), "budget-X-2026-12-09")
            for l in listos:
                if l.ruta in res:
                    self.assertEqual(asignar_reservado(l, res[l.ruta], self.estado, ahora), "budget-X-2026-12-09")
        # El meta ya tomó sus archivos en este ciclo: no se vuelve a armar por cada uno.
        self.assertEqual([x for x in registro.output if "CLASIFICADO" in x],
                         ["INFO:chasep:CLASIFICADO corte.meta.json tipo=budget card=budget-X-2026-12-09"])

    def test_reservado_con_meta_sin_procesar_espera_a_su_meta(self):
        png = self.escribir(self.salida.ruta / "reporte_semanal.png", b"png", ts(2026, 11, 19, 10, 57))
        escanear([self.salida], self.estado, ts(2026, 11, 19, 11, 0), "importacion")
        # El meta llega cuando el PNG ya lleva 10 s quieto; el meta mismo todavía no.
        meta = {"id": "radiografia-2026-11-19", "tipo": "radiografia", "titulo": "Radiografía semanal",
                "fecha": "2026-11-19T11:00:00-06:00", "archivos": ["reporte_semanal.png"]}
        self.escribir_meta(self.salida.ruta / "radiografia.meta.json", meta, ts(2026, 11, 19, 11, 0))
        ahora = ts(2026, 11, 19, 11, 0, 10)
        [listo] = escanear([self.salida], self.estado, ahora, "importacion")
        self.assertEqual(listo.ruta, png)
        self.assertIsNone(asignar_reservado(listo, reservados([self.salida])[png], self.estado, ahora))
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(self.estado.archivo(png).situacion, "esperando")

    def test_reservado_de_un_meta_de_la_linea_base_se_agrupa_como_suelto(self):
        viejo = ts(2026, 10, 1, 9, 0)  # antes de DESDE
        png = self.escribir(self.salida.ruta / PNG, b"png", viejo)
        self.escribir(self.salida.ruta / PDF, b"pdf", viejo)
        caption = self.escribir(self.salida.ruta / "caption.txt", b"Pie viejo", viejo)
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(archivos=[PNG, PDF, "caption.txt"]),
                                  viejo)
        self.listos([self.salida], ts(2026, 12, 9, 17, 0))  # la importación: todo queda en la línea base
        self.assertEqual(self.estado.archivo(ruta).situacion, "ignorado")
        # La tarea vuelve a escribir el PNG y el caption; su meta sigue en la línea base y nunca los va a tomar.
        self.escribir(png, b"png nuevo", ts(2026, 12, 9, 17, 30))
        self.escribir(caption, "Pie del miércoles".encode("utf-8"), ts(2026, 12, 9, 17, 30))
        with self.assertLogs("chasep", "INFO") as registro:
            ids = self.ciclo([self.salida], ts(2026, 12, 9, 17, 31))
        self.assertEqual(ids, {png: "budget-X-2026-12-09", caption: "budget-X-2026-12-09"})
        self.assertIn("INFO:chasep:CLASIFICADO %s tipo=budget card=budget-X-2026-12-09" % PNG, registro.output)
        [m] = self.estado.miembros("budget-X-2026-12-09")
        self.assertEqual((m.nombre, m.sha256), (PNG, sha(b"png nuevo")))
        t = self.estado.tarjeta("budget-X-2026-12-09")
        self.assertEqual((t.meta_ruta, t.datos["pie"]), (None, "Pie del miércoles"))  # el texto, como suelto: al pie
        self.assertEqual(self.pendientes(), ["budget-X-2026-12-09"])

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

    def test_titulo_se_mide_en_utf16(self):
        # Como String.length en el Worker: "📊" cuenta 2, así que caben 100.
        ok = leer_meta(self.escribir_meta(self.tmp / "ok.meta.json", meta_budget(titulo="📊" * 100), None))
        self.assertEqual(ok.titulo, "📊" * 100)
        with self.assertRaises(MetaInvalido):
            leer_meta(self.escribir_meta(self.tmp / "largo.meta.json", meta_budget(titulo="📊" * 101), None))

    def test_acciones(self):
        def leer(nombre, **cambios):
            return leer_meta(self.escribir_meta(self.tmp / ("%s.meta.json" % nombre), meta_budget(**cambios), None))
        self.assertIsNone(leer("sin").acciones_json)
        acc = [{"texto": "Lista VIP", "estado": "listo", "origen": "prevista"}]
        self.assertEqual(json.loads(leer("con", acciones=acc).acciones_json), acc)
        self.assertEqual(leer("vacia", acciones=[]).acciones_json, "[]")
        for malas in ("texto", [1], [{}] * 31):
            with self.assertRaises(MetaInvalido):
                leer("mal", acciones=malas)

    def test_link_boton(self):
        def leer(nombre, **cambios):
            return leer_meta(self.escribir_meta(self.tmp / ("%s.meta.json" % nombre), meta_budget(**cambios), None))
        self.assertIsNone(leer("sin").link_boton)
        self.assertEqual(leer("con", link_boton="  Ver grabación ").link_boton, "Ver grabación")
        self.assertIsNone(leer("blanco", link_boton="   ").link_boton)  # en blanco = no viene
        self.assertIsNone(leer("nulo", link_boton=None).link_boton)
        self.assertEqual(leer("tope", link_boton="📹" * 20).link_boton, "📹" * 20)  # 40 unidades UTF-16
        for nombre, malo in (("largo", "📹" * 21), ("numero", 7), ("lista", ["Ver"])):
            with self.assertRaises(MetaInvalido):
                leer(nombre, link_boton=malo)

    def test_link_boton_llega_a_la_tarjeta(self):
        pdf = self.escribir(self.salida.ruta / "Minuta.pdf", b"pdf", ts(2026, 12, 8, 10, 0))
        ruta = self.escribir_meta(self.salida.ruta / "zoom.meta.json", {
            "id": "zoom-2026-12-08-0902", "tipo": "zoom", "titulo": "Conexión TMR", "fecha": "2026-12-08T10:08:00-06:00",
            "destinos": [], "archivos": ["Minuta.pdf"], "pie": "Grabación: https://example.com/rec",
            "link": "https://example.com/rec", "link_boton": "Ver grabación"}, ts(2026, 12, 8, 10, 1))
        ahora = ts(2026, 12, 8, 10, 2)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "zoom-2026-12-08-0902")
        datos = self.estado.tarjeta("zoom-2026-12-08-0902").datos
        self.assertEqual((datos["link"], datos["link_boton"]), ("https://example.com/rec", "Ver grabación"))
        self.assertTrue(pdf.exists())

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

    def test_meta_no_reemplaza_tarjeta_automatica_de_otro_tipo(self):
        [flyers] = self.carpetas("tmr_flyers")
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer", ts(2026, 12, 4, 10, 0))
        ahora = ts(2026, 12, 4, 10, 1)
        self.assertEqual(self.asignar(self.listos([flyers], ahora), ahora), {flyer: "tmr_flyer-2026-12-07"})
        # El mensaje a la ponente lleva una copia del mismo flyer (mismo SHA) en otra carpeta.
        copia = self.escribir(self.salida.ruta / "flyer_ana.png", b"flyer", ts(2026, 12, 5, 10, 0))
        a_ponente = {
            "id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes", "titulo": "TMR · mensaje a Ana Perez",
            "fecha": "2026-12-05T10:00:00-06:00", "destinos": ["Ana Perez"], "archivos": ["flyer_ana.png"],
            "pie": "Hola Ana, te comparto el flyer del lunes.",
        }
        ruta = self.escribir_meta(self.salida.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 5, 10, 0))
        ahora = ts(2026, 12, 5, 10, 1)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora),
                         "tmr_ponentes-ana_perez-2026-12-07")
        self.assertEqual(self.estado.tarjeta("tmr_ponentes-ana_perez-2026-12-07").datos["reemplaza"], [])
        # El envío a CHASEP GLOBAL sigue en pie y en la cola; el flyer vive en las dos tarjetas.
        self.assertEqual(self.tarjetas(), ["tmr_flyer-2026-12-07", "tmr_ponentes-ana_perez-2026-12-07"])
        self.assertEqual(self.pendientes(), ["tmr_flyer-2026-12-07", "tmr_ponentes-ana_perez-2026-12-07"])
        [del_flyer] = self.estado.miembros("tmr_flyer-2026-12-07")
        [del_meta] = self.estado.miembros("tmr_ponentes-ana_perez-2026-12-07")
        self.assertEqual((Path(del_flyer.ruta), del_flyer.sha256), (flyer, sha(b"flyer")))
        self.assertEqual((Path(del_meta.ruta), del_meta.sha256), (copia, sha(b"flyer")))

    def test_meta_no_reemplaza_si_la_automatica_tiene_mas_archivos(self):
        self.archivos_budget()
        ahora = ts(2026, 12, 9, 17, 6)
        self.asignar(self.listos([self.salida], ahora), ahora)
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        ruta = self.escribir_meta(self.salida.ruta / "imagen.meta.json",
                                  meta_budget(id="budget-X09-imagen", archivos=[PNG]), ts(2026, 12, 9, 17, 10))
        ahora = ts(2026, 12, 9, 17, 11)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X09-imagen")
        self.assertEqual(self.estado.tarjeta("budget-X09-imagen").datos["reemplaza"], [])
        # Reemplazarla escondería el PDF, que el meta no nombra.
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        self.assertEqual(self.nombres("budget-X09-imagen"), [PNG])

    def test_meta_reemplaza_la_automatica_otros_de_sus_archivos(self):
        self.escribir(self.salida.ruta / "reporte_semanal.png", b"png", ts(2026, 11, 19, 10, 57))
        self.escribir(self.salida.ruta / "reporte_semanal.pdf", b"pdf", ts(2026, 11, 19, 10, 58))
        ahora = ts(2026, 11, 19, 11, 0)
        self.assertEqual(set(self.asignar(self.listos([self.salida], ahora), ahora).values()), {"otros-20261119-1057"})
        meta = {"id": "radiografia-2026-11-19", "tipo": "radiografia", "titulo": "Radiografía semanal",
                "fecha": "2026-11-19T11:05:00-06:00", "archivos": ["reporte_semanal.png", "reporte_semanal.pdf"]}
        ruta = self.escribir_meta(self.salida.ruta / "radiografia.meta.json", meta, ts(2026, 11, 19, 11, 5))
        ahora = ts(2026, 11, 19, 11, 6)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "radiografia-2026-11-19")
        self.assertEqual(self.estado.tarjeta("radiografia-2026-11-19").datos["reemplaza"], ["otros-20261119-1057"])
        self.assertEqual(self.tarjetas(), ["radiografia-2026-11-19"])

    def test_meta_reemplaza_la_automatica_de_copias_de_sus_archivos(self):
        self.archivos_budget()
        ahora = ts(2026, 12, 9, 17, 6)
        self.asignar(self.listos([self.salida], ahora), ahora)
        # Copias idénticas en reportes_salida/X09 con su meta: la automática se cubre por SHA.
        [reportes] = self.carpetas("reportes_salida")
        x09 = reportes.ruta / "X09"
        self.escribir(x09 / PNG, b"png", ts(2026, 12, 9, 17, 8))
        self.escribir(x09 / PDF, b"pdf", ts(2026, 12, 9, 17, 8))
        ruta = self.escribir_meta(x09 / "envio.meta.json", meta_budget(id="budget-X09-reportes"), ts(2026, 12, 9, 17, 8))
        ahora = ts(2026, 12, 9, 17, 9)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora, [reportes]), self.estado, ahora),
                         "budget-X09-reportes")
        self.assertEqual(self.estado.tarjeta("budget-X09-reportes").datos["reemplaza"], ["budget-X-2026-12-09"])
        self.assertEqual(self.tarjetas(), ["budget-X09-reportes"])

    def test_meta_reemplaza_la_automatica_aunque_un_archivo_se_reescribiera(self):
        png, _ = self.archivos_budget()
        ahora = ts(2026, 12, 9, 17, 6)
        self.asignar(self.listos([self.salida], ahora), ahora)
        # La tarea corrige el PNG y escribe su meta: la automática tenía la versión vieja, cubierta por ruta.
        self.escribir(png, b"png corregido", ts(2026, 12, 9, 17, 10))
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(id="budget-X09-envio"),
                                  ts(2026, 12, 9, 17, 10))
        ahora = ts(2026, 12, 9, 17, 11)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X09-envio")
        self.assertEqual(self.estado.tarjeta("budget-X09-envio").datos["reemplaza"], ["budget-X-2026-12-09"])
        self.assertEqual(self.tarjetas(), ["budget-X09-envio"])

    def test_reservados_son_los_archivos_que_nombra_un_meta(self):
        [reportes] = self.carpetas("reportes_salida")
        corte = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), None)
        imagen = self.escribir_meta(self.salida.ruta / "imagen.meta.json",
                                    meta_budget(id="budget-X09-imagen", archivos=[PNG]), None)
        envio = self.escribir_meta(reportes.ruta / "X09" / "envio.meta.json",
                                   meta_budget(id="budget-X09-reportes", archivos=["01 Global por subterritorio X09.png"]),
                                   None)
        self.escribir(self.salida.ruta / "roto.meta.json", b"{")
        # Cada archivo, con los metas que lo nombran.
        self.assertEqual(reservados([self.salida, reportes]), {
            self.salida.ruta / PNG: [corte, imagen],
            self.salida.ruta / PDF: [corte],
            reportes.ruta / "X09" / "01 Global por subterritorio X09.png": [envio],
        })

    # ---------- un meta solo maneja lo que nombra ----------

    def test_reservado_de_dos_metas_reescrito_llega_a_las_dos(self):
        [flyers] = self.carpetas("tmr_flyers")
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer v1", ts(2026, 12, 4, 10, 0))
        envio_flyer = {"id": "tmr_flyer-2026-12-07", "tipo": "tmr_flyer", "titulo": "Flyer TMR · 7 dic",
                       "fecha": "2026-12-04T10:00:00-06:00", "archivos": ["2026-12-07.png"]}
        a_ponente = {"id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes",
                     "titulo": "TMR · mensaje a Ana Perez", "fecha": "2026-12-04T10:00:00-06:00",
                     "archivos": ["2026-12-07.png"]}
        m_flyer = self.escribir_meta(flyers.ruta / "flyer.meta.json", envio_flyer, ts(2026, 12, 4, 10, 0))
        self.escribir_meta(flyers.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 4, 10, 0))
        self.ciclo([flyers], ts(2026, 12, 4, 10, 1))
        cards = ["tmr_flyer-2026-12-07", "tmr_ponentes-ana_perez-2026-12-07"]
        self.assertEqual(self.tarjetas(), cards)
        for c in cards:
            self.enviada(c)
        # En un mismo ciclo llegan el flyer corregido y el meta del flyer reescrito; el de Ana no cambia.
        self.escribir(flyer, b"flyer v2", ts(2026, 12, 5, 9, 0))
        self.escribir_meta(m_flyer, dict(envio_flyer, pie="Ya con la hora correcta"), ts(2026, 12, 5, 9, 0))
        self.ciclo([flyers], ts(2026, 12, 5, 9, 1))
        for c in cards:
            with self.subTest(card=c):
                [m] = self.estado.miembros(c)
                self.assertEqual(m.sha256, sha(b"flyer v2"))
        self.assertEqual(self.pendientes(), cards)

    def test_flyer_compartido_reescrito_actualiza_las_dos_tarjetas(self):
        [flyers] = self.carpetas("tmr_flyers")
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer v1", ts(2026, 12, 4, 10, 0))
        self.ciclo([flyers], ts(2026, 12, 4, 10, 1))  # suelto: la automática del envío a CHASEP GLOBAL
        a_ponente = {"id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes",
                     "titulo": "TMR · mensaje a Ana Perez", "fecha": "2026-12-05T10:00:00-06:00",
                     "archivos": ["2026-12-07.png"]}
        self.escribir_meta(flyers.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 5, 10, 0))
        self.ciclo([flyers], ts(2026, 12, 5, 10, 1))
        cards = ["tmr_flyer-2026-12-07", "tmr_ponentes-ana_perez-2026-12-07"]
        self.assertEqual(self.tarjetas(), cards)
        for c in cards:
            self.enviada(c)
        self.escribir(flyer, b"flyer v2", ts(2026, 12, 6, 9, 0))
        with self.assertLogs("chasep", "INFO") as registro:
            self.ciclo([flyers], ts(2026, 12, 6, 9, 1))
        for c in cards:
            with self.subTest(card=c):
                [m] = self.estado.miembros(c)
                self.assertEqual(m.sha256, sha(b"flyer v2"))
        self.assertEqual(self.pendientes(), cards)
        self.assertIn("INFO:chasep:CLASIFICADO 2026-12-07.png tipo=tmr_flyer card=tmr_flyer-2026-12-07",
                      registro.output)

    def test_meta_con_el_id_de_una_automatica_conserva_lo_que_no_nombra(self):
        [reportes] = self.carpetas("reportes_salida")
        ranking = self.escribir(reportes.ruta / "X09" / "imagenes" / "02 Ranking X09.png", b"ranking",
                                ts(2026, 12, 9, 17, 0))
        self.ciclo([self.salida, reportes], ts(2026, 12, 9, 17, 1))
        self.assertEqual(self.nombres("budget-X-2026-12-09"), ["02 Ranking X09.png"])
        # El meta del ejemplo de PLAN.md usa el mismo id que esa automática.
        self.archivos_budget()
        self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.ciclo([self.salida, reportes], ts(2026, 12, 9, 17, 6))
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted(["02 Ranking X09.png", PNG, PDF]))
        self.assertEqual(self.estado.archivo(ranking).card_id, "budget-X-2026-12-09")
        self.assertEqual(self.tarjetas(), ["budget-X-2026-12-09"])
        # Sus tiempos cuentan a todos sus miembros, no solo a los que nombra el meta.
        t = self.estado.tarjeta("budget-X-2026-12-09")
        self.assertEqual((t.primer_tiempo, t.datos["generado"]), (ts(2026, 12, 9, 17, 0), "2026-12-09T17:00:00-06:00"))

    def test_meta_que_deja_de_nombrar_un_archivo_lo_quita(self):
        _, pdf = self.archivos_budget()
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 6))
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        self.escribir_meta(ruta, meta_budget(archivos=[PNG]), ts(2026, 12, 9, 17, 20))
        with self.assertLogs("chasep", "INFO") as registro:
            self.ciclo([self.salida], ts(2026, 12, 9, 17, 21))
        self.assertIn("INFO:chasep:QUITADO %s de budget-X-2026-12-09 (el meta ya no lo nombra)" % PDF, registro.output)
        self.assertEqual(self.nombres("budget-X-2026-12-09"), [PNG])
        a = self.estado.archivo(pdf)
        self.assertEqual((a.situacion, a.card_id), ("ignorado", None))
        self.assertIsNone(self.estado.card_de_sha(sha(b"pdf")))  # una copia del PDF ya no sale como DUPLICADO
        self.assertEqual(self.listos([self.salida], ts(2026, 12, 9, 17, 30)), [])

    def test_quitar_no_libera_un_sha_que_otra_tarjeta_usa(self):
        self.archivos_budget()
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.escribir_meta(self.salida.ruta / "pdf.meta.json", meta_budget(id="budget-X09-pdf", archivos=[PDF]),
                           ts(2026, 12, 9, 17, 5))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 6))
        self.escribir_meta(ruta, meta_budget(archivos=[PNG]), ts(2026, 12, 9, 17, 20))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 21))
        # El PDF sigue en la otra tarjeta: su SHA se queda y ahora apunta a ella.
        self.assertEqual(self.nombres("budget-X09-pdf"), [PDF])
        self.assertEqual(self.estado.card_de_sha(sha(b"pdf")), "budget-X09-pdf")

    def test_quitar_respeta_al_otro_meta_que_lo_nombra(self):
        _, pdf = self.archivos_budget()
        # "a_pdf" se procesa antes que "corte": la fila del PDF termina apuntando a la tarjeta del corte.
        self.escribir_meta(self.salida.ruta / "a_pdf.meta.json", meta_budget(id="budget-X09-pdf", archivos=[PDF]),
                           ts(2026, 12, 9, 17, 5))
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 6))
        self.assertEqual(self.estado.archivo(pdf).card_id, "budget-X-2026-12-09")
        self.escribir_meta(ruta, meta_budget(archivos=[PNG]), ts(2026, 12, 9, 17, 20))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 21))
        # El corte ya no lo nombra, pero la otra tarjeta lo conserva: la fila apunta a ella y sigue lista.
        self.assertEqual(self.nombres("budget-X-2026-12-09"), [PNG])
        self.assertEqual(self.nombres("budget-X09-pdf"), [PDF])
        a = self.estado.archivo(pdf)
        self.assertEqual((a.situacion, a.card_id), ("listo", "budget-X09-pdf"))
        self.assertEqual(self.listos([self.salida], ts(2026, 12, 9, 17, 30)), [])

    def test_reservado_espera_si_su_meta_aun_espera_otro_archivo(self):
        [flyers] = self.carpetas("tmr_flyers")
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer v1", ts(2026, 12, 5, 9, 0))
        self.ciclo([flyers], ts(2026, 12, 5, 9, 1))  # la automática del flyer
        a_ponente = {"id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes",
                     "titulo": "TMR · mensaje a Ana Perez", "fecha": "2026-12-05T10:00:00-06:00",
                     "archivos": ["2026-12-07.png", "ana_perez.png"]}
        foto = self.escribir(flyers.ruta / "ana_perez.png", b"foto", ts(2026, 12, 5, 10, 0))
        self.escribir_meta(flyers.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 5, 10, 0))
        self.ciclo([flyers], ts(2026, 12, 5, 10, 1))
        # Dentro de los 10 min del meta: el flyer cambia y la foto desaparece. El meta vuelve a esperar,
        # así que el flyer no se da por tomado aunque su automática ya se actualizó.
        self.escribir(flyer, b"flyer v2", ts(2026, 12, 5, 10, 3))
        foto.unlink()
        self.assertEqual(self.ciclo([flyers], ts(2026, 12, 5, 10, 4)), {flyer: None})
        self.assertEqual(self.estado.archivo(flyer).situacion, "esperando")
        # Pasados los 10 min el meta sigue sin la foto y toma el flyer nuevo.
        self.ciclo([flyers], ts(2026, 12, 5, 10, 11))
        miembros = {m.nombre: m.sha256 for m in self.estado.miembros("tmr_ponentes-ana_perez-2026-12-07")}
        self.assertEqual(miembros["2026-12-07.png"], sha(b"flyer v2"))

    # ---------- nada de un meta raro se escapa del ciclo ----------

    def test_leer_meta_solo_deja_salir_errores_de_lectura(self):
        crudos = {
            "fecha que en UTC cae antes del año 1": json.dumps(meta_budget(fecha="0001-01-01T00:00:00+01:00")),
            "fecha que en UTC cae después del 9999": json.dumps(meta_budget(fecha="9999-12-31T23:00:00-12:00")),
            "JSON muy anidado": '{"id": "budget-X-2026-12-09", "x": ' + "[" * 100000 + "]" * 100000 + "}",
            "título con UTF-16 suelto": json.dumps(meta_budget(titulo="\ud800")),
            "archivo con UTF-16 suelto": json.dumps(meta_budget(archivos=["\udcff.png"])),
        }
        for motivo, contenido in crudos.items():
            with self.subTest(motivo):
                p = self.escribir(self.tmp / "caso.meta.json", contenido.encode("ascii"))
                with self.assertRaises(MetaInvalido):
                    leer_meta(p)
        # No poder leerlo no lo vuelve inválido: sale el OSError y quien lo llama decide (se reintenta).
        with self.subTest("no existe"):
            with self.assertRaises(FileNotFoundError):
                leer_meta(self.tmp / "no_existe.meta.json")
        with self.subTest("sin permiso de lectura"):
            p = self.escribir_meta(self.tmp / "ilegible.meta.json", meta_budget(), None)
            self.ilegible(p)
            with self.assertRaises(PermissionError):
                leer_meta(p)

    def test_reservados_salta_un_meta_raro(self):
        self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), None)
        self.escribir(self.salida.ruta / "anidado.meta.json",
                      b'{"id": "x", "a": ' + b"[" * 100000 + b"]" * 100000 + b"}")
        self.escribir_meta(self.salida.ruta / "fecha.meta.json",
                           meta_budget(id="budget-X09-fecha", archivos=["otro.png"], fecha="0001-01-01T00:00:00+01:00"),
                           None)
        ilegible = self.escribir_meta(self.salida.ruta / "ilegible.meta.json",
                                      meta_budget(id="budget-X09-ilegible", archivos=["ilegible.png"]), None)
        self.ilegible(ilegible)
        self.assertEqual(set(reservados([self.salida])), {self.salida.ruta / PNG, self.salida.ruta / PDF})

    def test_meta_que_desaparece_o_no_se_puede_leer_no_rompe_el_ciclo(self):
        for caso, motivo in (("borrado", "No such file or directory"), ("ilegible", "Permission denied")):
            with self.subTest(caso):
                ruta = self.escribir_meta(self.salida.ruta / ("%s.meta.json" % caso), meta_budget(archivos=[]),
                                          ts(2026, 12, 9, 17, 5))
                ahora = ts(2026, 12, 9, 17, 6)
                listo = self.listo_de(ruta, ahora)
                if caso == "borrado":
                    ruta.unlink()  # entre el escaneo y la lectura
                else:
                    self.ilegible(ruta)
                with self.assertLogs("chasep", "INFO") as registro:
                    self.assertIsNone(asignar_meta(listo, self.estado, ahora))
                # No es inválido: queda esperando y se registra una vez.
                self.assertEqual(registro.output, ["ERROR:chasep:ERROR %s: %s" % (ruta.name, motivo)])
                self.assertEqual(self.estado.archivo(ruta).situacion, "esperando")
        self.assertEqual(self.tarjetas(), [])

    def test_archivo_ilegible_de_un_meta_cuenta_como_faltante(self):
        _, pdf = self.archivos_budget()
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.ilegible(pdf)
        listo = self.listo_de(ruta, ts(2026, 12, 9, 17, 6))
        self.assertIsNone(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 6)))  # en los 10 min: espera
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertEqual(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 15)), "budget-X-2026-12-09")
        self.assertIn("FALTA %s" % PDF, "\n".join(registro.output))
        self.assertEqual(self.nombres("budget-X-2026-12-09"), [PNG])

    # ---------- nada ilegible en silencio ----------

    def errores(self, registro):
        return [l for l in registro.output if l.startswith("ERROR:")]

    def test_reservado_ilegible_se_registra_una_vez(self):
        png, _ = self.archivos_budget()
        self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 6))
        self.enviada("budget-X-2026-12-09")
        # La tarea vuelve a escribir el PNG, pero queda sin permiso de lectura: espera y se registra una vez.
        self.escribir(png, b"png corregido", ts(2026, 12, 9, 17, 30))
        self.ilegible(png)
        with self.assertLogs("chasep", "INFO") as registro:
            for minuto in (31, 32):
                self.assertEqual(self.ciclo([self.salida], ts(2026, 12, 9, 17, minuto)), {png: None})
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR %s: Permission denied" % PNG])
        self.assertEqual(self.estado.archivo(png).situacion, "esperando")
        # Ya se puede leer: entra a su tarjeta en el siguiente ciclo.
        os.chmod(png, 0o644)
        self.assertEqual(self.ciclo([self.salida], ts(2026, 12, 9, 17, 33)), {png: "budget-X-2026-12-09"})
        miembro = {m.nombre: m for m in self.estado.miembros("budget-X-2026-12-09")}[PNG]
        self.assertEqual(miembro.sha256, sha(b"png corregido"))
        self.assertEqual(self.pendientes(), ["budget-X-2026-12-09"])
        # Si otra versión vuelve a quedar ilegible, se registra otra vez.
        self.escribir(png, b"png de nuevo", ts(2026, 12, 9, 17, 40))
        self.ilegible(png)
        with self.assertLogs("chasep", "INFO") as registro:
            self.ciclo([self.salida], ts(2026, 12, 9, 17, 41))
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR %s: Permission denied" % PNG])

    def test_un_meta_ilegible_en_la_ruta_de_uno_borrado_se_registra_otra_vez(self):
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(archivos=[]), ts(2026, 12, 9, 17, 5))
        ahora = ts(2026, 12, 9, 17, 6)
        listo = self.listo_de(ruta, ahora)
        ruta.unlink()  # se borró en pleno ciclo
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_meta(listo, self.estado, ahora))
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR corte.meta.json: No such file or directory"])
        # Lo borrado no gasta la única línea: un meta nuevo e ilegible en la misma ruta sí se registra.
        self.escribir_meta(ruta, meta_budget(archivos=[]), ts(2026, 12, 9, 17, 20))
        self.ilegible(ruta)
        listo = self.listo_de(ruta, ts(2026, 12, 9, 17, 21))
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 21)))
            self.assertIsNone(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 22)))  # y solo una vez
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR corte.meta.json: Permission denied"])

    def test_un_reservado_borrado_no_gasta_su_linea_de_error(self):
        png, _ = self.archivos_budget()
        self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        self.ciclo([self.salida], ts(2026, 12, 9, 17, 6))
        ahora = ts(2026, 12, 9, 17, 30)
        self.escribir(png, b"png nuevo", ahora)
        listo = self.listo_de(png, ahora + 60)
        png.unlink()
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_reservado(listo, [self.salida.ruta / "corte.meta.json"], self.estado, ahora + 60))
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR %s: No such file or directory" % PNG])
        self.escribir(png, b"png otra vez", ahora + 100)
        self.ilegible(png)
        listo = self.listo_de(png, ahora + 200)
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_reservado(listo, [self.salida.ruta / "corte.meta.json"], self.estado, ahora + 200))
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR %s: Permission denied" % PNG])

    def test_meta_ilegible_se_reintenta_y_se_procesa_al_poder_leerse(self):
        self.archivos_budget()
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(), ts(2026, 12, 9, 17, 5))
        listo = self.listo_de(ruta, ts(2026, 12, 9, 17, 6))
        self.ilegible(ruta)
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 6)))
            self.assertIsNone(asignar_meta(listo, self.estado, ts(2026, 12, 9, 17, 7)))
        self.assertEqual(registro.output, ["ERROR:chasep:ERROR corte.meta.json: Permission denied"])
        self.assertEqual(self.estado.archivo(ruta).situacion, "esperando")  # no es inválido: se reintenta
        self.assertEqual(self.tarjetas(), [])
        self.assertEqual(reservados([self.salida]), {})  # lo salta sin fallar
        # Vuelve a poder leerse: el siguiente escaneo lo trae otra vez y se procesa sin reescribirlo.
        os.chmod(ruta, 0o644)
        ahora = ts(2026, 12, 9, 17, 8)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X-2026-12-09")
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        # Si se reescribe y vuelve a quedar ilegible, se registra otra vez.
        self.escribir_meta(ruta, meta_budget(kpi="Budget X: 93%"), ts(2026, 12, 9, 17, 20))
        self.ilegible(ruta)
        ahora = ts(2026, 12, 9, 17, 21)
        with self.assertLogs("chasep", "INFO") as registro:
            self.assertIsNone(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora))
        self.assertEqual(self.errores(registro), ["ERROR:chasep:ERROR corte.meta.json: Permission denied"])

    # ---------- una llamada escribe todo o nada ----------

    def test_falla_a_media_del_meta_no_borra_la_automatica(self):
        self.archivos_budget()
        ahora = ts(2026, 12, 9, 17, 6)
        self.asignar(self.listos([self.salida], ahora), ahora)
        self.assertEqual(self.tarjetas(), ["budget-X-2026-12-09"])
        ruta = self.escribir_meta(self.salida.ruta / "corte.meta.json", meta_budget(id="budget-X09-envio"),
                                  ts(2026, 12, 9, 17, 10))
        ahora = ts(2026, 12, 9, 17, 11)
        listo = self.listo_de(ruta, ahora)
        antes = self.volcado()
        with mock.patch.object(self.estado, "marcar_pendiente", side_effect=sqlite3.OperationalError("disco lleno")):
            with self.assertRaises(sqlite3.OperationalError):
                asignar_meta(listo, self.estado, ahora)
        self.assertEqual(self.volcado(), antes)
        # La automática sigue, con sus archivos y en la cola; el meta no quedó listo y se reintenta.
        self.assertEqual(self.tarjetas(), ["budget-X-2026-12-09"])
        self.assertEqual(self.nombres("budget-X-2026-12-09"), sorted([PNG, PDF]))
        self.assertEqual(self.pendientes(), ["budget-X-2026-12-09"])
        self.assertEqual(self.estado.archivo(ruta).situacion, "esperando")
        ahora = ts(2026, 12, 9, 17, 12)
        self.assertEqual(asignar_meta(self.listo_de(ruta, ahora), self.estado, ahora), "budget-X09-envio")
        self.assertEqual(self.tarjetas(), ["budget-X09-envio"])

    def test_falla_a_media_de_un_reservado_no_deja_nada(self):
        [flyers] = self.carpetas("tmr_flyers")
        flyer = self.escribir(flyers.ruta / "2026-12-07.png", b"flyer v1", ts(2026, 12, 4, 10, 0))
        self.ciclo([flyers], ts(2026, 12, 4, 10, 1))  # la automática del flyer
        a_ponente = {"id": "tmr_ponentes-ana_perez-2026-12-07", "tipo": "tmr_ponentes",
                     "titulo": "TMR · mensaje a Ana Perez", "fecha": "2026-12-05T10:00:00-06:00",
                     "archivos": ["2026-12-07.png"]}
        self.escribir_meta(flyers.ruta / "ana.meta.json", a_ponente, ts(2026, 12, 5, 10, 0))
        self.ciclo([flyers], ts(2026, 12, 5, 10, 1))
        # El flyer cambia: se rehace la tarjeta del meta y luego falla la cola de la automática.
        self.escribir(flyer, b"flyer v2", ts(2026, 12, 6, 9, 0))
        ahora = ts(2026, 12, 6, 9, 1)
        [listo] = self.listos([flyers], ahora)
        real, llamadas = self.estado.marcar_pendiente, []

        def falla_la_segunda(card_id, cuando):
            llamadas.append(card_id)
            if len(llamadas) == 2:
                raise sqlite3.OperationalError("disco lleno")
            real(card_id, cuando)

        antes = self.volcado()
        with mock.patch.object(self.estado, "marcar_pendiente", side_effect=falla_la_segunda):
            with self.assertRaises(sqlite3.OperationalError):
                asignar_reservado(listo, reservados([flyers])[flyer], self.estado, ahora)
        self.assertEqual(llamadas, ["tmr_ponentes-ana_perez-2026-12-07", "tmr_flyer-2026-12-07"])
        self.assertEqual(self.volcado(), antes)  # ni la tarjeta del meta quedó rehecha


if __name__ == "__main__":
    unittest.main()
