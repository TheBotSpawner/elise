# Apps conectadas: ChatGPT, Claude y la API de ELISE (ADR-142)

Estado al 2026-12-07:

- El código está completo y testeado.
- El feature está **apagado** (`EXTERNAL_APPS=off`).
- La migración `20261122000071_external_apps.sql` **no está aplicada** en ninguna base.
- **No hubo** pruebas con ChatGPT ni con Claude reales.

## 1. Inventario y matriz de cobertura

Toda operación es una herramienta del registro de ELISE (`src/core/tools`). Las aprobaciones usan las mismas reglas que Chat.

| Dominio | Leer | Crear / editar (`:write`) | Archivar / borrar (`:delete`, siempre con aprobación en ELISE) | Notas |
| --- | --- | --- | --- | --- |
| tasks | `tasks_list` (filtros status/due/search/priority/label, `limit` ≤ 500), `tasks_listLists` | `tasks_create`, `tasks_update` (vencimiento, prioridad, estado, lista, etiquetas, repetición), `tasks_complete`, `tasks_reopen` | `tasks_delete` (borrado real) | Incluye cuentas conectadas (Google, Microsoft…) por la misma ruta. No hay detalle por id. |
| lists | `lists_list`, `lists_get` | `lists_create`, `lists_rename`, `lists_addItem`, `lists_updateItem`, `lists_removeItem` (recuperable), `lists_moveItem`, `lists_clearChecked` | `lists_archive` | |
| notes | `notes_list`, `notes_search`, `notes_get`, `notes_listTags` | `notes_create`, `notes_update`, `notes_tag` | `notes_archive` | No hay borrado duro de notas: se archivan. |
| habits | `habits_list`, `habits_getProgress`, `habits_getStats` | `habits_create`, `habits_update`, `habits_checkIn` (registrar o deshacer), `habits_pause`, `habits_restore` | `habits_archive`, `habits_delete` | Estadísticas calculadas por ELISE. |
| goals | `goals_list`, `goals_getProgress` | `goals_create`, `goals_update`, `goals_updateProgress`, `goals_restore` | `goals_archive`, `goals_delete` | Visiones y vínculos: no expuestos. |
| finance | `finance_getSummary`, `finance_query`, `finance_listTransactions`, `finance_getTransaction`, `finance_listAccounts`, `finance_getBalances`, `finance_listCategories`, `finance_getBudgets`, `finance_createReport` | `finance_createTransaction`, `finance_updateTransaction`, `finance_restoreTransaction` | `finance_archiveTransaction` (soft delete) | **Solo registro contable, nunca mueve dinero.** Montos por moneda, sin conversión inventada (ADR-101/056). Imports, deshacer imports, Libros y cotizaciones: no expuestos. |
| reportes | derivados: `finance_createReport`, `habits_getStats`, `goals_getProgress` | — | — | Son datos derivados: no se editan como registros. |
| calendario, email, Home, Knowledge | **no expuestos** | | | Fuera de alcance (riesgo de comunicación externa). |
| búsqueda multi-dominio | **no soportada** | | | Existe `notes_search`, y `search` en `tasks_list`. |

Herramientas sin scope, siempre presentes:

- `elise_me`: nombre, workspace, zona horaria, fecha de hoy, scopes. Nunca el email.
- `approvals_get`: el estado de una aprobación que pidió esta misma conexión.

Los títulos ambiguos se resuelven así:

- Toda edición o borrado va por id.
- Las herramientas que aceptan nombres (listas, hábitos…) usan `pickOne`. Si hay varias coincidencias, preguntan, nunca adivinan (ADR-132).

## 2. Arquitectura

```text
ChatGPT / Claude ──OAuth 2.1 + PKCE──► /oauth/authorize (consentimiento en ELISE)
       │                               /api/oauth/token · /api/oauth/revoke
       │ Bearer (opaco, por recurso)
       ▼
   /api/mcp (JSON-RPC) ─┐
   /api/v1/* (REST) ────┴─► runExternalTool ─► executeToolCall (el de Chat/UI) ─► proveedores ─► Supabase con RLS
                                   ▲                                        (sesión de la persona)
                    scopes del grant + rate limit
```

Archivos:

| Pieza | Archivo |
| --- | --- |
| Servidor OAuth | `src/application/oauth-server.ts` |
| CIMD | `src/infrastructure/oauth/client-metadata.ts` |
| Scopes y lista cerrada | `src/core/external/scopes.ts` |
| Adaptador único | `src/application/external-tools.ts` |
| MCP | `src/application/mcp-server.ts`, `src/app/api/mcp/route.ts` |
| REST | `src/app/api/v1/**`, `src/application/external-openapi.ts` |
| Descubrimiento | `src/app/.well-known/**` |
| Consentimiento | `src/app/oauth/authorize/page.tsx`, `src/features/connected-apps/consent.ts` |
| Configuración | `src/app/(app)/settings/apps/*` |

Endpoints (con `EXTERNAL_APPS=on`; apagado, todos responden 404):

| Endpoint | Para qué |
| --- | --- |
| `GET /.well-known/oauth-authorization-server` | Metadatos RFC 8414 |
| `GET /.well-known/oauth-protected-resource/api/mcp` (y `/api/v1`) | Metadatos RFC 9728 |
| `GET /oauth/authorize` | Consentimiento. Sin sesión → `/login?next=…` |
| `POST /api/oauth/token` | `authorization_code` y `refresh_token`. Formulario URL-encoded; clientes públicos |
| `POST /api/oauth/revoke` | RFC 7009 |
| `POST /api/mcp` | MCP Streamable HTTP sin sesión. GET y DELETE responden 405 |
| `/api/v1` | `GET /me`, `GET\|POST /tasks`, `PATCH\|DELETE /tasks/{id}`, `POST /tasks/{id}/complete\|reopen`, `GET /approvals/{id}`, `GET /openapi.json` |

Respuestas HTTP de la API REST:

- **401:** token ausente, vencido, revocado o de otro recurso. Incluye `WWW-Authenticate: Bearer resource_metadata="…", scope="…"`.
- **403:** `insufficient_scope`, o la persona ya no es miembro del workspace.
- **202:** se pidió aprobación.
- **409:** hay que elegir cuenta.
- **429:** rate limit.

## 3. Ejemplos `curl` (sin credenciales reales)

```bash
BASE=https://<tu-elise>
curl $BASE/.well-known/oauth-authorization-server
curl -i -X POST $BASE/api/mcp -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}'   # → 401 + WWW-Authenticate

TOKEN=<access token obtenido por OAuth>
curl $BASE/api/v1/me -H "authorization: Bearer $TOKEN"
curl "$BASE/api/v1/tasks?due=this_week&limit=50" -H "authorization: Bearer $TOKEN"
curl -X POST $BASE/api/v1/tasks -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -H 'Idempotency-Key: alta-pan-2026-12-07' -d '{"title":"Comprar pan","dueDate":"2026-12-08"}'
curl -X PATCH $BASE/api/v1/tasks/<id> -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"dueDate":"2026-12-12"}'
curl -X DELETE $BASE/api/v1/tasks/<id> -H "authorization: Bearer $TOKEN"     # → 202 {approvalId, approveUrl}
curl $BASE/api/v1/approvals/<approvalId> -H "authorization: Bearer $TOKEN"
curl -X POST $BASE/api/mcp -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"tasks_list","arguments":{"due":"overdue"}}}'
```

## 4. Agregar ELISE desde ChatGPT y Claude

Fuentes consultadas el 2026-12-07:

- https://developers.openai.com/api/docs/guides/custom-mcp-server
- https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt
- https://developers.openai.com/plugins/build/auth (leída en parte)
- https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp
- https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization y sus consideraciones de seguridad
- https://supabase.com/docs/guides/auth/oauth-server (para descartarlo)

**ChatGPT:**

- Solo planes Business y Enterprise/Edu, en la web. Lo crea un admin u owner.
- Pro: la documentación dice «read/fetch» y se contradice, así que se considera no garantizado.
- No hace falta Developer Mode.

1. Plugins → **+** → *Add custom MCP server*. URL: `https://<tu-elise>/api/mcp`. Autenticación: **OAuth**.
2. Identificación del cliente: **Client ID Metadata Document**. ELISE no ofrece DCR ni credenciales estáticas.
3. Callback: con el `iss` que ELISE anuncia, ChatGPT usa `https://chatgpt.com/connector_platform_oauth_redirect`. Tiene que figurar en el documento CIMD de ChatGPT, y ELISE lo verifica. Si no está, ELISE muestra el error en su propia página y no redirige.
4. ChatGPT redirige a ELISE. La persona inicia sesión, elige los permisos y vuelve a ChatGPT.
5. ChatGPT pide confirmación para toda herramienta sin `readOnlyHint`. Además, ELISE exige su propia aprobación para borrar y archivar.

**Claude:**

- Planes Free (1 conector), Pro, Max, Team y Enterprise.
- En Team/Enterprise lo agrega un Owner.

1. Configuración → Conectores → *Add custom connector*. URL: `https://<tu-elise>/api/mcp`, en el puerto 443.
2. Método de inicio de sesión: **OAuth** → *Claude's OAuth client (CIMD)*. ELISE no admite «Automatic registration (DCR)».
3. Callback: `https://claude.ai/api/mcp/auth_callback`.
4. Claude pide `offline_access` porque ELISE lo anuncia. ELISE siempre emite refresh token.

**Que el endpoint esté publicado no lo lista en ningún directorio.** La conexión privada y la publicación pública son pasos distintos, y la publicación no está hecha.

**Plugin con bienvenida (ADR-151):** `plugins/elise` empaqueta este MCP con un recorrido de inicio para las dos plataformas. Cómo instalarlo está en su `README.md`.

**Incompatibilidades y riesgos conocidos:**

- El `client_id` de Claude por CIMD no aparece en la documentación. El allowlist por host (`claude.ai`, `claude.com`) lo cubre, pero hay que verificarlo en la primera conexión real.
- Si un host solo ofrece DCR, no va a poder conectarse.
- La revisión MCP 2026-07-28 (cabeceras `Mcp-Method`, MRTR) no está implementada. ELISE negocia 2025-11-25 o anteriores.

## 5. Seguridad y privacidad

**Credenciales:**

- Nada privilegiado llega al cliente.
- Los tokens propios son opacos y se guardan hasheados.
- La sesión de Supabase de cada conexión se guarda cifrada y nunca se devuelve.
- La service role solo toca las tablas de OAuth. Las acciones de la persona corren con RLS.

**Aislamiento entre personas:**

- Cada token resuelve a una sola persona y a un solo workspace.
- Pasar un `user_id` o `workspace_id` en los argumentos no sirve: los esquemas son `strict` y el contexto sale del token.
- Una persona solo puede revocar sus propias conexiones.

**Logs (`external.tool`, `oauth.*`):** solo ids, herramienta, estado y latencia. Nunca argumentos, notas, montos ni tokens; además pasan por `redactSensitive`.

**Prompt injection:**

- Las instrucciones del servidor marcan el contenido de los resultados como datos.
- Los borrados no dependen del modelo: necesitan la aprobación humana en ELISE.

**Retención:**

- Revocar borra los tokens y la sesión cifrada.
- El grant queda como registro histórico sin secretos.
- Borrar la cuenta borra todo en cascada.

## 6. Tests

Lo que cubren:

| Archivo | Qué verifica |
| --- | --- |
| `tests/unit/external/oauth-server.test.ts` (19) | PKCE, uso único del código, client/redirect/resource incorrectos, `state`/`iss`, tokens solo hasheados, audiencia MCP ≠ REST, tokens vencidos o adivinados, dos personas con dos apps (A y B no se cruzan, B no revoca a A), rotación y reuso de refresh, revocación, reconexión, sesión vencida |
| `tests/unit/external/mcp.test.ts` (10) | Esquemas JSON de las 56 herramientas expuestas (más `elise_me` y `approvals_get`), visibilidad por scope, solo-lectura sin escrituras, `delete` separado de `write`, origen `external` con trazas, idempotencia por grant, JSON-RPC (negociación, notificaciones, errores), borrado = aprobación sin éxito declarado |
| `tests/unit/external/scopes-policy.test.ts` | Lista cerrada, scopes inyectados descartados, política, ejecutor real (borrado → aprobación, reintento con la misma clave no duplica) |
| `tests/unit/external/client-metadata.test.ts` | CIMD adversarial: http, host fuera del allowlist, sufijo engañoso, IP, puerto, credenciales, fragmento, documento de otro cliente, tamaño, redirect URIs inseguros |
| `tests/integration/external-apps.test.ts` (PGlite + RLS reales) | Códigos y tokens server-only, grants propios sin la columna de sesión, sin escrituras desde el cliente, origen `external` válido, borrado en cascada |

Smoke del protocolo contra `next dev` (2026-12-07, sin escribir datos):

- Descubrimiento.
- 401 con `WWW-Authenticate` (y `invalid_token` cuando el token es inválido).
- 403 por `Origin` ajeno.
- 405 en GET.
- `unsupported_grant_type`.
- `/oauth/authorize` sin sesión → `/login?next=…`.
- OpenAPI.

**No probado (hace falta la migración y un entorno):**

- el flujo OAuth completo con base real;
- ChatGPT y Claude reales;
- E2E con Playwright de consentimiento → herramienta → revocación;
- volumetría.

## 7. Rollout

1. **Local o test:** aplicar la 071 en un proyecto Supabase de prueba, con `EXTERNAL_APPS=on`, y probar con MCP Inspector o `curl` (sección 3).
   - Para hacer pruebas locales con ChatGPT o Claude hace falta HTTPS público; un túnel sirve.
   - `NEXT_PUBLIC_APP_URL` tiene que ser esa URL.
2. **Staging:** aplicar la 071 y prender `EXTERNAL_APPS=on`.
   - Conectar ChatGPT (workspace Business de prueba) y Claude con un usuario de prueba.
   - Recorrido: listar tareas, crear, editar, gasto ficticio, borrar (aprobado en ELISE), revocar, y ver que la llamada siguiente falla.
   - Guardar capturas.
3. **Producción, con aprobación del dueño:**
   - aplicar la 071 (`supabase db push` solo con permiso explícito);
   - `EXTERNAL_APPS=on`;
   - publicar Desktop si se quiere la sección en la app de escritorio (la vista es nueva).

**Variables:** `EXTERNAL_APPS`, `EXTERNAL_APP_CLIENT_HOSTS`. Ya existentes y requeridas: `SUPABASE_SECRET_KEY`, `ELISE_ENCRYPTION_KEY`, `NEXT_PUBLIC_APP_URL`.

**Costo:**

- Sin costo de IA propio: las herramientas no llaman al modelo, salvo las que ya lo hacían en ELISE.
- Cada llamada es una invocación de Vercel más unas 4 a 8 consultas a Supabase.
- Se mide con `tool_executions` por `grantId`. No se le asigna un costo ficticio.

## 8. Riesgos abiertos

- **Servidor OAuth propio.** Probado pero sin certificar. Conviene una revisión de seguridad antes de producción.
- **Reuso de refresh sin margen.** Un cliente que reintenta un refresh tras un corte de red pierde la conexión y tiene que reconectar.
- **Sesión de Supabase por conexión.** Si Supabase la invalida (por ejemplo, «cerrar todas las sesiones»), la conexión se revoca sola con `session_lost`.
- **Rate limit y cuotas.** Son por instancia. Tampoco existen planes que limitar (ADR-019 y ADR-138 en modo observe).
- **Contratos de las herramientas.** No hay cursor ni versión optimista.
- **REST incompleta.** Solo tiene el vertical de tareas; el resto de los dominios está disponible por MCP.
