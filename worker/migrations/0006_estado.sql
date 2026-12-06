-- Fase 4 · Estado: qué llegó, a qué hora se esperaba y qué faltó.

-- Una fila por cada POST /ingest que no es importación: cuándo llegó algo de ese tipo.
CREATE TABLE llegadas (card_id TEXT NOT NULL, tipo TEXT NOT NULL, en TEXT NOT NULL);
CREATE INDEX llegadas_tipo_en ON llegadas (tipo, en);

-- Corridas esperadas que no llegaron. `avisada` es NULL mientras el aviso espera al resumen de las 7:00.
CREATE TABLE faltas (tipo TEXT NOT NULL, esperada TEXT NOT NULL, detectada TEXT NOT NULL, avisada TEXT,
  PRIMARY KEY (tipo, esperada));

-- Lo que ya existe: las importadas llegaron cuando se generó su envío; las demás, cuando se crearon.
INSERT INTO llegadas (card_id, tipo, en)
  SELECT id, tipo, CASE WHEN importado = 1 THEN generado ELSE creado END FROM cards;

-- Horarios de docs/fase-3 (hora de CDMX). `desde`: 6-dic-2026 a las 17:05 CDMX; lo anterior no se vigila.
-- Icebreakers va sin vigilar: solo deja tarjeta cuando hay corte nuevo. CHASEP interno y HyCite esperan 2 h
-- (120 min) porque dependen de que Alejandro entre al portal; CHASEP interno no corre el lunes que cae en día 1.
INSERT INTO config (clave, valor, actualizado) VALUES ('horarios', '{"desde":"2026-12-06T23:05:00.000Z","tipos":[{"tipo":"budget","vigilar":true,"cada":"semana","dias":[0,3],"horas":["17:05"]},{"tipo":"compras","vigilar":true,"cada":"semana","dias":[1],"horas":["17:52"]},{"tipo":"chasep_interno","vigilar":true,"cada":"semana","dias":[1],"horas":["09:28"],"tolerancia":120,"excepto":[1]},{"tipo":"hycite","vigilar":true,"cada":"mes","dias":[1,10,20],"horas":["10:49"],"tolerancia":120},{"tipo":"icebreakers","vigilar":false,"cada":"semana","dias":[1,2,3,4,5,6],"horas":["11:25","19:25"]},{"tipo":"bootcamp_corte","vigilar":true,"cada":"semana","dias":[1],"horas":["18:40"]},{"tipo":"tmr_recordatorio","vigilar":true,"cada":"semana","dias":[2],"horas":["09:00"]},{"tipo":"smartick","vigilar":true,"cada":"semana","dias":[0,1,2,3,4,5,6],"horas":["21:39"]},{"tipo":"kof","vigilar":true,"cada":"mes","dias":[1],"horas":["08:49"]},{"tipo":"quincena","vigilar":true,"cada":"mes","dias":[14,-2],"horas":["16:56"]}]}', '2026-12-06T23:05:00.000Z');
