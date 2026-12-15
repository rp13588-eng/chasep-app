-- CHASEP Oficina (14-dic-2026; docs/oficina/contrato.md). App aparte con PIN para la administradora, en este mismo Worker.
-- Dinero en centavos enteros; fechas "AAAA-MM-DD"; momentos en ISO UTC. Ningún dato real va en el repo: todo se captura en la app.
-- 0018: el siguiente libre de main al 14-dic-2026 (main llega a 0017).

CREATE TABLE oficina_ajustes (
  id INTEGER PRIMARY KEY CHECK (id = 1),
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
  -- Primer mes real ("AAAA-MM"), puesto al apagar el ensayo: antes de él no nacen rentas ni recargos.
  rentas_desde TEXT NOT NULL DEFAULT ''
);
INSERT INTO oficina_ajustes (id, nombre) VALUES (1, 'Boulevares');

-- Acceso: código de alta de un solo uso (15 min), equipos con secreto + PIN, sesiones de 12 h.
CREATE TABLE oficina_codigos (hash TEXT PRIMARY KEY, vence TEXT NOT NULL);
CREATE TABLE oficina_equipos (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  secreto_hash TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  pin_sal TEXT NOT NULL,
  intentos INTEGER NOT NULL DEFAULT 0,
  bloqueado INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL,
  ultimo_uso TEXT,
  revocado INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE oficina_sesiones (token_hash TEXT PRIMARY KEY, equipo_id TEXT NOT NULL, expira TEXT NOT NULL);
CREATE TABLE oficina_suscripciones (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, equipo_id TEXT NOT NULL);

-- Catálogo. Nada se borra: altas y bajas con fecha; el sueldo guarda su historial.
CREATE TABLE oficina_personas (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, alta TEXT NOT NULL, baja TEXT);
CREATE TABLE oficina_sueldos (persona_id INTEGER NOT NULL, desde TEXT NOT NULL, mensual INTEGER NOT NULL, PRIMARY KEY (persona_id, desde));
CREATE TABLE oficina_conceptos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  bloque TEXT NOT NULL CHECK (bloque IN ('fijo', 'variable', 'imss', 'impuestos', 'honorarios')),
  monto_fijo INTEGER,
  quincena INTEGER CHECK (quincena IN (1, 2)),
  alta TEXT NOT NULL,
  baja TEXT
);
CREATE TABLE oficina_distribuidores (id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT NOT NULL, nombre TEXT NOT NULL, renta INTEGER NOT NULL, alta TEXT NOT NULL, baja TEXT);

-- Quincenas: id "AAAA-MM-1|2". totales_json es la foto al enviar, para comparar con la siguiente.
CREATE TABLE oficina_quincenas (
  id TEXT PRIMARY KEY,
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
  -- La quincena tal como se mandó (VistaQuincena): enviada y aprobada se muestran así, aunque cambie el catálogo.
  foto_json TEXT
);
CREATE TABLE oficina_nomina (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quincena_id TEXT NOT NULL,
  persona_id INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('bono', 'falta', 'descuento', 'apoyo', 'prestamo')),
  dias INTEGER,
  monto INTEGER NOT NULL,
  nota TEXT
);
CREATE TABLE oficina_gastos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quincena_id TEXT NOT NULL,
  concepto_id INTEGER NOT NULL,
  monto INTEGER NOT NULL,
  nota TEXT,
  UNIQUE (quincena_id, concepto_id)
);
CREATE TABLE oficina_caja (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quincena_id TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('deposito', 'gasto')),
  concepto TEXT NOT NULL,
  monto INTEGER NOT NULL,
  fecha TEXT NOT NULL
);

-- Distribuidores: rentas, recargos y multas; los pagos se aplican al cargo vivo más viejo.
CREATE TABLE oficina_cargos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  distribuidor_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('renta', 'recargo', 'multa')),
  monto INTEGER NOT NULL,
  motivo TEXT,
  mes_origen TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'quitar_pendiente', 'quitado')),
  motivo_quitar TEXT,
  ensayo INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL
);
-- Una renta por distribuidor y mes, y un recargo por renta atrasada (las multas pueden ser varias).
CREATE UNIQUE INDEX oficina_cargos_unico ON oficina_cargos (distribuidor_id, mes, tipo, mes_origen) WHERE tipo IN ('renta', 'recargo');
CREATE TABLE oficina_pagos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  distribuidor_id INTEGER NOT NULL,
  fecha TEXT NOT NULL,
  monto INTEGER NOT NULL,
  forma TEXT NOT NULL CHECK (forma IN ('transferencia', 'efectivo', 'deposito')),
  referencia TEXT,
  nota TEXT,
  ensayo INTEGER NOT NULL DEFAULT 0,
  creado TEXT NOT NULL
);

CREATE TABLE oficina_ajustes_pedidos (id INTEGER PRIMARY KEY AUTOINCREMENT, quincena_id TEXT NOT NULL, linea TEXT NOT NULL, nota TEXT NOT NULL, creado TEXT NOT NULL, resuelto TEXT);

-- Lo que el cron ya hizo (aviso5:<quincena>, icloud:<quincena>, recargo:<mes>…): cada cosa sale una sola vez.
CREATE TABLE oficina_hechos (clave TEXT PRIMARY KEY, hecho TEXT NOT NULL);

-- Recordatorios en la app Recordatorios (iCloud) de Alejandro: el Worker deja la orden y el watcher de la Mac mini la crea con
-- osascript (los Recordatorios de iCloud no se ven por CalDAV). Genérica: la usa Oficina y puede usarla cualquier otra parte.
CREATE TABLE recordatorios_orden (uid TEXT PRIMARY KEY, titulo TEXT NOT NULL, nota TEXT NOT NULL, vence TEXT NOT NULL, creado TEXT NOT NULL, hecho TEXT);

-- Avisos a Alejandro que caen en su silencio (22:00–6:00): salen en el primer disparo del cron después.
CREATE TABLE oficina_avisos_cola (clave TEXT PRIMARY KEY, titulo TEXT NOT NULL, cuerpo TEXT NOT NULL, creado TEXT NOT NULL);
