"""Estado del watcher en SQLite: archivos vistos, tarjetas y sus miembros, SHA, pendientes de envío y marcas."""
from __future__ import annotations

import json
import sqlite3
import unicodedata
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator, List, NamedTuple, Optional

ESQUEMA = """
CREATE TABLE IF NOT EXISTS archivos(ruta TEXT PRIMARY KEY, carpeta TEXT, tamano INTEGER, mtime REAL, tiempo REAL,
  visto_desde REAL, sha256 TEXT, card_id TEXT, situacion TEXT);
CREATE TABLE IF NOT EXISTS tarjetas(id TEXT PRIMARY KEY, tipo TEXT, clave TEXT, primer_tiempo REAL, ultimo_tiempo REAL,
  meta_ruta TEXT, datos TEXT);
CREATE TABLE IF NOT EXISTS miembros(card_id TEXT, nombre_norm TEXT, nombre TEXT, ruta TEXT, sha256 TEXT, mime TEXT,
  bytes INTEGER, tiempo REAL, PRIMARY KEY(card_id, nombre_norm));
CREATE TABLE IF NOT EXISTS shas(sha256 TEXT PRIMARY KEY, card_id TEXT);
CREATE TABLE IF NOT EXISTS pendientes(card_id TEXT PRIMARY KEY, intentos INTEGER, proximo REAL, ultimo_error TEXT);
CREATE TABLE IF NOT EXISTS marcas(clave TEXT PRIMARY KEY, valor TEXT);
"""


def nfc(ruta) -> str:
    """La ruta como texto en NFC: macOS puede entregar los acentos en NFD."""
    return unicodedata.normalize("NFC", str(ruta))


class Archivo(NamedTuple):
    ruta: str
    carpeta: str
    tamano: int
    mtime: float
    tiempo: float
    visto_desde: float          # desde cuándo el tamaño y el mtime no cambian
    sha256: Optional[str]
    card_id: Optional[str]
    situacion: str              # esperando | listo | ignorado


class Tarjeta(NamedTuple):
    id: str
    tipo: str
    clave: Optional[str]
    primer_tiempo: float
    ultimo_tiempo: float
    meta_ruta: Optional[str]    # None = tarjeta automática
    datos: dict


class Miembro(NamedTuple):
    card_id: str
    nombre_norm: str
    nombre: str
    ruta: str
    sha256: str
    mime: str
    bytes: int
    tiempo: float


class Pendiente(NamedTuple):
    card_id: str
    intentos: int
    proximo: float              # no se intenta antes de esta hora
    ultimo_error: Optional[str]


def _tarjeta(fila) -> Tarjeta:
    return Tarjeta(*fila[:6], json.loads(fila[6]))


class Estado:
    def __init__(self, ruta_db):
        Path(ruta_db).parent.mkdir(parents=True, exist_ok=True)
        # Autocommit: las transacciones las abre y las cierra `transaccion()`. Si otro proceso escribe en el
        # archivo (importar.py con el watcher activo), se espera hasta 30 s; asignar_meta y asignar_reservado
        # calculan SHA dentro de su transacción.
        self.con = sqlite3.connect(str(ruta_db), timeout=30, isolation_level=None)
        self.con.executescript(ESQUEMA)
        self._nivel = 0

    @contextmanager
    def transaccion(self) -> Iterator[None]:
        """Todo o nada. Es reentrante: solo la más externa hace BEGIN y COMMIT, o ROLLBACK si algo falla,
        aunque la falla venga de adentro; las de adentro se suman a ella.

        La más externa toma el candado de escritura al empezar (BEGIN IMMEDIATE): si otro proceso lo tiene,
        espera su turno. Con un BEGIN diferido, una llamada que lee y luego escribe fallaría al instante con
        "database is locked", porque SQLite no espera al pasar de lectura a escritura."""
        if self._nivel:
            self._nivel += 1
            try:
                yield
            finally:
                self._nivel -= 1
            return
        self.con.execute("BEGIN IMMEDIATE")
        self._nivel = 1
        try:
            yield
            self.con.execute("COMMIT")
        except BaseException:
            if self.con.in_transaction:  # también si el COMMIT mismo falló
                self.con.execute("ROLLBACK")
            raise
        finally:
            self._nivel = 0

    # ---------- archivos ----------

    def archivo(self, ruta) -> Optional[Archivo]:
        fila = self.con.execute("SELECT * FROM archivos WHERE ruta = ?", (nfc(ruta),)).fetchone()
        return Archivo(*fila) if fila else None

    def guardar_archivo(self, a: Archivo) -> None:
        with self.transaccion():
            self.con.execute("INSERT OR REPLACE INTO archivos VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                             a._replace(ruta=nfc(a.ruta)))

    # ---------- tarjetas ----------

    def tarjeta(self, card_id: str) -> Optional[Tarjeta]:
        fila = self.con.execute("SELECT * FROM tarjetas WHERE id = ?", (card_id,)).fetchone()
        return _tarjeta(fila) if fila else None

    def guardar_tarjeta(self, t: Tarjeta) -> None:
        with self.transaccion():
            self.con.execute("INSERT OR REPLACE INTO tarjetas VALUES (?, ?, ?, ?, ?, ?, ?)",
                             (*t[:6], json.dumps(t.datos, ensure_ascii=False, sort_keys=True)))

    def tarjeta_cercana(self, tipo: str, tiempo: float, ventana: float) -> Optional[Tarjeta]:
        """La tarjeta del tipo cuyo `ultimo_tiempo` queda más cerca de `tiempo`, a no más de `ventana`."""
        fila = self.con.execute(
            "SELECT * FROM tarjetas WHERE tipo = ? AND abs(ultimo_tiempo - ?) <= ? "
            "ORDER BY abs(ultimo_tiempo - ?), id LIMIT 1", (tipo, tiempo, ventana, tiempo)).fetchone()
        return _tarjeta(fila) if fila else None

    def tarjetas_con(self, ruta, sha: str) -> List[Tarjeta]:
        """Las tarjetas que tienen un miembro con esa ruta o con ese SHA."""
        filas = self.con.execute(
            "SELECT * FROM tarjetas WHERE id IN (SELECT card_id FROM miembros WHERE ruta = ? OR sha256 = ?) ORDER BY id",
            (nfc(ruta), sha))
        return [_tarjeta(f) for f in filas]

    def reemplazar_tarjeta(self, vieja: str, nueva: str) -> None:
        """Quita `vieja` (con sus miembros y su envío pendiente); sus SHA y archivos pasan a `nueva`."""
        with self.transaccion():
            self.con.execute("DELETE FROM tarjetas WHERE id = ?", (vieja,))
            self.con.execute("DELETE FROM miembros WHERE card_id = ?", (vieja,))
            self.con.execute("DELETE FROM pendientes WHERE card_id = ?", (vieja,))
            self.con.execute("UPDATE shas SET card_id = ? WHERE card_id = ?", (nueva, vieja))
            self.con.execute("UPDATE archivos SET card_id = ? WHERE card_id = ?", (nueva, vieja))

    # ---------- miembros ----------

    def miembros(self, card_id: str) -> List[Miembro]:
        filas = self.con.execute("SELECT * FROM miembros WHERE card_id = ? ORDER BY nombre_norm", (card_id,))
        return [Miembro(*f) for f in filas]

    def poner_miembro(self, m: Miembro) -> bool:
        """Agrega o reemplaza el miembro; gana el `tiempo` mayor. Su SHA queda registrado si aún no lo estaba."""
        m = m._replace(ruta=nfc(m.ruta))
        with self.transaccion():
            actual = self.con.execute("SELECT tiempo FROM miembros WHERE card_id = ? AND nombre_norm = ?",
                                      (m.card_id, m.nombre_norm)).fetchone()
            if actual is not None and actual[0] >= m.tiempo:
                return False
            self.con.execute("INSERT OR REPLACE INTO miembros VALUES (?, ?, ?, ?, ?, ?, ?, ?)", m)
            self.con.execute("INSERT OR IGNORE INTO shas VALUES (?, ?)", (m.sha256, m.card_id))
        return True

    def quitar_miembro(self, m: Miembro) -> None:
        """Saca el miembro de su tarjeta. Su SHA deja `shas` si ningún otro miembro lo tiene; si otro lo tiene,
        `shas` apunta a la tarjeta de ese otro."""
        with self.transaccion():
            self.con.execute("DELETE FROM miembros WHERE card_id = ? AND nombre_norm = ?", (m.card_id, m.nombre_norm))
            otra = self.con.execute("SELECT card_id FROM miembros WHERE sha256 = ? ORDER BY card_id LIMIT 1",
                                    (m.sha256,)).fetchone()
            if otra is None:
                self.con.execute("DELETE FROM shas WHERE sha256 = ?", (m.sha256,))
            else:
                self.con.execute("UPDATE shas SET card_id = ? WHERE sha256 = ? AND card_id = ?",
                                 (otra[0], m.sha256, m.card_id))

    def miembros_en(self, ruta) -> List[Miembro]:
        """Los miembros de cualquier tarjeta que apuntan a esa ruta."""
        filas = self.con.execute("SELECT * FROM miembros WHERE ruta = ? ORDER BY card_id", (nfc(ruta),))
        return [Miembro(*f) for f in filas]

    def miembros_cerca(self, tiempo: float, ventana: float) -> List[Miembro]:
        filas = self.con.execute("SELECT * FROM miembros WHERE abs(tiempo - ?) <= ? ORDER BY card_id, nombre_norm",
                                 (tiempo, ventana))
        return [Miembro(*f) for f in filas]

    # ---------- SHA, pendientes y marcas ----------

    def card_de_sha(self, sha: str, tipo: Optional[str] = None) -> Optional[str]:
        """La tarjeta registrada con ese SHA en `shas` (la primera que lo tuvo). Con `tipo`, una de ese tipo que
        lo tenga en un miembro o en `shas`. None si no hay."""
        if tipo is None:
            fila = self.con.execute("SELECT card_id FROM shas WHERE sha256 = ?", (sha,)).fetchone()
        else:
            fila = self.con.execute(
                "SELECT id FROM tarjetas WHERE tipo = ? AND id IN (SELECT card_id FROM shas WHERE sha256 = ? "
                "UNION SELECT card_id FROM miembros WHERE sha256 = ?) ORDER BY id LIMIT 1", (tipo, sha, sha)).fetchone()
        return fila[0] if fila else None

    def marcar_pendiente(self, card_id: str, cuando: float) -> None:
        """La tarjeta cambió: hay que mandarla a partir de `cuando`, con el contador de intentos en cero.
        Cada cambio vuelve a fijar `cuando`, así que la espera se cuenta desde el último."""
        with self.transaccion():
            self.con.execute("INSERT OR REPLACE INTO pendientes VALUES (?, 0, ?, NULL)", (card_id, cuando))

    def marca(self, clave: str) -> Optional[str]:
        fila = self.con.execute("SELECT valor FROM marcas WHERE clave = ?", (clave,)).fetchone()
        return fila[0] if fila else None

    def poner_marca(self, clave: str, valor: str) -> None:
        with self.transaccion():
            self.con.execute("INSERT OR REPLACE INTO marcas VALUES (?, ?)", (clave, valor))

    def pendientes_vencidos(self, ahora: float) -> List[Pendiente]:
        """Los envíos que ya toca intentar, el que lleva más tiempo esperando primero."""
        filas = self.con.execute("SELECT * FROM pendientes WHERE proximo <= ? ORDER BY proximo, card_id", (ahora,))
        return [Pendiente(*f) for f in filas]

    def terminar_pendiente(self, p: Pendiente) -> bool:
        """Saca el envío de la cola, salvo que la tarjeta haya vuelto a cambiar desde que se leyó `p`
        (`marcar_pendiente` lo deja con otro `proximo`): entonces sigue en la cola. True si lo sacó."""
        with self.transaccion():
            cur = self.con.execute("DELETE FROM pendientes WHERE card_id = ? AND intentos = ? AND proximo = ?",
                                   (p.card_id, p.intentos, p.proximo))
            return cur.rowcount > 0

    def reprogramar_pendiente(self, p: Pendiente, intentos: int, proximo: float, error: str) -> bool:
        """Anota el fallo y la hora del siguiente intento, con la misma salvedad que `terminar_pendiente`."""
        with self.transaccion():
            cur = self.con.execute(
                "UPDATE pendientes SET intentos = ?, proximo = ?, ultimo_error = ? "
                "WHERE card_id = ? AND intentos = ? AND proximo = ?",
                (intentos, proximo, error, p.card_id, p.intentos, p.proximo))
            return cur.rowcount > 0

    def rutas_con_sha(self, sha: str) -> List[str]:
        """Las rutas que se vieron con ese contenido, en archivos o en miembros de cualquier tarjeta."""
        filas = self.con.execute("SELECT ruta FROM archivos WHERE sha256 = ? UNION SELECT ruta FROM miembros "
                                 "WHERE sha256 = ? ORDER BY 1", (sha, sha))
        return [f[0] for f in filas]
