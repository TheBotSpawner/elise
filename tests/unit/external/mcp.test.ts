import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ToolCallOutcome } from "@/core/agents/executor";
import { ALL_SCOPES, EXTERNAL_TOOL_LIST } from "@/core/external/scopes";

/**
 * Connected apps over MCP (ADR-142): the tools a grant sees, scope enforcement, idempotency,
 * and the JSON-RPC surface — against ELISE's real tool registry, with the executor faked.
 */
vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  calls: [] as { ctx: Record<string, unknown>; call: Record<string, unknown> }[],
  outcome: null as unknown,
}));
vi.mock("@/core/agents/executor", async (orig) => ({
  ...(await orig<typeof import("@/core/agents/executor")>()),
  executeToolCall: async (
    _ports: unknown,
    ctx: Record<string, unknown>,
    call: Record<string, unknown>,
  ) => {
    state.calls.push({ ctx, call });
    return state.outcome;
  },
}));
vi.mock("@/application/elise", async (orig) => ({
  ...(await orig<typeof import("@/application/elise")>()),
  createExecutorPorts: () => ({
    loadBindings: async () =>
      ["tasks", "lists", "notes", "habits", "goals", "finance"].map((capability) => ({
        capability,
        enabled: true,
        connectionStatus: "connected",
      })),
  }),
}));

const { listExternalTools, runExternalTool, InsufficientScopeError } =
  await import("@/application/external-tools");
const { handleMcpMessage } = await import("@/application/mcp-server");

const caller = (scopes: string[], grantId = "grant-1") =>
  ({
    auth: {
      userId: "alice",
      workspaceId: "ws-alice",
      profile: { timezone: "America/Argentina/Buenos_Aires", locale: "es", displayName: "Alice" },
      db: {},
    },
    grant: { id: grantId, clientName: "ChatGPT", clientHost: "chatgpt.com", scopes },
  }) as never;
const ctx = { requestId: "req-1", approvalsUrl: "https://elise.test/approvals" };
const rpc = (method: string, params?: unknown, id: number | "notification" = 1) => ({
  jsonrpc: "2.0",
  ...(id === "notification" ? {} : { id }),
  method,
  ...(params ? { params } : {}),
});

beforeEach(() => {
  state.calls = [];
  state.outcome = {
    status: "succeeded",
    output: { created: { id: "t1", title: "Pan" } },
    actionId: "a1",
    providerLabel: "elise_native",
  } satisfies ToolCallOutcome;
});

describe("tools a grant sees", () => {
  it("every exposed tool has a JSON schema an MCP host can read", async () => {
    const tools = await listExternalTools(caller([...ALL_SCOPES]));
    expect(tools).toHaveLength(EXTERNAL_TOOL_LIST.length + 2);
    for (const t of tools) {
      expect(t.inputSchema).toMatchObject({ type: "object" });
      expect(() => JSON.stringify(t.inputSchema)).not.toThrow();
      expect(t.name).toMatch(/^[a-z]+_[A-Za-z]+$/);
    }
  });

  it("read-only grants only see reads; writes carry an idempotency key; deletes are flagged", async () => {
    const readOnly = (await listExternalTools(caller(["tasks:read"]))).map((t) => t.name);
    expect(readOnly).toEqual(["elise_me", "approvals_get", "tasks_list", "tasks_listLists"]);
    const all = await listExternalTools(caller(["tasks:read", "tasks:write", "tasks:delete"]));
    const create = all.find((t) => t.name === "tasks_create")!;
    expect(create.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect((create.inputSchema.properties as Record<string, unknown>).idempotencyKey).toBeDefined();
    expect(all.find((t) => t.name === "tasks_delete")!.annotations.destructiveHint).toBe(true);
    expect(all.find((t) => t.name === "tasks_list")!.annotations.readOnlyHint).toBe(true);
  });
});

describe("running a tool", () => {
  it("without the scope nothing runs", async () => {
    await expect(
      runExternalTool(caller(["tasks:read"]), "tasks_create", { title: "x" }, ctx),
    ).rejects.toBeInstanceOf(InsufficientScopeError);
    await expect(
      runExternalTool(caller(["tasks:write"]), "tasks_delete", { taskId: "t1" }, ctx),
    ).rejects.toBeInstanceOf(InsufficientScopeError);
    await expect(runExternalTool(caller(["tasks:write"]), "email_send", {}, ctx)).rejects.toThrow(
      /Unknown tool/,
    );
    expect(state.calls).toHaveLength(0);
  });

  it("runs as origin external, traced with the grant, idempotency scoped to the grant", async () => {
    await runExternalTool(
      caller(["tasks:write"]),
      "tasks_create",
      { title: "Pan", idempotencyKey: "retry-key-1" },
      ctx,
    );
    const [{ ctx: c, call }] = state.calls as [
      { ctx: Record<string, unknown>; call: Record<string, unknown> },
    ];
    expect(c.origin).toBe("external");
    expect(c.external).toEqual({ grantId: "grant-1", client: "chatgpt.com", requestId: "req-1" });
    expect(call).toEqual({
      name: "tasks.create",
      args: { title: "Pan" },
      idempotencyKey: "ext:grant-1:retry-key-1",
    });
    // Another grant with the same key is another write.
    await runExternalTool(
      caller(["tasks:write"], "grant-2"),
      "tasks_create",
      { title: "Pan", idempotencyKey: "retry-key-1" },
      ctx,
    );
    expect(state.calls[1]!.call.idempotencyKey).toBe("ext:grant-2:retry-key-1");
  });

  it("a malformed idempotency key is refused", async () => {
    await expect(
      runExternalTool(
        caller(["tasks:write"]),
        "tasks_create",
        { title: "Pan", idempotencyKey: "x" },
        ctx,
      ),
    ).rejects.toThrow(/idempotencyKey/);
  });
});

describe("MCP JSON-RPC", () => {
  it("negotiates a supported protocol version and announces tools", async () => {
    const res = (await handleMcpMessage(
      caller(["tasks:read"]),
      rpc("initialize", { protocolVersion: "2025-06-18" }),
      ctx,
    )) as { result: Record<string, unknown> };
    expect(res.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "elise" },
    });
    const newer = (await handleMcpMessage(
      caller([]),
      rpc("initialize", { protocolVersion: "2099-01-01" }),
      ctx,
    )) as { result: { protocolVersion: string } };
    expect(newer.result.protocolVersion).toBe("2025-11-25");
    expect(((res.result.instructions as string) ?? "").length).toBeLessThanOrEqual(512);
  });

  it("notifications get no answer; junk and unknown methods get JSON-RPC errors", async () => {
    expect(
      await handleMcpMessage(
        caller([]),
        rpc("notifications/initialized", undefined, "notification"),
        ctx,
      ),
    ).toBeNull();
    expect(await handleMcpMessage(caller([]), { hello: "world" }, ctx)).toMatchObject({
      error: { code: -32600 },
    });
    expect(await handleMcpMessage(caller([]), rpc("resources/list"), ctx)).toMatchObject({
      error: { code: -32601 },
    });
  });

  it("a write's result says what was created", async () => {
    const res = (await handleMcpMessage(
      caller(["tasks:write"]),
      rpc("tools/call", { name: "tasks_create", arguments: { title: "Pan" } }),
      ctx,
    )) as { result: { isError: boolean; structuredContent: unknown; content: { text: string }[] } };
    expect(res.result.isError).toBe(false);
    expect(res.result.structuredContent).toEqual({
      ok: true,
      status: "succeeded",
      result: { created: { id: "t1", title: "Pan" } },
    });
    expect(JSON.parse(res.result.content[0]!.text)).toEqual(res.result.structuredContent);
  });

  it("a delete never claims success: it points to the approval in ELISE", async () => {
    state.outcome = {
      status: "approval_required",
      approvalId: "ap-1",
      actionId: "a1",
      summary: "Delete task “Gimnasio”",
      reason: "destructive",
    } satisfies ToolCallOutcome;
    const res = (await handleMcpMessage(
      caller(["tasks:delete"]),
      rpc("tools/call", { name: "tasks_delete", arguments: { taskId: "t1" } }),
      ctx,
    )) as { result: { structuredContent: Record<string, unknown> } };
    expect(res.result.structuredContent).toMatchObject({
      status: "approval_required",
      approvalId: "ap-1",
      approveUrl: "https://elise.test/approvals",
    });
    expect(String(res.result.structuredContent.note)).toMatch(/Nothing changed yet/);
  });

  it("tool failures come back as results the model can act on; missing scope is a 403 upstream", async () => {
    state.outcome = {
      status: "failed",
      error: {
        code: "NOT_FOUND",
        message: "Task not found",
        retryable: false,
        recovery: "review",
        referenceId: "r",
      },
    } satisfies ToolCallOutcome;
    const res = (await handleMcpMessage(
      caller(["tasks:write"]),
      rpc("tools/call", { name: "tasks_update", arguments: { taskId: "nope" } }),
      ctx,
    )) as { result: { isError: boolean } };
    expect(res.result.isError).toBe(true);
    await expect(
      handleMcpMessage(
        caller(["tasks:read"]),
        rpc("tools/call", { name: "tasks_update", arguments: {} }),
        ctx,
      ),
    ).rejects.toBeInstanceOf(InsufficientScopeError);
  });
});
