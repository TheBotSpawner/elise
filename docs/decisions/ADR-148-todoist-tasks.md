# ADR-148: Todoist as a Tasks provider

- Status: accepted
- Date: 2026-12-23

## Context

The owner uses Todoist and asked to connect it from Conexiones → Productividad. Todoist has a
public REST API (unified API v1, `https://api.todoist.com/api/v1`) with OAuth 2 (authorization
code, PKCE supported). Apps created after Todoist's 2025 change get 1-hour access tokens with
rotating refresh tokens. Older apps get a long-lived token and no refresh token.

## Decision

Todoist is one more `TaskProvider` behind the Tasks capability (ADR-050), the same way as Google
Tasks.

- **Account:** one Todoist account per workspace. Scopes `data:read_write,data:delete`. Tokens
  live in `connection_secrets`. Disconnecting revokes the token at Todoist (`POST /revoke`).
- **Lists:** projects are lists. The Inbox is the default. Renaming a list renames the project
  in Todoist. "Eliminar" only hides it from ELISE.
- **Sub-tasks:** Todoist's own `parent_id`.
- **Priority:** Todoist's own: p1 (4) = high, p2 (3) = medium, p3 (2) = low, p4 (1) = none.
- **Labels:** they stay ELISE's layer, like Google's. Todoist's own labels are not read or written
  yet.
- **Statuses:** pending and completed. Completing uses Todoist's close, so a task that repeats in
  Todoist moves to its next date.
- **Deleting:** Todoist deletes permanently, sub-tasks included. ELISE-initiated deletes go
  through the policy engine, which asks first.
- **Completed tasks:** read for the last 89 days, the window Todoist answers in one call.

Configuration: `TODOIST_CLIENT_ID`, `TODOIST_CLIENT_SECRET`, and optionally
`TODOIST_REDIRECT_URI`. The OAuth redirect to register is
`{NEXT_PUBLIC_APP_URL}/api/connections/todoist/callback`. Migration 074 adds the provider row.

## Consequences

- Todoist tasks show up in Tareas, Inicio, chat and voice like any other account's.
- There is no refresh lease: two concurrent refreshes of a rotating token can race, and the
  loser asks the person to reconnect. Add Google's lease if that shows up.
- Todoist's own MCP server isn't used. ELISE needs the tasks inside its own capability, policy
  and audit, not a second agent tool surface.
