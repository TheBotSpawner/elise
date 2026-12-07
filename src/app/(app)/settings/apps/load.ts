import type { RouteLoader } from "../../route-contract";

/**
 * Connected apps (ADR-142): the person's own grants (RLS + column grants: never the session)
 * and what each did recently (tool traces tagged with the grant; names and outcomes only).
 */
export const load = (async (auth) => {
  const [apps, activity] = await Promise.all([
    auth.db
      .from("oauth_grants")
      .select("id, client_name, client_host, scopes, created_at, last_used_at")
      .eq("user_id", auth.userId)
      .is("revoked_at", null)
      .order("created_at", { ascending: false }),
    auth.db
      .from("tool_executions")
      .select("tool_name, status, created_at, result_metadata")
      .eq("user_id", auth.userId)
      .not("result_metadata->>grantId", "is", null)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);
  // A database without migration 071 has no connected apps yet: show none, never fail.
  return {
    apps: (apps.data ?? []).map((a) => ({
      id: a.id,
      name: a.client_name,
      host: a.client_host,
      scopes: a.scopes,
      createdAt: a.created_at,
      lastUsedAt: a.last_used_at,
      recent: (activity.data ?? [])
        .filter((e) => (e.result_metadata as { grantId?: string } | null)?.grantId === a.id)
        .slice(0, 8)
        .map((e) => ({ tool: e.tool_name, status: e.status, at: e.created_at })),
    })),
  };
}) satisfies RouteLoader<unknown>;

export type AppsProps = Awaited<ReturnType<typeof load>>;
