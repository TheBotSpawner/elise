import "server-only";

import { oauthCallbackUrl } from "@/config/app-url";
import { serverEnv } from "@/config/server-env";
import { AppError } from "@/core/errors";

/**
 * Todoist OAuth (ADR-148): authorization code with PKCE, exchanged server-side with the client
 * secret. Apps created after Todoist's 2025 change get 1-hour access tokens with rotating refresh
 * tokens; older apps get a long-lived token and no refresh (both handled).
 */

export const TODOIST_API = "https://api.todoist.com/api/v1";
export const TODOIST_CALLBACK_PATH = "/api/connections/todoist/callback";
/** Read and write tasks and projects, and delete them (ELISE asks before deleting). */
export const TODOIST_SCOPES = ["data:read_write", "data:delete"] as const;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface TodoistOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function isTodoistConfigured(): boolean {
  const env = serverEnv();
  return Boolean(
    env.TODOIST_CLIENT_ID &&
    env.TODOIST_CLIENT_SECRET &&
    env.ELISE_ENCRYPTION_KEY &&
    env.SUPABASE_SECRET_KEY,
  );
}

export function todoistOAuthConfig(origin?: string): TodoistOAuthConfig {
  const env = serverEnv();
  if (!isTodoistConfigured() || !env.TODOIST_CLIENT_ID || !env.TODOIST_CLIENT_SECRET)
    throw new AppError("SERVER_NOT_CONFIGURED", "Todoist is not configured on this server", {
      recovery: "configure",
    });
  return {
    clientId: env.TODOIST_CLIENT_ID,
    clientSecret: env.TODOIST_CLIENT_SECRET,
    redirectUri: env.TODOIST_REDIRECT_URI ?? oauthCallbackUrl(TODOIST_CALLBACK_PATH, origin),
  };
}

export function buildTodoistAuthorizationUrl(
  config: TodoistOAuthConfig,
  params: { state: string; codeChallenge: string },
): string {
  const url = new URL("https://app.todoist.com/oauth/authorize");
  url.search = new URLSearchParams({
    client_id: config.clientId,
    scope: TODOIST_SCOPES.join(","),
    state: params.state,
    redirect_uri: config.redirectUri,
    code_challenge_method: "S256",
    code_challenge: params.codeChallenge,
  }).toString();
  return url.toString();
}

export interface TodoistTokens {
  accessToken: string;
  /** Null for legacy apps (long-lived token) and when a refresh didn't rotate it. */
  refreshToken: string | null;
  expiresAt: Date;
}

/** Legacy apps' tokens don't expire in practice (Todoist documents ~10 years). */
const LEGACY_LIFETIME_S = 10 * 365 * 24 * 3600;

async function tokenRequest(
  body: Record<string, string>,
  fetchImpl: FetchLike,
  now = Date.now(),
): Promise<TodoistTokens> {
  let res: Response;
  try {
    res = await fetchImpl("https://api.todoist.com/oauth/access_token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (cause) {
    throw new AppError("PROVIDER_UNAVAILABLE", "Todoist did not respond", { cause });
  }
  const json = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    if (json.error === "invalid_grant" || res.status === 400 || res.status === 401)
      throw new AppError("AUTH_EXPIRED", "This Todoist account needs to be reconnected", {
        recovery: "reconnect",
      });
    throw new AppError("PROVIDER_UNAVAILABLE", "Todoist refused the token request", {
      details: { providerCode: json.error ?? String(res.status) },
    });
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token ?? null,
    expiresAt: new Date(now + (json.expires_in ?? LEGACY_LIFETIME_S) * 1000),
  };
}

export function exchangeTodoistCode(
  config: TodoistOAuthConfig,
  code: string,
  verifier: string,
  fetchImpl: FetchLike = fetch,
): Promise<TodoistTokens> {
  return tokenRequest(
    {
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: config.redirectUri,
      code_verifier: verifier,
    },
    fetchImpl,
  );
}

export function refreshTodoistToken(
  config: TodoistOAuthConfig,
  refreshToken: string,
  fetchImpl: FetchLike = fetch,
  now?: number,
): Promise<TodoistTokens> {
  return tokenRequest(
    {
      grant_type: "refresh_token",
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: refreshToken,
    },
    fetchImpl,
    now,
  );
}

export async function fetchTodoistUser(
  accessToken: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ id: string; name: string | null; email: string | null }> {
  const res = await fetchImpl(`${TODOIST_API}/user`, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    id?: string | number;
    full_name?: string;
    email?: string;
  };
  if (!res.ok || json.id === undefined)
    throw new AppError("PERMISSION_DENIED", "Todoist access was not granted", {
      recovery: "retry",
    });
  return { id: String(json.id), name: json.full_name ?? null, email: json.email ?? null };
}

/** Ends ELISE's access at Todoist. Best effort: the credential is deleted either way. */
export async function revokeTodoistToken(token: string, fetchImpl: FetchLike = fetch) {
  try {
    const { clientId, clientSecret } = todoistOAuthConfig();
    const res = await fetchImpl(`${TODOIST_API}/revoke`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
