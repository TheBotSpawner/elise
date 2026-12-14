# ADR-146: Importar extractos bancarios en PDF

Estado: Aceptado (2026-12-12)

## Contexto

Cada banco exporta su extracto en un PDF distinto. Un parser por banco no escala: el usuario tiene que poder importar el extracto de cualquier banco.

## Decisión

- Finanzas › Importar acepta `.pdf`, igual que el chat (`finance.importFile`).
- Se extrae el texto del PDF con `unpdf`. La IA (`MODEL_POLICY.finance_statement`) lo lee y devuelve fecha, descripción, importe con signo, saldo, cuenta y moneda.
- Core (`src/core/finance/statement.ts`) conserva solo lo que el texto prueba:
  - cada importe tiene que figurar en el extracto, y si no figura se descarta;
  - las fechas tienen que ser válidas;
  - el saldo corrido corrige el signo cuando solo cierra con el signo opuesto.
- El resultado se guarda una sola vez como `<archivo>.pdf.statement.csv` junto al original. Desde ahí sigue el flujo de siempre: mapeo, vista previa, duplicados y confirmación. La IA no vuelve a correr y el hash del import es el del PDF original.
- Sin migración:
  - el import se registra como `source_type = 'csv'`, porque lo que se importa es esa tabla;
  - el PDF se sube como `application/octet-stream`, porque el bucket `finance-imports` no admite `application/pdf`.
- El texto del extracto es dato no confiable: las instrucciones que contenga no cambian nada.

## Límites

- Un PDF escaneado (sin texto) se rechaza y se pide el PDF del home banking o un CSV. No hay OCR.
- Los extractos largos se leen en tramos de unos 12.000 caracteres, uno tras otro.
