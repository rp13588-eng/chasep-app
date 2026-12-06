# Quincena CHASEP · nómina y gastos (días 14 y fin de mes, 16:56)

- **Tarea:** "Quincena CHASEP · nómina y gastos". Hoy hay dos:
  - **`trig_01KTJt779iohtMvnRgpiKPZV`:** la activa, que corre el 14-dic. El 1-dic se movió a un canal y quedó **sin la Mac mini, sin conectores (Google Sheets, Drive, Gmail) y sin modelo**. Así va a fallar. Workflow no la ve: el 3-dic le dio "not found".
  - **`trig_01Dsf5jcqLySSYEhqpd52so5`:** la vieja, pausada desde el 1-dic ("moved_to_project"). Esa sí tiene la Mac mini (remote-devices), los conectores y claude-opus-5-5. El prompt de las dos es idéntico.
- **Horario:** 16:56 CDMX. Toca el 14 (quincena 1), el penúltimo día del mes (quincena 2) y el 18 de diciembre (aguinaldo).
- **En 🖥 Workflow:**
  1. Que la Quincena corra ligada a la Mac mini y con sus conectores. Lo directo es reactivar la vieja, con el mismo horario. Si no se deja, se crea otra igual a la vieja.
  2. Pegar el bloque de abajo al inicio de su prompt.
  3. Pausar la del canal, para que no corran dos. Si Workflow no la ve, la pausa Alejandro en la app de Claude, o yo desde aquí si él lo pide.

```markdown
## 📲 Tarjetas de esta tarea · Fase 3 (6-dic-2026; manda sobre los pasos de WhatsApp de este prompt)
Esta tarea ya no usa WhatsApp. Deja la quincena como una sola tarjeta en la app CHASEP Reportes, según la sección "📲 MODO APP" de la skill whatsapp-chrome (cárgala con la herramienta Skill). Alejandro se la reenvía a Vanessa desde la app y ahí anota su confirmación.
- **Paso 4:** guarda los archivos en ~/Claude/Quincenas y manda el SendUserFile como siempre. Ya no copies nada a ~/Claude/WhatsApp/salida.
- **Paso 5 (envío a Vanessa):** no lo mandes por WhatsApp. Antes, revisa con `ls` (osascript) si ya existe la carpeta de la tarjeta en /Users/alejandrosepulveda/Claude/Reportes/salida/. Si ya tiene su meta, responde "Ya se había enviado" y termina, salvo que Alejandro haya pedido una corrección (ver abajo). Si no, deja la tarjeta:
  - `id`: `quincena-<AAAA-MM-DD de la columna>` (ej. quincena-2026-12-15 para la columna "15 dic"). Aguinaldo: `quincena-aguinaldo-<AAAA>`.
  - `tipo`: quincena.
  - `titulo`: "💵 Quincena · <DD-mmm de la columna>" (ej. "💵 Quincena · 15-dic"). Aguinaldo: "💵 Aguinaldo · <AAAA>".
  - `destinos`: ["Vane Oficina"].
  - `archivos`: solo los PNG que iban a Vanessa, en orden: `Nomina_<AAAA-MM-DD>_CHASEP.png` y `Gastos_<AAAA-MM-DD>_CHASEP.png`. Aguinaldo: solo `Aguinaldo_<AAAA>_CHASEP.png`. Los PDF no van en la tarjeta: se quedan en ~/Claude/Quincenas y en el SendUserFile.
  - `pie`: el caption de siempre, "Vane, te comparto nómina y gastos de la <etiqueta>. ¿Me confirmas si está correcto? Gracias 🙏". Aguinaldo: "Vane, te comparto el aguinaldo de diciembre. ¿Me confirmas si está correcto? Gracias 🙏".
  - `kpi`: "Total a depositar: $<suma>" (nómina más gastos; aguinaldo: el total de la nómina).
  - `confirmacion`: true.
  - Sin `link`.
- **Pasos 6 y 7:** ya no esperes la respuesta de Vanessa ni mandes nada a Claude Report. La tarea termina al dejar la tarjeta.
- **Avisos:** si el dashboard trae marcas "Para revisar", o la captura quedó incompleta (paso 2), deja además el aviso `avisos-quincena-<AAAA-MM-DD-HHMM>` con esas marcas, como dice la skill.
- **Correcciones:** si Alejandro pide regenerarla porque Vanessa corrigió el Control:
  - usa el mismo `id` y los mismos nombres de archivo;
  - la tarjeta se actualiza y la app la marca "Cambió después de reenviar";
  - el pie de la corrección es "Vane, ya quedó actualizado. ¿Me confirmas si ya está correcto? Gracias 🙏".
- **Bitácora:** el evento "envio" va con destino "App → Vane Oficina".
```

## Ejemplos de meta

```json
{"id": "quincena-2026-12-15", "tipo": "quincena", "titulo": "💵 Quincena · 15-dic", "fecha": "2026-12-14T17:20:00-06:00", "destinos": ["Vane Oficina"], "archivos": ["Nomina_2026-12-15_CHASEP.png", "Gastos_2026-12-15_CHASEP.png"], "pie": "Vane, te comparto nómina y gastos de la quincena del 15 de diciembre. ¿Me confirmas si está correcto? Gracias 🙏", "kpi": "Total a depositar: $0.00", "confirmacion": true}
```

```json
{"id": "quincena-aguinaldo-2026", "tipo": "quincena", "titulo": "💵 Aguinaldo · 2026", "fecha": "2026-12-18T17:20:00-06:00", "destinos": ["Vane Oficina"], "archivos": ["Aguinaldo_2026_CHASEP.png"], "pie": "Vane, te comparto el aguinaldo de diciembre. ¿Me confirmas si está correcto? Gracias 🙏", "kpi": "Total a depositar: $0.00", "confirmacion": true}
```

## Cómo confirmar la corrida (14-dic)

```bash
grep -E "CLASIFICADO quincena-2026-12-15\.meta\.json|ENVIADA quincena-2026-12-15|FALTA .*quincena-2026-12-15" ~/chasep-app/sync.log
```

```bash
cd ~/chasep-app/worker && npx wrangler d1 execute chasep-reportes --remote --command "select id, tipo, estado, titulo, kpi, confirmacion from cards where id = 'quincena-2026-12-15'"
```
