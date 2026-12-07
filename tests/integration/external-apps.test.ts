import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

import { asUser, createTestDatabase, createUser } from "./db-harness";

/**
 * Connected apps (ADR-142, migration 071) against the real migrations: codes and tokens are
 * server-only, people read only their own grants and never the session column, and actions
 * from an external app are recorded as such.
 */
let db: PGlite;
let alice: { userId: string; workspaceId: string };
let bob: { userId: string; workspaceId: string };
let aliceGrant: string;

const as = <T>(u: { userId: string }, sql: string, args: unknown[] = []) =>
  asUser(db, u.userId, () => db.query<T & Record<string, unknown>>(sql, args));

beforeAll(async () => {
  db = await createTestDatabase();
  alice = await createUser(db, "alice-apps@example.com");
  bob = await createUser(db, "bob-apps@example.com");
  const g = await db.query<{ id: string }>(
    `insert into public.oauth_grants (user_id, workspace_id, client_id, client_name, client_host, scopes, resource, session_ciphertext)
     values ($1, $2, 'https://chatgpt.com/oauth/client.json', 'ChatGPT', 'chatgpt.com', '{tasks:read}', 'https://elise.test/api/mcp', 'v1.secret')
     returning id`,
    [alice.userId, alice.workspaceId],
  );
  aliceGrant = g.rows[0]!.id;
  await db.query(
    `insert into public.oauth_tokens (token_hash, grant_id, kind, expires_at) values ('h1', $1, 'access', now() + interval '1 hour')`,
    [aliceGrant],
  );
});

describe("connected apps tables", () => {
  it("people see their own apps, without the session", async () => {
    const mine = await as<{ client_name: string }>(
      alice,
      "select id, client_name, scopes from public.oauth_grants",
    );
    expect(mine.rows.map((r) => r.client_name)).toEqual(["ChatGPT"]);
    await expect(as(alice, "select session_ciphertext from public.oauth_grants")).rejects.toThrow();
    expect((await as(bob, "select id from public.oauth_grants")).rows).toHaveLength(0);
  });

  it("nobody changes a grant from the client: not their own scopes, not a revocation undo", async () => {
    await expect(
      as(alice, "update public.oauth_grants set scopes = '{tasks:delete}' where id = $1", [
        aliceGrant,
      ]),
    ).rejects.toThrow();
    await expect(
      as(
        bob,
        `insert into public.oauth_grants (user_id, workspace_id, client_id, client_name, client_host, scopes, resource)
         values ($1, $2, 'x', 'x', 'x', '{}', 'x')`,
        [bob.userId, bob.workspaceId],
      ),
    ).rejects.toThrow();
  });

  it("codes and tokens are server-only", async () => {
    await expect(as(alice, "select * from public.oauth_tokens")).rejects.toThrow();
    await expect(as(alice, "select * from public.oauth_authorization_codes")).rejects.toThrow();
    await expect(
      as(
        alice,
        "insert into public.oauth_tokens (token_hash, grant_id, kind, expires_at) values ('h2', $1, 'access', now())",
        [aliceGrant],
      ),
    ).rejects.toThrow();
  });

  it("actions and audit events accept origin 'external', still only as the person", async () => {
    await as(
      alice,
      `insert into public.actions (workspace_id, user_id, tool_name, capability_key, operation, risk_level, origin, status, input_snapshot, input_hash)
       values ($1, $2, 'tasks.create', 'tasks', 'create', 'low', 'external', 'executing', '{}', 'h')`,
      [alice.workspaceId, alice.userId],
    );
    await as(
      alice,
      `insert into public.audit_events (workspace_id, user_id, event_type, origin, result) values ($1, $2, 'tasks.create', 'external', 'success')`,
      [alice.workspaceId, alice.userId],
    );
    await expect(
      as(
        bob,
        `insert into public.actions (workspace_id, user_id, tool_name, capability_key, operation, risk_level, origin, status, input_snapshot, input_hash)
         values ($1, $2, 'tasks.create', 'tasks', 'create', 'low', 'external', 'executing', '{}', 'h')`,
        [alice.workspaceId, bob.userId],
      ),
    ).rejects.toThrow();
    await expect(
      db.query(
        `insert into public.actions (workspace_id, user_id, tool_name, capability_key, operation, risk_level, origin, status, input_snapshot, input_hash)
         values ($1, $2, 'tasks.create', 'tasks', 'create', 'low', 'robot', 'executing', '{}', 'h')`,
        [alice.workspaceId, alice.userId],
      ),
    ).rejects.toThrow();
  });

  it("deleting the person removes their apps and tokens", async () => {
    await db.query("delete from auth.users where id = $1", [alice.userId]);
    expect((await db.query("select 1 from public.oauth_grants")).rows).toHaveLength(0);
    expect((await db.query("select 1 from public.oauth_tokens")).rows).toHaveLength(0);
  });
});
