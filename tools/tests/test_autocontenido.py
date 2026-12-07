"""Pruebas de tools/autocontenido.py. Sin red ni navegador: `baja` y `dibuja` son de mentira."""
import contextlib
import io
import json
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import autocontenido as a  # noqa: E402

BASE = "https://ejemplo.test/p/tablero/"


def red(recursos):
    """Un `baja` que responde con `recursos` ({url: (bytes, tipo)}) y apunta lo que se le pidió."""
    pedidos = []

    def baja(url):
        pedidos.append(url)
        if url not in recursos:
            raise OSError("404")
        datos, tipo = recursos[url]
        return datos, tipo, url
    baja.pedidos = pedidos
    return baja


class Incrustar(unittest.TestCase):
    def test_libreria_adentro_sin_src_y_sin_cerrar_el_script_antes(self):
        baja = red({"https://cdn.test/lib.js": (b"var a='</script>';", "application/javascript")})
        html, avisos = a.incrustar('<head><script src="https://cdn.test/lib.js" defer crossorigin="anonymous"></script></head>', BASE, baja)
        self.assertEqual(avisos, [])
        self.assertNotIn("src=", html)
        self.assertNotIn("defer", html)
        self.assertIn("var a='<\\/script>';", html)
        self.assertEqual(html.count("</script>"), 1)

    def test_ruta_relativa_contra_la_url_del_dashboard(self):
        baja = red({BASE + "app.js": (b"x()", "text/javascript")})
        html, _ = a.incrustar('<script src="app.js"></script>', BASE, baja)
        self.assertIn("x()", html)

    def test_lo_que_va_dentro_de_un_script_no_se_toca(self):
        codigo = "<script>el.innerHTML=`<img src=\"${foto}\"><link rel=\"stylesheet\" href=\"x.css\">`</script>"
        baja = red({})
        html, avisos = a.incrustar(codigo, BASE, baja)
        self.assertEqual(html, codigo)
        self.assertEqual(baja.pedidos, [])
        self.assertEqual(avisos, [])

    def test_estilos_con_sus_recursos_y_tipografias_latinas(self):
        fuentes = ("/* cyrillic */\n@font-face{font-family:X;src:url(https://fonts.gstatic.com/c.woff2)}\n"
                   "/* latin-ext */\n@font-face{font-family:X;src:url(https://fonts.gstatic.com/le.woff2)}\n"
                   "/* latin */\n@font-face{font-family:X;src:url(https://fonts.gstatic.com/l.woff2)}\n")
        baja = red({
            "https://fonts.googleapis.com/css2?family=X": (fuentes.encode(), "text/css"),
            "https://fonts.gstatic.com/le.woff2": (b"LE", "font/woff2"),
            "https://fonts.gstatic.com/l.woff2": (b"L", "font/woff2"),
            BASE + "css/sitio.css": (b"body{background:url('../img/f.png')}", "text/css"),
            "https://ejemplo.test/p/tablero/img/f.png": (b"PNG", "image/png"),
        })
        html, avisos = a.incrustar(
            '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
            '<link href="https://fonts.googleapis.com/css2?family=X" rel="stylesheet">'
            '<link rel="stylesheet" href="css/sitio.css" media="screen">'
            '<link rel="icon" href="img/icono.png">', BASE, baja)
        self.assertEqual(avisos, [])
        self.assertNotIn("<link", html)
        self.assertNotIn("cyrillic", html)
        self.assertNotIn("c.woff2", html)
        self.assertIn("data:font/woff2;base64,TEU=", html)   # "LE"
        self.assertIn("data:font/woff2;base64,TA==", html)   # "L"
        self.assertIn('<style media="screen">', html)
        self.assertIn("data:image/png;base64,UE5H", html)    # la ruta del CSS se resuelve contra el CSS
        self.assertNotIn("https://fonts.gstatic.com/c.woff2", baja.pedidos)

    def test_imagenes_adentro_y_lo_que_falla_se_queda_con_aviso(self):
        baja = red({BASE + "img/logo.png": (b"PNG", "application/octet-stream")})
        html, avisos = a.incrustar('<img class="l" src="img/logo.png" loading="lazy"><img src="img/no.png"><img src="data:x">', BASE, baja)
        self.assertIn('<img src="data:image/png;base64,UE5H" class="l">', html)
        self.assertIn('<img src="img/no.png">', html)
        self.assertEqual(len(avisos), 1)
        self.assertIn("img/no.png", avisos[0])

    def test_estilo_en_linea(self):
        baja = red({BASE + "f.png": (b"PNG", "image/png")})
        html, _ = a.incrustar("<style>.a{background:url(f.png)} .b{fill:url(#g)}</style>", BASE, baja)
        self.assertIn('url("data:image/png;base64,UE5H")', html)
        self.assertIn("url(#g)", html)


class Datos(unittest.TestCase):
    def test_el_fetch_va_primero_en_head_y_los_datos_no_cierran_el_script(self):
        html = a.con_datos("<html><head><title>x</title></head><body></body></html>", "servir", BASE,
                           {BASE + "data.json": {"cuerpo": '{"t":"</script><!--"}', "tipo": "application/json"}})
        self.assertTrue(html.startswith('<html><head><script data-chasep="datos">'))
        self.assertEqual(html.count("</script>"), 1)
        self.assertIn('MODO="servir"', html)
        self.assertIn(json.dumps(BASE), html)

    def test_sin_head_va_al_inicio(self):
        self.assertTrue(a.con_datos("<p>hola</p>", "grabar", BASE, {}).startswith("<script data-chasep"))

    def test_un_head_escrito_dentro_de_un_script_no_cuenta(self):
        html = a.con_datos("<script>var s='<head>'</script><head></head>", "grabar", BASE, {})
        self.assertTrue(html.startswith("<script>var s='<head>'</script><head><script data-chasep"))

    def test_el_dibujo_va_al_final_de_body(self):
        html = a.para_dibujar("<body><p>a</p><script>var x='</body>'</script></body></html>")
        self.assertTrue(html.endswith("})();</script></body></html>"))
        self.assertEqual(html.count('data-chasep="dibujo"'), 1)
        self.assertTrue(a.para_dibujar("<p>a</p>").startswith("<p>a</p><script data-chasep"))

    def test_llave_sin_consulta_y_contra_la_base(self):
        self.assertEqual(a.llave_de("data.json?v=123", BASE), BASE + "data.json")
        self.assertEqual(a.llave_de("https://docs.test/pub?gid=1&output=csv", BASE), "https://docs.test/pub")

    def test_rescatar_baja_lo_que_la_pagina_no_pudo_y_solo_texto(self):
        baja = red({"https://docs.test/pub?gid=1": (b"a,b\n1,2\n", "text/csv"), "https://x.test/f.bin": (b"\x00", "application/octet-stream")})
        grabado = {BASE + "ya.json": {"cuerpo": "{}", "tipo": "application/json"}}
        n = a.rescatar(["https://docs.test/pub?gid=1", "https://x.test/f.bin", "https://caido.test/x", BASE + "ya.json?v=1"], BASE, baja, grabado)
        self.assertEqual(n, 1)
        self.assertEqual(grabado["https://docs.test/pub"], {"cuerpo": "a,b\n1,2\n", "tipo": "text/csv"})
        self.assertNotIn(BASE + "ya.json?v=1", baja.pedidos)


class Foto(unittest.TestCase):
    def test_cuerpo_dibujado_sin_scripts_ni_noscript(self):
        dom = '<html><head></head><body class="x"><h1>Corte</h1><script>1</script><noscript>n</noscript><p>92%</p></body></html>'
        self.assertEqual(a.cuerpo_dibujado(dom), "<h1>Corte</h1><p>92%</p>")
        self.assertEqual(a.texto_visible("<style>p{}</style><p>Corte  92%</p><script>x</script>"), "Corte 92%")

    def test_la_foto_va_en_noscript_al_inicio_de_body(self):
        html = a.con_foto('<html><body class="b"><div id="app"></div></body></html>', "<h1>Corte</h1>")
        self.assertIn('<body class="b"><noscript data-chasep="foto"><style>body>:not(noscript){display:none!important}</style>\n<h1>Corte</h1>\n</noscript><div id="app">', html)


def leer(ruta):
    with open(ruta, encoding="utf-8") as f:
        return f.read()


def dom_dibujado(cuerpo, grabado=None, faltan=None):
    salida = json.dumps({"grabado": grabado or {}, "faltan": faltan or []})
    return ('<html data-chasep-listo="1"><head></head><body>%s<script type="application/json" id="__chasep_salida">%s</script></body></html>'
            % (cuerpo, salida))


class Armar(unittest.TestCase):
    PAGINA = b'<html><head><script src="lib.js"></script></head><body><div id="app"></div><script>fetch("data.json")</script></body></html>'

    def test_graba_con_internet_sirve_sin_internet_y_deja_la_foto(self):
        baja = red({BASE: (self.PAGINA, "text/html"), BASE + "lib.js": (b"L=1", "text/javascript")})
        vistas = []

        def dibuja(ruta, navegador, sin_red, espera, fragmento=""):
            html = leer(ruta)
            vistas.append((sin_red, fragmento, html))
            if not sin_red:
                return dom_dibujado("<h1>Corte 92%</h1>", {BASE + "data.json": {"cuerpo": '{"v":92}', "tipo": "application/json"}})
            return dom_dibujado("<h1>Corte 92%</h1>")
        html, avisos = a.armar(BASE + "#avance", "chrome", 5, baja, dibuja)
        self.assertEqual(avisos, [])
        self.assertEqual([(v[0], v[1]) for v in vistas], [(False, "avance"), (True, "avance")])
        self.assertIn('MODO="grabar"', vistas[0][2])
        self.assertIn('MODO="servir"', vistas[1][2])
        self.assertIn('{\\"v\\":92}', vistas[1][2])
        self.assertIn("L=1", html)
        self.assertIn('<noscript data-chasep="foto">', html)
        self.assertIn("<h1>Corte 92%</h1>", html)
        self.assertNotIn('data-chasep="dibujo"', html, "el script de dibujo no va en el archivo final")
        self.assertEqual(baja.pedidos[0], BASE, "la página se pide sin el #fragmento")

    def test_si_sin_internet_no_se_dibuja_falla_y_dice_que_falta(self):
        baja = red({BASE: (b"<html><head></head><body></body></html>", "text/html")})

        def dibuja(ruta, navegador, sin_red, espera, fragmento=""):
            return dom_dibujado("<p>Cargando…</p>", faltan=[BASE + "otro.json"]) if sin_red else dom_dibujado("<p>" + "dato " * 200 + "</p>")
        with self.assertRaises(a.Fallo) as e:
            a.armar(BASE, "chrome", 5, baja, dibuja)
        self.assertIn("otro.json", str(e.exception))

    def test_rescata_lo_que_fallo_y_vuelve_a_dibujar_con_esos_datos(self):
        baja = red({BASE: (self.PAGINA, "text/html"), BASE + "lib.js": (b"L=1", "text/javascript"),
                    "https://docs.test/pub?gid=1": (b"folio\n77\n", "text/csv")})
        con_red = []

        def dibuja(ruta, navegador, sin_red, espera, fragmento=""):
            html = leer(ruta)
            if sin_red:
                return dom_dibujado("<p>Registrados: 1</p>")
            con_red.append(html)
            return dom_dibujado("<p>Registrados: 1</p>", faltan=[] if len(con_red) > 1 else ["https://docs.test/pub?gid=1"])
        html, avisos = a.armar(BASE, "chrome", 5, baja, dibuja)
        self.assertEqual(len(con_red), 2)
        self.assertIn("https://docs.test/pub", con_red[1])
        self.assertIn("folio\\n77\\n", html)
        self.assertEqual(avisos, [])

    def test_lo_que_sin_internet_no_carga_sale_como_aviso(self):
        baja = red({BASE: (b"<html><head></head><body></body></html>", "text/html")})

        def dibuja(ruta, navegador, sin_red, espera, fragmento=""):
            return dom_dibujado("<p>Corte</p>", faltan=["https://api.test/x"] if sin_red else [])
        _, avisos = a.armar(BASE, "chrome", 5, baja, dibuja)
        self.assertEqual(avisos, ["sin internet no carga https://api.test/x"])


class Principal(unittest.TestCase):
    def test_sin_argumentos_explica_el_uso(self):
        with contextlib.redirect_stdout(io.StringIO()) as salida:
            self.assertEqual(a.main([]), 1)
            self.assertEqual(a.main(["solo-uno"]), 1)
        self.assertIn("Uso:", salida.getvalue())

    def test_una_url_que_no_es_http_no_se_baja(self):
        with self.assertRaises(a.Fallo):
            a.bajar("file:///etc/passwd")

    def test_sin_navegador_lo_dice(self):
        with self.assertRaises(a.Fallo):
            a.buscar_navegador_en([])


if __name__ == "__main__":
    unittest.main()
