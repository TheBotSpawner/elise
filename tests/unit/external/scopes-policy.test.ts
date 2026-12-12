import { describe, expect, it } from "vitest";

import { executeToolCall } from "@/core/agents/executor";
import { decidePolicy } from "@/core/agents/policy";
import {
  ALL_SCOPES,
  EXTERNAL_TOOL_LIST,
  externalToolByName,
  normalizeScopes,
} from "@/core/external/scopes";

import { makeCtx, makePorts } from "../../fixtures/core-fakes";

/** ADR-142: what connected apps can reach, and the scope each tool needs. */
describe("external scopes", () => {
  it("delete is its own scope: write never implies archiving or deleting", () => {
    expect(externalToolByName("tasks_delete")?.scope).toBe("tasks:delete");
    expect(externalToolByName("notes_archive")?.scope).toBe("notes:delete");
    expect(externalToolByName("finance_archiveTransaction")?.scope).toBe("finance:delete");
    expect(externalToolByName("tasks_update")?.scope).toBe("tasks:write");
    expect(externalToolByName("finance_createTransaction")?.scope).toBe("finance:write");
    expect(externalToolByName("habits_getStats")?.scope).toBe("habits:read");
  });

  it("nothing outside the allowlist is reachable (email, calendar, home, imports, undo)", () => {
    for (const name of [
      "email_send",
      "calendar_create",
      "home_control",
      "finance_importFile",
      "finance_undoImport",
      "notes_setKnowledgeSpaces",
    ])
      expect(externalToolByName(name)).toBeNull();
    expect(
      EXTERNAL_TOOL_LIST.every((t) =>
        /^(tasks|lists|notes|habits|goals|finance|nutrition)_/.test(t.name),
      ),
    ).toBe(true);
  });

  it("unknown or injected scopes are dropped, never kept", () => {
    expect(normalizeScopes("tasks:read admin:all tasks:read finance:write offline_access")).toEqual(
      ["tasks:read", "finance:write"],
    );
    expect(normalizeScopes(undefined)).toEqual([]);
    expect(ALL_SCOPES).toHaveLength(21);
  });
});

describe("policy for external apps", () => {
  const op = (kind: "read" | "write" | "destructive", risk: "low" | "medium" | "high" = "low") => ({
    kind,
    risk,
    defaultApproval: "allow_automatically" as const,
  });

  it("reads and plain writes run; anything destructive waits for the person", () => {
    expect(decidePolicy({ operation: op("read"), origin: "external", permission: "read" })).toEqual(
      { kind: "execute" },
    );
    expect(
      decidePolicy({ operation: op("write"), origin: "external", permission: "write" }),
    ).toEqual({ kind: "execute" });
    // Even when its default would allow it automatically.
    expect(
      decidePolicy({
        operation: op("destructive", "medium"),
        origin: "external",
        permission: "write",
      }),
    ).toEqual({ kind: "require_approval", reason: "destructive" });
  });

  it("a read-only account never takes a write, whatever the app's scopes", () => {
    expect(
      decidePolicy({ operation: op("write"), origin: "external", permission: "read" }),
    ).toEqual({
      kind: "reject",
      reason: "not_permitted",
    });
  });

  it("through the real executor: an external delete is only an approval; retries don't duplicate", async () => {
    const { ports, tasks, log } = makePorts();
    const ctx = makeCtx({ origin: "external" });
    const task = await tasks.create({ title: "Gimnasio" });
    const outcome = await executeToolCall(ports, ctx, {
      name: "tasks.delete",
      args: { taskId: task.id },
    });
    expect(outcome.status).toBe("approval_required");
    expect(tasks.tasks.has(task.id)).toBe(true);
    expect(log.approvals).toHaveLength(1);

    const call = {
      name: "tasks.create",
      args: { title: "Comprar pan" },
      idempotencyKey: "ext:g1:k-123456",
    };
    await executeToolCall(ports, ctx, call);
    await executeToolCall(ports, ctx, call);
    expect([...tasks.tasks.values()].filter((t) => t.title === "Comprar pan")).toHaveLength(1);
  });
});
