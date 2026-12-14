# Pendientes de WhatsApp

Para pegar en tu chat principal. Cuando en WhatsApp te pidan algo o tú te comprometas a algo, anótalo como pendiente y llega a la lista de la app (`#/pendientes`). No crea tarjeta ni manda aviso.

## Qué hacer

Al terminar de revisar tus chats, si encontraste pendientes nuevos, crea esta carpeta:

`~/Claude/Reportes/salida/pendientes-<AAAA-MM-DD-HHMM>/`

(por ejemplo `pendientes-2026-12-13-2130`). Dentro, un solo archivo: `pendientes-<AAAA-MM-DD-HHMM>.meta.json`, sin otros archivos.

```json
{
  "id": "pendientes-2026-12-13-2130",
  "tipo": "pendientes",
  "titulo": "Pendientes de WhatsApp",
  "fecha": "2026-12-13T21:30:00-06:00",
  "archivos": [],
  "pie": "- Mandar el manual al líder\n- Pagar la renta · vence 2026-12-15"
}
```

## Reglas del `pie`

- Una línea por pendiente, empezando con `- ` (o `• `). Las demás líneas se ignoran.
- Máximo 200 caracteres por línea; sin repetidos.
- Si tiene fecha límite, al final: ` · vence AAAA-MM-DD`. Sin fecha, sin esa parte. Una fecha mal escrita se queda como parte del texto.
- Solo el compromiso, corto y claro. Sin teléfonos ni datos sensibles.

## Si lo mandas otra vez

- Usa el mismo `id` si corriges el mismo meta: lo que ya palomeaste o borraste en la app no reaparece, y lo que quitaste del `pie` y seguía abierto desaparece.
- Para pendientes de otra revisión, un `id` nuevo (otra hora).
- Un `pie` sin líneas válidas no falla: queda en 0 pendientes.
