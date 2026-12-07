import "server-only";

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { z } from "zod";

import { publicAppUrl } from "@/config/app-url";
import { serverEnv } from "@/config/server-env";
import { AppError } from "@/core/errors";
import { ALL_SCOPES, normalizeScopes } from "@/core/external/scopes";
import { decrypt, encrypt } from "@/infrastructure/crypto/encryption";
import { fetchClientMetadata, type ClientMetadata } from "@/infrastructure/oauth/client-metadata";
import { logger } from "@/infrastructure/observability/logger";
import { createAdminClient } from "@/infrastructure/supabase/admin";
import type { OAuthGrantRow } from "@/infrastructure/supabase/database.types";
import { mintSessionForUser } from "@/infrastructure/supabase/desktop-session";
import {
  createClientForAccessToken,
  refreshSupabaseSession,
} from "@/infrastructure/supabase/token-client";

import { loadAuthContext, type AuthContext } from "./auth-context";

/**
 * ELISE as the OAuth 2.1 authorization server for connected apps (ADR-142): authorization code +
 * PKCE S256 only, Client ID Metadata Documents from allowlisted hosts, tokens bound to one
 * resource (MCP or REST), opaque and stored hashed, rotating refresh tokens. Each grant acts
 * with the person's own Supabase session (encrypted here), so RLS applies to every call and the
 * app never holds anything that works against Supabase directly.
 */

const CODE_TTL_MS = 5 * 60_000;
export const ACCESS_TTL_S = 3600;
const REFRESH_TTL_MS = 30 * 24 * 3_600_000;
/** Refresh the person's Supabase session when it has less than this left. */
const SESSION_MARGIN_MS = 120_000;

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");
const b64urlSha256 = (s: string) => createHash("sha256").update(s).digest("base64url");

export const externalAppsEnabled = () => serverEnv().EXTERNAL_APPS === "on";

export function requireExternalApps() {
  if (!externalAppsEnabled()) throw new AppError("NOT_FOUND", "Not found");
}

const allowedClientHosts = () =>
  serverEnv()
    .EXTERNAL_APP_CLIENT_HOSTS.split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

/** The issuer and the two protected resources. Stable: always the public app URL. */
export function externalUrls(origin?: string) {
  const base = publicAppUrl(origin);
  return { issuer: base, mcp: `${base}/api/mcp`, api: `${base}/api/v1` };
}

export function authorizationServerMetadata(origin?: string) {
  const { issuer } = externalUrls(origin);
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/api/oauth/token`,
    revocation_endpoint: `${issuer}/api/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    // Refresh tokens are always issued; offline_access is listed so clients ask for it.
    scopes_supported: [...ALL_SCOPES, "offline_access"],
  };
}

export function protectedResourceMetadata(resource: string, origin?: string) {
  return {
    resource,
    authorization_servers: [externalUrls(origin).issuer],
    scopes_supported: ALL_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: "ELISE",
  };
}

// ---------------------------------------------------------------------------------------------
// Authorization (consent)

export interface AuthorizeRequest {
  client: ClientMetadata;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  /** Known scopes the app asked for (unknown ones dropped). */
  requestedScopes: string[];
  resource: string;
}

export type AuthorizeCheck =
  /** Shown on ELISE's page, never sent anywhere: the client or redirect can't be trusted. */
  | { kind: "error"; message: string }
  /** Sent back to the app's verified redirect URI. */
  | { kind: "redirect"; url: string }
  | { kind: "consent"; request: AuthorizeRequest };

const authorizeSchema = z.object({
  response_type: z.literal("code"),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  state: z.string().max(2000).optional(),
  scope: z.string().max(4000).optional(),
  resource: z.string().max(500).optional(),
});

export function redirectWith(redirectUri: string, params: Record<string, string | null>) {
  const url = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== null) url.searchParams.set(k, v);
  return url.toString();
}

export async function checkAuthorizeRequest(
  params: Record<string, string | undefined>,
  origin?: string,
): Promise<AuthorizeCheck> {
  const { issuer, mcp, api } = externalUrls(origin);
  const clientId = params.client_id ?? "";
  const redirectUri = params.redirect_uri ?? "";
  let client: ClientMetadata;
  try {
    client = await fetchClientMetadata(clientId, allowedClientHosts());
  } catch (error) {
    logger.warn("oauth.client_rejected", { host: hostOf(clientId) });
    return { kind: "error", message: error instanceof AppError ? error.message : "Unknown app" };
  }
  // Exact match against the app's own document: no wildcards, no prefixes.
  if (!client.redirectUris.includes(redirectUri))
    return { kind: "error", message: "This redirect address isn't registered by the app" };

  const back = (error: string, description: string) => ({
    kind: "redirect" as const,
    url: redirectWith(redirectUri, {
      error,
      error_description: description,
      state: params.state ?? null,
      iss: issuer,
    }),
  });
  const parsed = authorizeSchema.safeParse(params);
  if (!parsed.success) return back("invalid_request", "PKCE S256 and response_type=code required");
  const resource = parsed.data.resource ?? mcp;
  if (resource !== mcp && resource !== api) return back("invalid_target", "Unknown resource");
  return {
    kind: "consent",
    request: {
      client,
      redirectUri,
      state: parsed.data.state ?? null,
      codeChallenge: parsed.data.code_challenge,
      requestedScopes: normalizeScopes(parsed.data.scope),
      resource,
    },
  };
}

/** The person approved: a single-use code bound to the challenge, client, redirect and resource. */
export async function issueAuthorizationCode(
  auth: AuthContext,
  request: AuthorizeRequest,
  scopes: string[],
  origin?: string,
): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  const { error } = await createAdminClient()
    .from("oauth_authorization_codes")
    .insert({
      code_hash: sha256hex(code),
      client_id: request.client.clientId,
      client_name: request.client.name,
      redirect_uri: request.redirectUri,
      code_challenge: request.codeChallenge,
      scopes,
      resource: request.resource,
      user_id: auth.userId,
      workspace_id: auth.workspaceId,
      expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
    });
  if (error) throw new AppError("INTERNAL_ERROR", "Could not authorize the app", { cause: error });
  return redirectWith(request.redirectUri, {
    code,
    state: request.state,
    iss: externalUrls(origin).issuer,
  });
}

export const denyAuthorization = (request: AuthorizeRequest, origin?: string) =>
  redirectWith(request.redirectUri, {
    error: "access_denied",
    state: request.state,
    iss: externalUrls(origin).issuer,
  });

// ---------------------------------------------------------------------------------------------
// Token endpoint

export interface TokenResult {
  status: number;
  body: Record<string, unknown>;
}

const oauthError = (error: string, description: string, status = 400): TokenResult => ({
  status,
  body: { error, error_description: description },
});

const codeGrantSchema = z.object({
  grant_type: z.literal("authorization_code"),
  code: z.string().min(1).max(200),
  redirect_uri: z.string().max(2000),
  client_id: z.string().max(500),
  code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
  resource: z.string().max(500).optional(),
});

const refreshGrantSchema = z.object({
  grant_type: z.literal("refresh_token"),
  refresh_token: z.string().min(1).max(200),
  client_id: z.string().max(500),
  resource: z.string().max(500).optional(),
});

export async function exchangeToken(form: URLSearchParams): Promise<TokenResult> {
  const fields = Object.fromEntries(form.entries());
  if (fields.grant_type === "authorization_code") return exchangeCode(fields);
  if (fields.grant_type === "refresh_token") return exchangeRefresh(fields);
  return oauthError("unsupported_grant_type", "Only authorization_code and refresh_token");
}

async function exchangeCode(fields: Record<string, string>): Promise<TokenResult> {
  const parsed = codeGrantSchema.safeParse(fields);
  if (!parsed.success) return oauthError("invalid_request", "Missing or malformed parameters");
  const input = parsed.data;
  const admin = createAdminClient();
  const now = new Date().toISOString();
  // Single use: whoever marks it first gets it.
  const { data: row } = await admin
    .from("oauth_authorization_codes")
    .update({ used_at: now })
    .eq("code_hash", sha256hex(input.code))
    .is("used_at", null)
    .gt("expires_at", now)
    .select("*")
    .maybeSingle();
  if (!row) return oauthError("invalid_grant", "Invalid or expired code");
  const challenge = Buffer.from(row.code_challenge);
  const computed = Buffer.from(b64urlSha256(input.code_verifier));
  if (
    row.client_id !== input.client_id ||
    row.redirect_uri !== input.redirect_uri ||
    (input.resource !== undefined && input.resource !== row.resource) ||
    challenge.length !== computed.length ||
    !timingSafeEqual(challenge, computed)
  )
    return oauthError("invalid_grant", "Code does not match this request");

  // One active grant per person, app and resource: reconnecting replaces the old one.
  const { data: previous } = await admin
    .from("oauth_grants")
    .select("id")
    .eq("user_id", row.user_id)
    .eq("client_id", row.client_id)
    .eq("resource", row.resource)
    .is("revoked_at", null);
  for (const p of previous ?? []) await revokeGrant(p.id, "replaced");

  let session: Awaited<ReturnType<typeof mintSessionForUser>>;
  try {
    session = await mintSessionForUser(row.user_id);
  } catch (error) {
    logger.error("oauth.session_mint_failed", { cause: error });
    return oauthError("server_error", "Could not start the session", 500);
  }
  const grantId = randomUUID();
  const { error } = await admin.from("oauth_grants").insert({
    id: grantId,
    user_id: row.user_id,
    workspace_id: row.workspace_id,
    client_id: row.client_id,
    client_name: row.client_name,
    client_host: hostOf(row.client_id),
    scopes: row.scopes,
    resource: row.resource,
    session_ciphertext: sealSession(grantId, session),
  });
  if (error) {
    logger.error("oauth.grant_insert_failed", { dbCode: error.code });
    return oauthError("server_error", "Could not save the connection", 500);
  }
  logger.info("oauth.grant_created", { grant_id: grantId, client: hostOf(row.client_id) });
  return { status: 200, body: await issueTokens(grantId, row.scopes) };
}

async function exchangeRefresh(fields: Record<string, string>): Promise<TokenResult> {
  const parsed = refreshGrantSchema.safeParse(fields);
  if (!parsed.success) return oauthError("invalid_request", "Missing or malformed parameters");
  const input = parsed.data;
  const admin = createAdminClient();
  const now = new Date().toISOString();
  const hash = sha256hex(input.refresh_token);
  const { data: token } = await admin
    .from("oauth_tokens")
    .update({ used_at: now })
    .eq("token_hash", hash)
    .eq("kind", "refresh")
    .is("used_at", null)
    .gt("expires_at", now)
    .select("grant_id")
    .maybeSingle();
  if (!token) {
    // A rotated refresh token used again means it leaked: the whole grant goes (OAuth 2.1 §4.3.1).
    // ponytail: no grace window; a client that retries a refresh after a network drop reconnects.
    const { data: used } = await admin
      .from("oauth_tokens")
      .select("grant_id, used_at")
      .eq("token_hash", hash)
      .maybeSingle();
    if (used?.used_at) await revokeGrant(used.grant_id, "refresh_reuse");
    return oauthError("invalid_grant", "Invalid or expired refresh token");
  }
  const grant = await activeGrant(token.grant_id);
  if (
    !grant ||
    grant.client_id !== input.client_id ||
    (input.resource !== undefined && input.resource !== grant.resource)
  )
    return oauthError("invalid_grant", "Invalid refresh token for this client");
  return { status: 200, body: await issueTokens(grant.id, grant.scopes) };
}

async function issueTokens(grantId: string, scopes: string[]) {
  const access = `elise_at_${randomBytes(32).toString("base64url")}`;
  const refresh = `elise_rt_${randomBytes(32).toString("base64url")}`;
  const admin = createAdminClient();
  const now = Date.now();
  const { error } = await admin.from("oauth_tokens").insert([
    {
      token_hash: sha256hex(access),
      grant_id: grantId,
      kind: "access",
      expires_at: new Date(now + ACCESS_TTL_S * 1000).toISOString(),
    },
    {
      token_hash: sha256hex(refresh),
      grant_id: grantId,
      kind: "refresh",
      expires_at: new Date(now + REFRESH_TTL_MS).toISOString(),
    },
  ]);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not issue tokens", { cause: error });
  // Expired tokens of this grant are no longer useful, not even for reuse detection.
  await admin
    .from("oauth_tokens")
    .delete()
    .eq("grant_id", grantId)
    .lt("expires_at", new Date(now).toISOString());
  return {
    access_token: access,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_S,
    refresh_token: refresh,
    scope: scopes.join(" "),
  };
}

/** RFC 7009: revoking either token ends the whole connection. Unknown tokens are not an error. */
export async function revokeToken(token: string): Promise<void> {
  const { data } = await createAdminClient()
    .from("oauth_tokens")
    .select("grant_id")
    .eq("token_hash", sha256hex(token))
    .maybeSingle();
  if (data) await revokeGrant(data.grant_id, "user");
}

// ---------------------------------------------------------------------------------------------
// Resource side: who is calling, with what

export interface ExternalCaller {
  auth: AuthContext;
  grant: { id: string; clientName: string; clientHost: string; scopes: string[] };
}

/**
 * Resolves a bearer token for one resource. null = 401 (unknown, expired, revoked, or issued for
 * another resource). Membership loss is a 403 (PERMISSION_DENIED). Checked on every request.
 */
export async function authenticateBearer(
  header: string | null,
  resource: string,
): Promise<ExternalCaller | null> {
  const token = /^Bearer ([A-Za-z0-9._~+/=-]{20,200})$/.exec(header ?? "")?.[1];
  if (!token) return null;
  const admin = createAdminClient();
  const { data: row } = await admin
    .from("oauth_tokens")
    .select("grant_id")
    .eq("token_hash", sha256hex(token))
    .eq("kind", "access")
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (!row) return null;
  const grant = await activeGrant(row.grant_id);
  if (!grant || grant.resource !== resource) return null;
  const accessToken = await sessionFor(grant);
  if (!accessToken) return null;
  const auth = await loadAuthContext(
    createClientForAccessToken(accessToken),
    grant.user_id,
    null,
    grant.workspace_id,
  );
  // At most one write every five minutes per grant.
  if (!grant.last_used_at || Date.now() - Date.parse(grant.last_used_at) > 300_000)
    void admin
      .from("oauth_grants")
      .update({ last_used_at: new Date().toISOString() })
      .eq("id", grant.id)
      .then(() => undefined);
  return {
    auth,
    grant: {
      id: grant.id,
      clientName: grant.client_name,
      clientHost: grant.client_host,
      scopes: grant.scopes,
    },
  };
}

async function activeGrant(id: string): Promise<OAuthGrantRow | null> {
  const { data } = await createAdminClient()
    .from("oauth_grants")
    .select("*")
    .eq("id", id)
    .is("revoked_at", null)
    .maybeSingle();
  return data;
}

interface StoredSession {
  a: string;
  r: string;
  e: number | null;
}

const sessionContext = (grantId: string) => `oauth_grant:${grantId}`;

function sealSession(
  grantId: string,
  s: { accessToken: string; refreshToken: string; expiresAt: number | null },
) {
  const stored: StoredSession = { a: s.accessToken, r: s.refreshToken, e: s.expiresAt };
  return encrypt(JSON.stringify(stored), sessionContext(grantId));
}

const openSession = (grant: Pick<OAuthGrantRow, "id" | "session_ciphertext">) =>
  grant.session_ciphertext
    ? (JSON.parse(decrypt(grant.session_ciphertext, sessionContext(grant.id))) as StoredSession)
    : null;

/** The person's Supabase access token for this grant, refreshed (compare-and-set) near expiry. */
async function sessionFor(grant: OAuthGrantRow): Promise<string | null> {
  const stored = openSession(grant);
  if (!stored) return null;
  if (!stored.e || stored.e * 1000 - Date.now() > SESSION_MARGIN_MS) return stored.a;
  const fresh = await refreshSupabaseSession(stored.r);
  const admin = createAdminClient();
  if (!fresh) {
    // Another request may have rotated it a moment ago: use theirs before giving up.
    const latest = await activeGrant(grant.id);
    if (latest && latest.session_version !== grant.session_version)
      return openSession(latest)?.a ?? null;
    await revokeGrant(grant.id, "session_lost");
    return null;
  }
  await admin
    .from("oauth_grants")
    .update({
      session_ciphertext: sealSession(grant.id, fresh),
      session_version: grant.session_version + 1,
    })
    .eq("id", grant.id)
    .eq("session_version", grant.session_version);
  return fresh.accessToken;
}

/** Ends a connection: no token works from now on, and its Supabase session is signed out. */
export async function revokeGrant(
  grantId: string,
  reason: NonNullable<OAuthGrantRow["revoked_reason"]>,
  userId?: string,
): Promise<boolean> {
  const admin = createAdminClient();
  let query = admin
    .from("oauth_grants")
    .update({ revoked_at: new Date().toISOString(), revoked_reason: reason })
    .eq("id", grantId)
    .is("revoked_at", null);
  if (userId) query = query.eq("user_id", userId);
  const { data } = await query.select("id, session_ciphertext").maybeSingle();
  if (!data) return false;
  await admin.from("oauth_tokens").delete().eq("grant_id", grantId);
  const session = (() => {
    try {
      return openSession(data);
    } catch {
      return null;
    }
  })();
  if (session) await admin.auth.admin.signOut(session.a, "local").catch(() => undefined);
  await admin.from("oauth_grants").update({ session_ciphertext: null }).eq("id", grantId);
  logger.info("oauth.grant_revoked", { grant_id: grantId, reason });
  return true;
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return "invalid";
  }
}
