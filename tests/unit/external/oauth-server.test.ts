import { createHash } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/core/errors";

import { FakeSupabase } from "../../fixtures/fake-supabase";

/**
 * ELISE's OAuth server for connected apps (ADR-142): PKCE, single-use codes, resource-bound
 * opaque tokens, rotation with reuse detection, revocation, and two people who never cross.
 */
vi.mock("server-only", () => ({}));
process.env.NEXT_PUBLIC_APP_URL = "https://elise.test";
process.env.EXTERNAL_APPS = "on";
process.env.ELISE_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

const CHATGPT = "https://chatgpt.com/oauth/client.json";
const CLAUDE = "https://claude.ai/oauth/mcp-client.json";
const CHATGPT_CB = "https://chatgpt.com/connector_platform_oauth_redirect";
const CLAUDE_CB = "https://claude.ai/api/mcp/auth_callback";

const state = vi.hoisted(() => ({
  db: null as unknown,
  minted: 0,
  signedOut: [] as string[],
  refresh: null as null | ((rt: string) => Promise<unknown>),
  expiresAt: null as number | null,
}));
vi.mock("@/infrastructure/supabase/admin", () => ({ createAdminClient: () => state.db }));
vi.mock("@/infrastructure/supabase/desktop-session", () => ({
  mintSessionForUser: async (userId: string) => ({
    accessToken: `supabase-at-${userId}-${++state.minted}`,
    refreshToken: `supabase-rt-${userId}-${state.minted}`,
    expiresAt: state.expiresAt,
  }),
}));
vi.mock("@/infrastructure/supabase/token-client", () => ({
  createClientForAccessToken: (token: string) => ({ token }),
  refreshSupabaseSession: (rt: string) => state.refresh!(rt),
}));
vi.mock("@/infrastructure/oauth/client-metadata", () => ({
  fetchClientMetadata: async (id: string) => {
    const docs: Record<string, { name: string; host: string; uris: string[] }> = {
      [CHATGPT]: { name: "ChatGPT", host: "chatgpt.com", uris: [CHATGPT_CB] },
      [CLAUDE]: { name: "Claude", host: "claude.ai", uris: [CLAUDE_CB] },
    };
    const d = docs[id];
    if (!d) throw new AppError("PERMISSION_DENIED", "This app can't connect to ELISE");
    return { clientId: id, name: d.name, host: d.host, redirectUris: d.uris };
  },
}));
vi.mock("@/application/auth-context", () => ({
  loadAuthContext: async (db: unknown, userId: string, email: null, workspaceId: string) => ({
    db,
    userId,
    email,
    workspaceId,
    profile: { timezone: "America/Argentina/Buenos_Aires", locale: "es" },
  }),
}));

const oauth = await import("@/application/oauth-server");

const MCP = "https://elise.test/api/mcp";
const API = "https://elise.test/api/v1";
const verifier = "verifier-".padEnd(64, "x");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const alice = { userId: "alice", workspaceId: "ws-alice" };
const bob = { userId: "bob", workspaceId: "ws-bob" };
let db: FakeSupabase;

beforeEach(() => {
  db = new FakeSupabase();
  Object.assign(db, {
    auth: { admin: { signOut: async (jwt: string) => void state.signedOut.push(jwt) } },
  });
  db.defaults.oauth_grants = { revoked_at: null, session_version: 0, last_used_at: null };
  db.defaults.oauth_tokens = { used_at: null };
  db.defaults.oauth_authorization_codes = { used_at: null };
  state.db = db;
  state.signedOut = [];
  state.expiresAt = null;
  state.refresh = async () => null;
});

const params = (over: Record<string, string> = {}) => ({
  response_type: "code",
  client_id: CHATGPT,
  redirect_uri: CHATGPT_CB,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "st-1",
  scope: "tasks:read tasks:write evil:all",
  resource: MCP,
  ...over,
});

async function consent(who = alice, scopes = ["tasks:read", "tasks:write"], over = {}) {
  const check = await oauth.checkAuthorizeRequest(params(over));
  if (check.kind !== "consent") throw new Error(`no consent: ${JSON.stringify(check)}`);
  const url = new URL(await oauth.issueAuthorizationCode(who as never, check.request, scopes));
  return { url, code: url.searchParams.get("code")!, request: check.request };
}

const form = (f: Record<string, string>) => new URLSearchParams(f);
const exchange = (code: string, over: Record<string, string> = {}) =>
  oauth.exchangeToken(
    form({
      grant_type: "authorization_code",
      code,
      redirect_uri: CHATGPT_CB,
      client_id: CHATGPT,
      code_verifier: verifier,
      resource: MCP,
      ...over,
    }),
  );
async function connect(who = alice, scopes?: string[]) {
  const { code } = await consent(who, scopes);
  const res = await exchange(code);
  expect(res.status).toBe(200);
  return res.body as { access_token: string; refresh_token: string; scope: string };
}
const bearer = (t: string) => `Bearer ${t}`;

describe("discovery", () => {
  it("advertises PKCE S256, CIMD, iss in responses and only known scopes", () => {
    const m = oauth.authorizationServerMetadata();
    expect(m).toMatchObject({
      issuer: "https://elise.test",
      code_challenge_methods_supported: ["S256"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      token_endpoint_auth_methods_supported: ["none"],
    });
    expect(m).not.toHaveProperty("registration_endpoint");
    expect(oauth.protectedResourceMetadata(MCP)).toMatchObject({
      resource: MCP,
      authorization_servers: ["https://elise.test"],
    });
  });
});

describe("authorization request", () => {
  it("an unknown app or an unregistered redirect is shown, never redirected to", async () => {
    expect(
      await oauth.checkAuthorizeRequest(params({ client_id: "https://evil.example/c.json" })),
    ).toMatchObject({ kind: "error" });
    expect(
      await oauth.checkAuthorizeRequest(params({ redirect_uri: "https://evil.example/cb" })),
    ).toMatchObject({ kind: "error" });
    // Another app's callback is not this app's.
    expect(await oauth.checkAuthorizeRequest(params({ redirect_uri: CLAUDE_CB }))).toMatchObject({
      kind: "error",
    });
  });

  it("without PKCE S256 it goes back to the app with an error, state and iss", async () => {
    for (const over of [
      { code_challenge_method: "plain" } as Record<string, string>,
      { code_challenge: "short" },
      { response_type: "token" },
    ]) {
      const check = await oauth.checkAuthorizeRequest(params(over));
      expect(check.kind).toBe("redirect");
      const url = new URL((check as { url: string }).url);
      expect(url.origin + url.pathname).toBe(CHATGPT_CB);
      expect(url.searchParams.get("error")).toBe("invalid_request");
      expect(url.searchParams.get("state")).toBe("st-1");
      expect(url.searchParams.get("iss")).toBe("https://elise.test");
    }
  });

  it("only ELISE's own resources", async () => {
    const check = await oauth.checkAuthorizeRequest(
      params({ resource: "https://other.example/mcp" }),
    );
    expect(new URL((check as { url: string }).url).searchParams.get("error")).toBe(
      "invalid_target",
    );
  });

  it("requested scopes are normalized (unknown ones dropped)", async () => {
    const { request } = await consent();
    expect(request.requestedScopes).toEqual(["tasks:read", "tasks:write"]);
  });

  it("the code comes back with state and iss; only its hash is stored", async () => {
    const { url, code } = await consent();
    expect(url.searchParams.get("state")).toBe("st-1");
    expect(url.searchParams.get("iss")).toBe("https://elise.test");
    expect(JSON.stringify(db.rows("oauth_authorization_codes"))).not.toContain(code);
  });
});

describe("token endpoint", () => {
  it("the right verifier gets opaque tokens; nothing secret is stored in clear", async () => {
    const tokens = await connect();
    expect(tokens.access_token).toMatch(/^elise_at_/);
    expect(tokens.scope).toBe("tasks:read tasks:write");
    const stored = JSON.stringify([...db.tables.entries()]);
    expect(stored).not.toContain(tokens.access_token);
    expect(stored).not.toContain(tokens.refresh_token);
    expect(stored).not.toContain("supabase-at-");
  });

  it("a code works once, and only with its own verifier, client, redirect and resource", async () => {
    for (const over of [
      { code_verifier: "wrong-".padEnd(60, "y") } as Record<string, string>,
      { client_id: CLAUDE },
      { redirect_uri: CLAUDE_CB },
      { resource: API },
    ]) {
      const { code } = await consent();
      expect((await exchange(code, over)).body).toMatchObject({ error: "invalid_grant" });
      // Burned: even the right request fails now.
      expect((await exchange(code)).body).toMatchObject({ error: "invalid_grant" });
    }
    const { code } = await consent();
    expect((await exchange(code)).status).toBe(200);
    expect((await exchange(code)).body).toMatchObject({ error: "invalid_grant" });
  });

  it("expired codes fail", async () => {
    const { code } = await consent();
    for (const r of db.rows("oauth_authorization_codes")) r.expires_at = "2000-01-01T00:00:00Z";
    expect((await exchange(code)).body).toMatchObject({ error: "invalid_grant" });
  });

  it("unsupported grants and malformed requests are refused", async () => {
    expect(
      (await oauth.exchangeToken(form({ grant_type: "client_credentials" }))).body,
    ).toMatchObject({
      error: "unsupported_grant_type",
    });
    expect(
      (await oauth.exchangeToken(form({ grant_type: "authorization_code" }))).body,
    ).toMatchObject({
      error: "invalid_request",
    });
  });
});

describe("bearer tokens", () => {
  it("act as the person who approved, with exactly the scopes they chose", async () => {
    const tokens = await connect(alice, ["tasks:read"]);
    const caller = await oauth.authenticateBearer(bearer(tokens.access_token), MCP);
    expect(caller?.auth.userId).toBe("alice");
    expect(caller?.auth.workspaceId).toBe("ws-alice");
    expect(caller?.grant.scopes).toEqual(["tasks:read"]);
    // RLS client built from Alice's own Supabase session, never a privileged one.
    expect((caller?.auth.db as unknown as { token: string }).token).toMatch(/^supabase-at-alice/);
  });

  it("are bound to their resource: an MCP token is useless on the REST API", async () => {
    const tokens = await connect();
    expect(await oauth.authenticateBearer(bearer(tokens.access_token), API)).toBeNull();
  });

  it("malformed, unknown, refresh-as-access and expired tokens are rejected", async () => {
    const tokens = await connect();
    expect(await oauth.authenticateBearer(null, MCP)).toBeNull();
    expect(await oauth.authenticateBearer("Basic abc", MCP)).toBeNull();
    expect(
      await oauth.authenticateBearer(bearer("elise_at_guessed-token-value-123"), MCP),
    ).toBeNull();
    expect(await oauth.authenticateBearer(bearer(tokens.refresh_token), MCP)).toBeNull();
    for (const r of db.rows("oauth_tokens")) r.expires_at = "2000-01-01T00:00:00Z";
    expect(await oauth.authenticateBearer(bearer(tokens.access_token), MCP)).toBeNull();
  });

  it("two people, two apps: each token only ever resolves to its own person", async () => {
    const a = await connect(alice);
    const { code } = await consent(bob, ["tasks:read"], {
      client_id: CLAUDE,
      redirect_uri: CLAUDE_CB,
    });
    const b = (await exchange(code, { client_id: CLAUDE, redirect_uri: CLAUDE_CB })).body as {
      access_token: string;
    };
    expect((await oauth.authenticateBearer(bearer(a.access_token), MCP))?.auth.userId).toBe(
      "alice",
    );
    expect((await oauth.authenticateBearer(bearer(b.access_token), MCP))?.auth.userId).toBe("bob");
    // Bob can't revoke Alice's app.
    const aliceGrant = db.rows("oauth_grants").find((g) => g.user_id === "alice")!;
    expect(await oauth.revokeGrant(aliceGrant.id as string, "user", "bob")).toBe(false);
    expect(await oauth.authenticateBearer(bearer(a.access_token), MCP)).not.toBeNull();
  });
});

describe("refresh and revocation", () => {
  it("refresh rotates; reusing an old refresh token ends the whole connection", async () => {
    const first = await connect();
    const r1 = await oauth.exchangeToken(
      form({ grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: CHATGPT }),
    );
    expect(r1.status).toBe(200);
    const second = r1.body as { access_token: string; refresh_token: string };
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(await oauth.authenticateBearer(bearer(second.access_token), MCP)).not.toBeNull();

    const replay = await oauth.exchangeToken(
      form({ grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: CHATGPT }),
    );
    expect(replay.body).toMatchObject({ error: "invalid_grant" });
    expect(await oauth.authenticateBearer(bearer(second.access_token), MCP)).toBeNull();
    expect(db.rows("oauth_grants")[0]).toMatchObject({ revoked_reason: "refresh_reuse" });
  });

  it("another client can't use someone else's refresh token", async () => {
    const t = await connect();
    const r = await oauth.exchangeToken(
      form({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: CLAUDE }),
    );
    expect(r.body).toMatchObject({ error: "invalid_grant" });
  });

  it("revoking cuts access at once and signs the person's session out", async () => {
    const t = await connect();
    await oauth.revokeToken(t.refresh_token);
    expect(await oauth.authenticateBearer(bearer(t.access_token), MCP)).toBeNull();
    expect(state.signedOut).toHaveLength(1);
    expect(db.rows("oauth_tokens")).toHaveLength(0);
    expect(db.rows("oauth_grants")[0]).toMatchObject({
      session_ciphertext: null,
      revoked_reason: "user",
    });
  });

  it("connecting the same app again replaces the previous connection", async () => {
    const old = await connect();
    const fresh = await connect();
    expect(await oauth.authenticateBearer(bearer(old.access_token), MCP)).toBeNull();
    expect(await oauth.authenticateBearer(bearer(fresh.access_token), MCP)).not.toBeNull();
    expect(db.rows("oauth_grants").map((g) => g.revoked_reason ?? null)).toEqual([
      "replaced",
      null,
    ]);
  });

  it("a session near expiry is refreshed; one that can't be refreshed ends the connection", async () => {
    state.expiresAt = Math.floor(Date.now() / 1000) + 30;
    state.refresh = async () => ({
      accessToken: "supabase-at-renewed",
      refreshToken: "rt2",
      expiresAt: null,
    });
    const t = await connect();
    const caller = await oauth.authenticateBearer(bearer(t.access_token), MCP);
    expect((caller?.auth.db as unknown as { token: string }).token).toBe("supabase-at-renewed");
    expect(db.rows("oauth_grants")[0]).toMatchObject({ session_version: 1 });

    state.expiresAt = Math.floor(Date.now() / 1000) + 30;
    state.refresh = async () => null;
    const t2 = await connect();
    expect(await oauth.authenticateBearer(bearer(t2.access_token), MCP)).toBeNull();
    expect(db.rows("oauth_grants").at(-1)).toMatchObject({ revoked_reason: "session_lost" });
  });
});
