"""Fase 3: los textos de docs/fase-3/ que Alejandro pega en 🖥 Workflow.

Cada meta de ejemplo debe pasar el contrato del watcher y armar su tarjeta; la skill avisa con un Recordatorio y no
con PushNotification; y nada de ahí trae datos personales (el repo es público).
"""
import dataclasses
import json
import re
import sys
import time
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import tipos  # noqa: E402
from meta import leer_meta  # noqa: E402
from servidor_falso import png_de  # noqa: E402
from util import PruebaWatcher  # noqa: E402

DOCS = Path(__file__).resolve().parents[2] / "docs" / "fase-3"
ID_VALIDO = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")
FECHA = r"\d{4}-\d{2}-\d{2}"
IDS_FIJOS = {
    "budget": re.compile(r"^budget-[A-Z]-%s$" % FECHA),
    "compras": re.compile(r"^compras-(%s|\d{4}-\d{2})$" % FECHA),  # corte semanal o cierre de mes
    "quincena": re.compile(r"^quincena-(%s|aguinaldo-\d{4})$" % FECHA),
    "smartick": re.compile(r"^smartick-%s$" % FECHA),
    "tmr_ponentes": re.compile(r"^tmr_ponentes-%s-[A-Za-z0-9_.]+-(confirm|semana|jueves|flyer|lunes|zoom)$" % FECHA),
    "kof": re.compile(r"^kof-%s$" % FECHA),
    "avisos": re.compile(r"^avisos-[a-z]+-%s-\d{4}$" % FECHA),
    "portal": re.compile(r"^portal-%s$" % FECHA),
    "otros": re.compile(r"^otros-[a-z]+-%s-\d{4}$" % FECHA),
}


def bloques(texto: str, lenguaje: str):
    return re.findall(r"```%s\n(.*?)\n```" % lenguaje, texto, re.S)


def documentos():
    return sorted(DOCS.glob("*.md"))


def metas():
    """(archivo, meta) de cada bloque json de docs/fase-3."""
    return [(d.name, json.loads(b)) for d in documentos() for b in bloques(d.read_text(encoding="utf-8"), "json")]


def seccion_de_la_skill() -> str:
    [seccion] = bloques((DOCS / "skill-whatsapp-chrome.md").read_text(encoding="utf-8"), "markdown")
    return seccion


class TestDocsFase3(PruebaWatcher):
    def test_hay_documentos_y_ejemplos(self):
        self.assertTrue((DOCS / "LEEME.md").exists())
        self.assertGreaterEqual(len(metas()), 5)

    def test_metas_de_ejemplo_son_validas(self):
        for archivo, m in metas():
            with self.subTest(archivo=archivo, id=m.get("id")):
                ruta = self.escribir(self.tmp / archivo / ("%s.meta.json" % m["id"]),
                                     json.dumps(m, ensure_ascii=False).encode("utf-8"))
                meta = leer_meta(ruta)
                self.assertEqual((meta.id, meta.tipo), (m["id"], m["tipo"]))

    def test_ids_siguen_la_tabla(self):
        for archivo, m in metas():
            with self.subTest(archivo=archivo, id=m["id"]):
                self.assertRegex(m["id"], ID_VALIDO)
                self.assertTrue(m["id"].startswith(m["tipo"] + "-"), m["id"])
                if m["tipo"] in IDS_FIJOS:
                    self.assertRegex(m["id"], IDS_FIJOS[m["tipo"]])

    def test_cada_meta_de_ejemplo_arma_una_tarjeta(self):
        [salida] = [dataclasses.replace(c, ruta=self.tmp / "reportes_salida") for c in tipos.VIGILADAS]
        ejemplos = {}
        for _, m in metas():
            if m["id"] in ejemplos:
                continue  # el mismo ejemplo en dos documentos
            ejemplos[m["id"]] = m
            carpeta = salida.ruta / m["id"]
            self.escribir(carpeta / ("%s.meta.json" % m["id"]), json.dumps(m, ensure_ascii=False).encode("utf-8"))
            for n in m["archivos"]:
                datos = png_de(20, 20) if n.endswith(".png") else ("%s %s" % (m["id"], n)).encode("utf-8")
                self.escribir(carpeta / n, datos)
        with self.assertLogs("chasep", "INFO"):
            self.ciclo([salida], time.time() + 120)
        self.assertEqual(self.tarjetas(), sorted(ejemplos))  # una por ejemplo: dos personas el mismo día son dos
        for card_id, m in ejemplos.items():
            with self.subTest(id=card_id):
                self.assertEqual(self.estado.tarjeta(card_id).tipo, m["tipo"])
                nombres = sorted(unicodedata.normalize("NFC", x.nombre) for x in self.estado.miembros(card_id))
                self.assertEqual(nombres, sorted(m["archivos"]))

    def test_cada_tarea_trae_un_solo_bloque_para_su_prompt(self):
        for d in documentos():
            if d.name in ("LEEME.md", "skill-whatsapp-chrome.md", "portal.md", "portal-corte.md", "compras.md", "bonos.md",
                          "plaud.md", "plaud-ultimas-10.md", "muse-correo.md"):
                # muse-correo.md (22-dic-2026): bloque que se agrega a CHASEP interno (corte desde el correo de Muse).
                # plaud-ultimas-10.md (14-dic-2026): bloque de una sola vez que va debajo del de plaud.md.
                # bonos.md (14-dic-2026) también es un bloque que se agrega: a CHASEP interno y al cierre de HyCite.
                # plaud.md (14-dic-2026) se agrega a la tarea Acciones Plaud y manda sobre lo de Plaud de su prompt.
                # portal.md no es de una tarea: es un bloque que se agrega a dos (portal-corte.md, unos cambios a
                # CHASEP interno). El prompt de Compras es completo y lo lleva la sesión "dashboards": compras.md solo
                # guarda el contrato de su tarjeta (pruebas, abajo).
                continue
            with self.subTest(archivo=d.name):
                [bloque] = bloques(d.read_text(encoding="utf-8"), "markdown")
                self.assertTrue(bloque.startswith("## 📲 Tarjetas de esta tarea"), bloque[:60])
                self.assertIn("📲 MODO APP", bloque)

    def test_compras_ya_no_trae_bloque_para_pegar(self):
        # 8-dic-2026: el prompt completo de Compras vive fuera de este repo. Aquí no queda nada que Workflow pueda
        # bajar y pegar por error.
        texto = (DOCS / "compras.md").read_text(encoding="utf-8")
        self.assertEqual(bloques(texto, "markdown"), [])
        ids = sorted(json.loads(b)["id"] for b in bloques(texto, "json"))
        self.assertEqual(ids, ["compras-2026-12", "compras-2026-12-14"])  # un semanal y un cierre de mes

    def test_el_corte_pedido_desde_la_app_va_en_un_solo_mensaje(self):
        # Un mensaje para Workflow: nombra la tarea, lee el archivo que deja el watcher y no lleva links.
        texto = (DOCS / "portal-corte.md").read_text(encoding="utf-8")
        [mensaje] = bloques(texto, "text")
        self.assertIn("trig_015894voRXKt5YPDJqeK9o2T", mensaje)
        self.assertIn("chasep-app/estado/corte-pedido.json", mensaje)
        self.assertNotIn("http", mensaje)

    def test_el_bloque_del_portal_va_entero_en_el_mensaje(self):
        # Se pega tal cual en Workflow: trae el bloque dentro (nada que bajar de un link) y nombra las dos tareas.
        texto = (DOCS / "portal.md").read_text(encoding="utf-8")
        [mensaje] = bloques(texto, "text")
        self.assertIn('## 🔐 Tarjeta "Entrar al portal"', mensaje)
        for tarea in ("trig_015894voRXKt5YPDJqeK9o2T", "trig_01D3z4UH5P5QwgdVNyqFM4ec"):
            self.assertIn(tarea, mensaje)
        self.assertIn("`tipo`: portal.", mensaje)
        self.assertNotIn("http", mensaje)
        # El meta no lleva link, destinos ni pie: los pone la app.
        [meta] = [json.loads(b) for b in bloques(texto, "json")]
        self.assertEqual(sorted(meta), ["archivos", "fecha", "id", "kpi", "tipo", "titulo"])
        self.assertEqual(meta["archivos"], [])

    def test_la_skill_no_crea_recordatorios_ni_usa_push(self):
        # Fase 2 (6-dic-2026): la app avisa sola en el iPhone y la Mac; ya no hay Recordatorio por tarjeta.
        seccion = seccion_de_la_skill()
        self.assertTrue(seccion.startswith("## 📲 MODO APP"))
        self.assertIn("🔎 Dashboard interactivo: <link>", seccion)
        self.assertIn("No crees Recordatorios", seccion)
        self.assertIn("con Recordatorio", seccion)  # la regla que anula lo que digan los bloques de las tareas
        for texto in ("Mobile Documents", "cp -R", "wa.me", "make new reminder", 'name:"Abre CHASEP Reportes"'):
            self.assertNotIn(texto, seccion)
        for linea in seccion.splitlines():
            if "PushNotification" in linea:
                with self.subTest(linea=linea[:70]):
                    self.assertTrue(re.search(r"No uses|no mandes|Nunca|Mac mini no responde", linea), linea)

    def test_sin_datos_personales(self):
        telefono = re.compile(r"\+?\d(?: ?\d){9,}")
        for d in documentos():
            texto = d.read_text(encoding="utf-8")
            with self.subTest(archivo=d.name):
                for prohibido in ("zoom.us", "@gmail.com", "wa.me/"):
                    self.assertNotIn(prohibido, texto)
                self.assertIsNone(telefono.search(texto))


if __name__ == "__main__":
    import unittest
    unittest.main()
