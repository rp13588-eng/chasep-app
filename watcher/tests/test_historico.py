"""Histórico de los comparativos: qué se arma con latest.json, qué se sube y qué no se repite."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import historico  # noqa: E402
from util import PruebaWatcher  # noqa: E402

LATEST = {
    "fecha_corte": "2026-12-07",
    "subterritorios": {"ALFA": {"premier": "CHASEP", "lider_nombre": "Ana"}, "GAMA": {"premier": "MEJAB"}},
    "companias": {"100": {"nombre": "Los Robles", "s": "ALFA", "lider": "100"}},
    "distribuidores": {"100": {"n": "Ana Uno", "s": "ALFA", "c": "100"}},
    "compras": {
        "meses": {"202611": [["100", 1, 2, 0, 3, 4, 0]], "202610": [["100", 5, 0, 0, 0, 0, 0]]},
        "MTD": {"periodo": "CURRENT", "filas": [["100", 9, 0, 0, 8, 0, 0]]},
    },
    "ventas": {"meses": {"202611": [["100", 7, 6]]}, "MTD": {"periodo": "CURRENT", "filas": [["100", 1, 1]]}},
}


class Cliente:
    def __init__(self):
        self.subidos = []

    def historico(self, cuerpo):
        self.subidos.append(cuerpo)
        return {"resumen": "ok %s" % cuerpo["fuente"]}


class PruebaHistorico(PruebaWatcher):
    def test_cuerpo_de_hycite_con_mes_en_curso_parcial(self):
        c = historico.cuerpo_hycite(LATEST)
        self.assertEqual([(m["mes"], m["al"], m["parcial"]) for m in c["meses"]],
                         [("202610", "2026-10-31", False), ("202611", "2026-11-30", False), ("202612", "2026-12-07", True)])
        self.assertEqual(c["subs"][0], {"sub": "ALFA", "red": "CHASEP", "lider": "Ana"})
        self.assertEqual(c["dists"], [{"dist": "100", "nombre": "Ana Uno", "sub": "ALFA", "compania": "100"}])
        self.assertEqual(c["meses"][1]["ventas"], [["100", 7, 6]])
        # En un cierre el MTD es el mes que cerró, completo; si ya está en los meses no se repite.
        cierre = dict(LATEST, compras=dict(LATEST["compras"], MTD={"periodo": "202611", "filas": []}))
        self.assertEqual([m["mes"] for m in historico.cuerpo_hycite(cierre)["meses"]], ["202610", "202611"])

    def test_sube_solo_lo_que_cambio_y_un_corte_nuevo_de_budget(self):
        rutas = historico.rutas()
        self.escribir(rutas["hycite"], json.dumps(LATEST).encode())
        self.escribir(rutas["icebreakers"], b'{"reports": []}')
        self.escribir(historico.BUDGET_INICIAL, b'[["D13", "2026-12-13"]]')
        cliente = Cliente()
        lineas = historico.revisar(cliente)
        self.assertEqual([c["fuente"] for c in cliente.subidos], ["hycite", "icebreakers", "budget"])
        self.assertTrue(cliente.subidos[2]["reemplazar"])
        self.assertIn("HISTORICO hycite: ok hycite", lineas)
        # Sin cambios no sube nada; un corte nuevo en la carpeta de budget sí, sin reemplazar.
        self.assertEqual(historico.revisar(cliente), [])
        self.escribir(historico.carpeta_budget() / "X16.json", b'[["X16", "2026-12-16"]]')
        historico.revisar(cliente)
        self.assertEqual(cliente.subidos[-1], {"fuente": "budget", "reemplazar": False, "filas": [["X16", "2026-12-16"]]})

    def test_seco_no_sube_y_un_error_no_detiene_a_las_demas(self):
        rutas = historico.rutas()
        self.escribir(rutas["hycite"], b"no es json")
        self.escribir(rutas["crecimiento"], b'{"years": {}}')
        self.assertEqual(historico.revisar(None, seco=True)[0][:24], "HISTORICO hycite: ERROR ")
        cliente = Cliente()
        lineas = historico.revisar(cliente)
        self.assertEqual([c["fuente"] for c in cliente.subidos], ["crecimiento"])
        self.assertTrue(lineas[0].startswith("HISTORICO hycite: ERROR"))
