-- CHASEP Oficina con sucursales (15-dic-2026; docs/oficina/contrato.md, "Sucursales"). Cada fila de oficina_ajustes es una
-- sucursal (id 1 = la que ya existía); lo demás lleva `sucursal`. Padrón de distribuidores leído del archivo de Drive.
-- 0021: Plaud trae la 0020.

-- Sucursales: oficina_ajustes deja de ser de una sola fila. Tarifas de renta por nivel (DJ y autorizado) y la clave con la
-- que el archivo de distribuidores nombra a la sucursal (columna SUCURSAL; vacía = no se liga).
CREATE TABLE oficina_ajustes_nueva (
  id INTEGER PRIMARY KEY,
  nombre TEXT NOT NULL,
  admin_nombre TEXT NOT NULL DEFAULT '',
  admin_correo TEXT NOT NULL DEFAULT '',
  recargo INTEGER NOT NULL DEFAULT 250000,
  dias_aviso INTEGER NOT NULL DEFAULT 5,
  dias_limite INTEGER NOT NULL DEFAULT 3,
  umbral_pct INTEGER NOT NULL DEFAULT 30,
  caja_pct INTEGER NOT NULL DEFAULT 25,
  correo_activo INTEGER NOT NULL DEFAULT 1,
  icloud_activo INTEGER NOT NULL DEFAULT 1,
  ensayo INTEGER NOT NULL DEFAULT 1,
  rentas_desde TEXT NOT NULL DEFAULT '',
  renta_autorizado INTEGER NOT NULL DEFAULT 1000000,
  renta_dj INTEGER NOT NULL DEFAULT 900000,
  padron_clave TEXT NOT NULL DEFAULT ''
);
INSERT INTO oficina_ajustes_nueva (id, nombre, admin_nombre, admin_correo, recargo, dias_aviso, dias_limite, umbral_pct, caja_pct, correo_activo, icloud_activo, ensayo, rentas_desde, padron_clave)
  SELECT id, nombre, admin_nombre, admin_correo, recargo, dias_aviso, dias_limite, umbral_pct, caja_pct, correo_activo, icloud_activo, ensayo, rentas_desde, 'BOULEVARES' FROM oficina_ajustes;
DROP TABLE oficina_ajustes;
ALTER TABLE oficina_ajustes_nueva RENAME TO oficina_ajustes;

-- Un equipo puede llevar varias sucursales (mismo PIN); el código de alta es de una sucursal.
CREATE TABLE oficina_equipo_sucursales (equipo_id TEXT NOT NULL, sucursal INTEGER NOT NULL, PRIMARY KEY (equipo_id, sucursal));
INSERT INTO oficina_equipo_sucursales (equipo_id, sucursal) SELECT id, 1 FROM oficina_equipos;
ALTER TABLE oficina_codigos ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;

ALTER TABLE oficina_personas ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE oficina_conceptos ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE oficina_distribuidores ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE oficina_distribuidores ADD COLUMN nivel TEXT NOT NULL DEFAULT '';
ALTER TABLE oficina_nomina ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE oficina_gastos ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE oficina_caja ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;
ALTER TABLE oficina_ajustes_pedidos ADD COLUMN sucursal INTEGER NOT NULL DEFAULT 1;

-- Quincenas: el mismo id ("AAAA-MM-1|2") en cada sucursal.
CREATE TABLE oficina_quincenas_nueva (
  sucursal INTEGER NOT NULL DEFAULT 1,
  id TEXT NOT NULL,
  inicio TEXT NOT NULL,
  fin TEXT NOT NULL,
  pago TEXT NOT NULL,
  limite TEXT NOT NULL,
  aviso TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'enviada', 'ajustes', 'aprobada')),
  enviada_en TEXT,
  aprobada_en TEXT,
  ensayo INTEGER NOT NULL DEFAULT 0,
  cargada INTEGER NOT NULL DEFAULT 0,
  totales_json TEXT,
  foto_json TEXT,
  PRIMARY KEY (sucursal, id)
);
INSERT INTO oficina_quincenas_nueva (sucursal, id, inicio, fin, pago, limite, aviso, estado, enviada_en, aprobada_en, ensayo, cargada, totales_json, foto_json)
  SELECT 1, id, inicio, fin, pago, limite, aviso, estado, enviada_en, aprobada_en, ensayo, cargada, totales_json, foto_json FROM oficina_quincenas;
DROP TABLE oficina_quincenas;
ALTER TABLE oficina_quincenas_nueva RENAME TO oficina_quincenas;

-- Cargos: además de renta, recargo y multa, el ingreso adicional que cobre la administradora (no cambia la renta).
CREATE TABLE oficina_cargos_nueva (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  distribuidor_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('renta', 'recargo', 'multa', 'adicional')),
  monto INTEGER NOT NULL,
  motivo TEXT,
  mes_origen TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'quitar_pendiente', 'quitado')),
  motivo_quitar TEXT,
  ensayo INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL
);
INSERT INTO oficina_cargos_nueva (id, distribuidor_id, mes, tipo, monto, motivo, mes_origen, estado, motivo_quitar, ensayo, creado)
  SELECT id, distribuidor_id, mes, tipo, monto, motivo, mes_origen, estado, motivo_quitar, ensayo, creado FROM oficina_cargos;
DROP TABLE oficina_cargos;
ALTER TABLE oficina_cargos_nueva RENAME TO oficina_cargos;
CREATE UNIQUE INDEX oficina_cargos_unico ON oficina_cargos (distribuidor_id, mes, tipo, mes_origen) WHERE tipo IN ('renta', 'recargo');

-- Padrón: el archivo de Drive de distribuidores (pestañas CHASEP y MEJAB), leído una vez al día. Solo lectura del archivo.
CREATE TABLE oficina_padron (
  numero TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  nivel TEXT NOT NULL,
  sucursal TEXT NOT NULL,
  red TEXT NOT NULL,
  actualizado TEXT NOT NULL
);

-- Ajustes generales de Oficina (clave → valor): `padron_archivo`, el id del archivo de Drive (no va en el repo).
CREATE TABLE oficina_config (clave TEXT PRIMARY KEY, valor TEXT NOT NULL);
