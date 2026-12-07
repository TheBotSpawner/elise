# ADR-142: Apps conectadas — ELISE como servidor OAuth, MCP remoto y API REST v1

**Status:** Proposed (2026-12-07). Código detrás de `EXTERNAL_APPS=off`; migración 071 escrita, **no aplicada**.

## Context

- Cada persona quiere conectar **su propia cuenta** de ELISE a ChatGPT, Claude y otros clientes MCP. Desde ahí tiene que poder leer y cambiar sus tareas, listas, notas, hábitos, objetivos y finanzas.
- ELISE ya tiene una sola capa de acciones: el registro de herramientas (`src/core/tools/*`) y `executeToolCall`. La usan Chat, la UI web y Desktop.
  - Esa capa ya resuelve validación, resolución de cuenta, permisos por conexión, política y aprobaciones, idempotencia, auditoría y RLS.
- Requisitos de los hosts (consultados el 2026-12-07; detalle en `docs/engineering/39-connected-apps.md`):
  - **ChatGPT:**
    - OAuth con PKCE S256 obligatorio.
    - Para identificar al cliente acepta Client ID Metadata Documents (CIMD), DCR o credenciales estáticas.
    - Manda `resource` (RFC 8707).
    - Si el servidor anuncia `authorization_response_iss_parameter_supported`, el callback es `https://chatgpt.com/connector_platform_oauth_redirect`.
  - **Claude:** acepta CIMD, DCR o un cliente propio. El callback es `https://claude.ai/api/mcp/auth_callback`. Pide `offline_access` si el servidor lo anuncia.
  - **MCP 2026-07-28:**
    - Metadatos del recurso protegido (RFC 9728) obligatorios.
    - El servidor tiene que validar la audiencia del token.
    - DCR queda deprecado a favor de CIMD.
- **Supabase OAuth 2.1 Server (beta)** se evaluó y se descartó:
  - No soporta scopes propios: «Custom scopes are not currently supported».
  - Ni `resource` ni CIMD aparecen documentados.
  - Sus tokens son JWT de Supabase con `role: authenticated`. Sirven directamente contra PostgREST y saltean scopes, solo-lectura y aprobaciones.
  - Eso daría a ChatGPT/Claude acceso directo a la base, que es justo lo que no puede pasar.

## Decision

1. **ELISE es su propio servidor de autorización**, mínimo y estricto (`src/application/oauth-server.ts`):
   - Solo *authorization code* + PKCE S256. No hay implicit, password ni client_credentials.
   - **Los clientes se identifican solo por CIMD**, y solo si el host está en `EXTERNAL_APP_CLIENT_HOSTS` (por defecto `chatgpt.com, claude.ai, claude.com`).
     - El documento se baja sin redirecciones, con un timeout de 5 s y un tope de 16 KB.
     - El `client_id` del documento tiene que coincidir con la URL.
     - Los redirect URI se comparan exactos y tienen que ser https.
     - **Sin DCR**: el registro abierto no hace falta y suma superficie de ataque.
   - Responde con `iss` (RFC 9207), lo que habilita en ChatGPT el callback estable.
   - Hay dos recursos: `/api/mcp` y `/api/v1`. Cada token queda atado al suyo (audiencia).
   - Los tokens son **opacos** (`elise_at_…`/`elise_rt_…`) y se guardan solo como hash SHA-256.
     - El access token dura 1 h.
     - El refresh token dura 30 días, rota en cada uso, y reusarlo revoca toda la conexión.
   - Revocación RFC 7009.
2. **Cada conexión actúa con la sesión de Supabase de la propia persona.**
   - Al canjear el código se crea una sesión con el mismo mecanismo que Desktop (ADR-081, `mintSessionForUser`).
   - Se guarda cifrada (AES-GCM, `ELISE_ENCRYPTION_KEY`) en `oauth_grants` y se refresca con compare-and-set.
   - Toda llamada corre con un cliente Supabase de esa persona, con RLS. **Nunca** con la service role.
   - El token de Supabase no sale del servidor.
3. **Permisos efectivos** = scopes elegidos ∩ membresía vigente del workspace ∩ permiso de la conexión del proveedor (solo lectura, etc.) ∩ política ∩ RLS. Se verifica en **cada** request.
4. **Scopes `dominio:read|write|delete`** para tasks, lists, notes, habits, goals y finance.
   - El scope que necesita cada herramienta sale del `kind` de su operación en el registro de capacidades.
   - `write` nunca incluye archivar ni borrar.
   - En el consentimiento solo vienen marcados los permisos de lectura que pidió la app.
5. **Una lista cerrada de herramientas** (`src/core/external/scopes.ts`) sobre el registro existente.
   - No hay lógica de negocio nueva: MCP y REST llaman a `runExternalTool` → `executeToolCall`.
   - Email, calendario, Home, imports, deshacer imports, Libros y cotizaciones **no** se exponen.
6. **Origen `external`** en acciones y auditoría.
   - La política exige aprobación para todo lo que no sea lectura o escritura simple: borrar, archivar, enviar.
   - **La aprobación ocurre dentro de ELISE** (`/approvals`, Web o Desktop) con la sesión de la persona.
   - Reutiliza el sistema de aprobaciones existente: payload fijado y hasheado, uso único, vencimiento a 24 h.
   - La app recibe `approval_required` con el `approvalId` y no tiene ninguna herramienta para aprobar, así que el LLM no puede fingir la confirmación.
7. **MCP Streamable HTTP sin sesión**, respuestas JSON (`/api/mcp`).
   - Implementa initialize, ping, tools/list y tools/call.
   - Negocia 2025-11-25, 2025-06-18 o 2025-03-26.
   - Valida `Origin`. GET y DELETE responden 405.
   - Sin SDK: son unas 150 líneas; el SDK oficial arrastra Express y sesiones que acá no se usan, y el esquema JSON sale de `z.toJSONSchema` (Zod 4).
8. **API REST v1** con el mismo modelo, empezando por un vertical: `/me`, tareas y aprobaciones.
   - El OpenAPI 3.1 se genera desde los mismos esquemas Zod.
   - Honra `Idempotency-Key`.
9. **Trazabilidad:** `tool_executions.result_metadata` y la auditoría guardan `{grantId, client, requestId}`, sin argumentos ni contenido.
10. **Configuración → Apps conectadas** lista las conexiones, sus permisos y su actividad, y permite revocarlas al instante.

## Consequences

- **Más fácil:** cualquier herramienta nueva del registro puede exponerse agregando una línea a la lista cerrada, y su scope sale solo. Web, Desktop, Chat, MCP y REST comparten reglas.
- **Más difícil o pendiente:**
  - Mantener un servidor OAuth propio. Es chico y está testeado, pero no está certificado.
  - Las sesiones de Supabase por conexión dependen de la rotación de refresh tokens. Hay una ventana de 10 s de reutilización; si se pierde, la conexión se revoca y la app vuelve a pedir acceso.
  - El rate limit (120 por minuto y 30 escrituras por minuto por conexión) es por instancia (ponytail).
  - El listado no tiene cursor: usa el `limit` de cada herramienta.
  - Las herramientas existentes no tienen versión optimista.
- **Bloqueado hasta aprobación del dueño:**
  - aplicar la migración 071;
  - activar `EXTERNAL_APPS=on` en staging y después en producción;
  - probar con ChatGPT (plan Business o Enterprise) y con Claude.
