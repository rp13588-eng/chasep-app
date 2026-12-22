# Corte desde el correo de Muse (publicado el 22-dic-2026; falta pegarlo en Workflow)

Muse baja del portal los Excel de compras y ventas y se los manda a Alejandro en un correo
"CHASEP interno – <AAAA-MM-DD> – semanal|cierre". La tarea CHASEP interno arma el corte con esos archivos en vez de
entrar al portal: `scripts/muse_correo.py` (hycite-reportes, en main desde el 22-dic-2026) los convierte a los
`hycite_*.json` que ya lee `build_data.py`. Si el correo no llegó o le falta algo, la tarea entra al portal como siempre.

- **Merch y premiums** salen de dos Excel (solo mercancía y mercancía + premiums); **misceláneos**, del total, cuando
  Muse mande `compras_total_*.xls` (sin él van en 0 y Total = Merch + Prem).
- **Patrocinador y nivel**: el Excel no los trae; salen del corte anterior (`data/latest.json`). Uno nuevo va sin
  patrocinador y se avisa.
- **Meses cerrados**: del corte anterior; en un cierre, el mes del Excel se suma.
- **Bonos**: el portal no los exporta; Muse escribe en el cuerpo del correo el total de cada mes y el estimado (con
  Recruiter y Leadership si los trae). **Fondo NL**: de la tabla del correo (periodo, cargos, pagos y saldo); si no
  viene, el del corte anterior.
- **Varios correos**: Muse puede mandar el corte en más de un correo con el mismo asunto (el 21-dic-2026, un complemento
  horas después con los Excel del total y las tablas). Cuentan los adjuntos y el texto de todos los de ese día.
- **Worker** (`worker/src/muse-correo.ts`): en los minutos 10 y 40 revisa el correo más nuevo, junta los adjuntos de todos los de ese día y manda un push (solo si cambió algo):
  "📧 Llegó el correo de Muse" o "⚠️ Correo de Muse incompleto" con lo que falta. Con `config.muse_correo.activo`
  además pide el corte a la Mac (la orden de "Entrar al portal" con corte); viene apagado.

Probado con los dos correos del 21-dic-2026 (misceláneos y fondo NL del complemento; el total cuadra con el que escribe Muse): compras (merch y premiums) iguales al corte del portal para todos los
distribuidores, mes y año; ventas del mes iguales; ventas del año difieren en 3 distribuidores porque Muse corrió una hora
después.

## Antes de pegarlo
1. ~~Publicar la rama `muse-correo` de hycite-reportes~~: hecho el 22-dic-2026 (main fc6a86e).
2. ~~Que Muse agregue `compras_total_*.xls`~~: ya los manda (complemento del 21-dic-2026).
3. ~~Instalar `xlrd`~~: desde el 22-dic-2026 el convertidor la instala solo si le falta (una vez, en `~/.cache/muse-correo/py`); sin internet se detiene con "ERROR" y la tarea entra al portal.

## En 🖥 Workflow

```text
Cambio aprobado por mí (<fecha>). No cambies nada más del prompt ni de la skill. Regístralo en la bitácora y confírmame en una línea.
En CHASEP interno (trig_015894voRXKt5YPDJqeK9o2T), pega este bloque justo antes del paso que entra al portal, tal cual:
«📧 CORTE DESDE EL CORREO DE MUSE (21-dic-2026): ANTES de entrar al portal, busca en Gmail los correos con asunto "CHASEP interno – <fecha> – semanal" o "… – cierre" de hoy o de ayer, con adjuntos; toma la fecha y el tipo del más nuevo y usa TODOS los correos con ese mismo asunto (Muse a veces manda un complemento).
1. Si entre todos traen compras_merch_MTD.xls, compras_merch_YTD.xls, compras_merchprem_MTD.xls, compras_merchprem_YTD.xls, ventas_territorio_MTD.xls y ventas_territorio_YTD.xls: baja los .xls de todos esos correos (con el mismo nombre; si uno se repite, el del correo más nuevo) a una carpeta nueva y vacía en la Mac mini, /tmp/muse-<fecha>/, y guarda ahí el texto de todos esos correos, uno tras otro, como cuerpo.txt.
2. En el repo de hycite-reportes corre: python3 -I scripts/muse_correo.py --xls /tmp/muse-<fecha> --previo data/latest.json --salida /tmp/muse-<fecha>/json --privado-previo out/privado.json --tipo <semanal o cierre, el del asunto>
3. Si termina con "OK": sigue el corte de siempre, pero con build_data.py --dir /tmp/muse-<fecha>/json (en vez de la carpeta de lo bajado del portal) y sin entrar al portal. Copia las líneas "AVISO:" en un aviso avisos-interno-<AAAA-MM-DD-HHMM> ("⚠️ Corte desde el correo de Muse: …"), salvo la de misceláneos en 0.
4. Si no hay correo, le falta un archivo o el comando dice "ERROR: …": entra al portal como siempre y pon el motivo en una línea del mismo aviso.»
```

## Cómo confirmar
- El push "📧 Llegó el correo de Muse" (o "⚠️ … incompleto") a los minutos 10 o 40 después de que llega el correo.
- La tarjeta del corte llega como siempre; si hubo avisos, también `avisos-interno-…`.
- Encender que el correo pida el corte solo (cuando Workflow ya tenga el bloque):
  `npx wrangler d1 execute chasep-reportes --remote --command "INSERT INTO config (clave, valor, actualizado) VALUES ('muse_correo', '{\"activo\":true,\"vistos\":[]}', datetime('now')) ON CONFLICT (clave) DO UPDATE SET valor = json_set(valor, '$.activo', json('true'))"`
