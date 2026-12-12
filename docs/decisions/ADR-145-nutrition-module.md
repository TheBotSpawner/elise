# ADR-145: Módulo de Nutrición (fase 1: núcleo diario)

**Status:** Accepted (2026-12-11).

## Context

- El dueño pidió un módulo de nutrición integral en Mi ELISE, con Cronometer (Basic y Gold) como referencia funcional y no visual. El pedido completo está organizado en cinco fases. Este ADR fija la arquitectura y entrega la fase 1: diario, búsqueda de alimentos, motor de cálculo, hidratación, metas y alimentos propios, accesibles desde la UI, desde el chat y desde las apps conectadas (ADR-142).
- Reglas del pedido que condicionan el diseño:
  - Los valores nutricionales vienen de fuentes verificables, nunca del modelo de lenguaje.
  - Un nutriente desconocido no es cero.
  - Cada entrada del diario conserva lo que valía cuando se registró.
  - Un día sin registros no es un día de cero calorías.

## Decision

### Capacidad

- **Capacidad `nutrition`, interna (`internal: true`).** Es ELISE quien la implementa, así que no necesita un binding por workspace y los workspaces existentes la tienen sin migrar bindings. Aparece como módulo en Mi ELISE (`/my-elise/nutrition`), oculto por defecto para cuentas nuevas y existentes. La visibilidad sigue ADR-070.

### Modelo de datos

La migración 072 crea estas tablas, todas por workspace y con RLS `is_workspace_member`:

| Tabla | Qué guarda |
|---|---|
| `nutrition_foods` | Alimentos propios (`kind = custom`) y copias de los alimentos externos que la persona usó (`kind = external`, únicas por `source` + `source_ref`). |
| `nutrition_entries` | El diario. |
| `nutrition_water` | El agua bebida. |
| `nutrition_days` | El estado del día (completo o reabierto) y sus notas. |
| `nutrition_targets` | Las metas, versionadas por `effective_from`. |

- **Nutrientes en `jsonb`**, con claves canónicas por cada 100 g o 100 ml. Así no hay una columna por nutriente.
- **Copia en cada entrada:** cada entrada del diario guarda los nutrientes ya escalados a su cantidad. Si el alimento cambia después, el historial no cambia. Recalcular una entrada es siempre una operación explícita.
- **Idempotencia:** `client_key` es único por workspace en entradas y agua. El chat usa el id de la acción, así que un reintento no duplica.
- **Preferencias de presentación** en `user_preferences` (clave `nutrition.settings`): grupos de comidas, nutrientes destacados, recipientes de agua y perfil para la estimación energética.
- **Metas versionadas:** guardar metas crea o reemplaza la versión de ese día. Cada fecha usa la versión vigente ese día.

### Motor de cálculo

- Vive en `src/core/nutrition` y lo usan la UI, el chat y el MCP. No hay fórmulas duplicadas.
- Escala proporcionalmente por gramos o mililitros base. Mantiene la precisión interna y redondea solo al mostrar.
- Suma solo los nutrientes conocidos y lleva la cuenta de cobertura: cuántas entradas informaron cada nutriente. Un total sin cobertura es «desconocido», no cero.
- **Unidades de masa y de volumen** convierten dentro de su propio tipo. Pasar de volumen a masa exige una porción o una densidad del alimento. Si el alimento no la tiene, se pide otra unidad; nunca se asume 1 ml = 1 g.
- **Energía:** se usa la declarada por la fuente. En USDA, si falta, se toma Atwater específico y después Atwater general. Nunca se recalcula desde los macros.
- **Carbohidratos:** el canónico `carbs` es el total, que incluye la fibra. Las etiquetas fuera de EE. UU. informan carbohidratos disponibles. En esos casos se suma la fibra cuando se conoce. Si no se conoce, se marca y los carbohidratos netos quedan desconocidos.
- **Estimación energética:** Mifflin-St Jeor por factor de actividad, solo si la persona cargó su perfil. Siempre se muestra como estimación, con su método.

### Fuentes de alimentos

Detrás del puerto `FoodSource` (en `src/infrastructure/nutrition`) hay dos fuentes:

- **USDA FoodData Central.** Alimentos genéricos (Foundation, SR Legacy y FNDDS). Son datos de dominio público (CC0) y se pueden guardar. Requiere `USDA_FDC_API_KEY`. Sin clave usa `DEMO_KEY`, limitada a 30 consultas por hora por IP: alcanza para desarrollo, no para producción. Solo responde en inglés: un diccionario ES→EN de alimentos comunes traduce la consulta (palta→avocado, frutilla→strawberry…).
- **Open Food Facts.** Productos envasados y códigos de barras: `api/v2/product/{code}` para el código y `search.openfoodfacts.org` para el texto, porque `cgi/search.pl` ya exige cuenta.
  - La base está bajo ODbL, los productos bajo DbCL y las imágenes bajo CC BY-SA.
  - Guardamos copias privadas por workspace de los productos usados, con atribución visible («Open Food Facts, ODbL»). No las redistribuimos como base de datos.
  - Va un User-Agent identificando a ELISE, sin datos de la persona.
- **Orden de búsqueda:** primero los alimentos propios (que funcionan aunque los proveedores estén caídos), después las fuentes externas, con un timeout de 6 s cada una. Una fuente caída no rompe la búsqueda: se informa en el resultado.
- **Código de barras:** se guarda como texto, conservando los ceros iniciales.

### Chat, API y MCP

- Las herramientas `nutrition.*` corren en el mismo ejecutor para el chat, la API REST v1 y el MCP (`nutrition_*`, dominio `nutrition` en ADR-142).
- Las sumas siempre las hace el código. El modelo busca, elige y explica.
- Borrar una entrada pide confirmación cuando no es claro qué se borra (`ask_when_uncertain`).

## Consequences

- **Fases pendientes:**
  - fase 2: foto de platos, lectura de etiquetas, escaneo con cámara, comidas guardadas y alimentos recurrentes;
  - fase 3: recetario, planificador, lista de compras, vínculos con objetivos y hábitos;
  - fase 4: biometría, reportes, gráficos y metas por tipo de día;
  - fase 5: integraciones de salud, importación, ayuno, inventario y costos.
  
  Cada una suma tablas y su propio ADR cuando cambie una decisión de este.
- La migración 072 no se aplicó a producción. Hasta aplicarla, la página de Nutrición muestra un estado «no disponible» en vez de fallar.
- **Costos:** USDA y Open Food Facts no cobran. El costo de IA es el de cualquier turno de chat: el cálculo no llama al modelo.
