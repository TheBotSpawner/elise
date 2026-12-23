import { describe, expect, it } from "vitest";

import { parseExternalRef } from "@/core/providers/refs";
import {
  normalizeTodoistTask,
  TodoistTasksProvider,
  TodoistTokenProvider,
} from "@/infrastructure/providers/todoist/tasks";

const conn = { connectionId: "11111111-1111-4111-8111-111111111111", label: "Todoist" };
const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status });

describe("Todoist tasks (ADR-148)", () => {
  it("maps priority, sub-tasks, project and due date", () => {
    const t = normalizeTodoistTask(
      {
        id: "t1",
        content: "Pagar luz",
        project_id: "p1",
        parent_id: "t0",
        priority: 4,
        due: { date: "2026-12-24T10:00:00" },
      },
      { id: "p1", name: "Casa" },
      conn,
    );
    expect(t.priority).toBe("high");
    expect(t.dueDate).toBe("2026-12-24");
    expect(t.provenance.listName).toBe("Casa");
    expect(parseExternalRef(t.parentId!)?.parts).toEqual(["task", "t0"]);
    expect(
      normalizeTodoistTask({ id: "x", content: "a", project_id: "p" }, undefined, conn),
    ).toMatchObject({ priority: null, status: "pending" });
  });

  it("creates with Todoist priority, retrying once with a fresh token on 401", async () => {
    const calls: { url: string; auth: string; body?: string }[] = [];
    let first = true;
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        auth: (init?.headers as Record<string, string>).authorization,
        body: init?.body as string | undefined,
      });
      if (url.endsWith("/tasks") && first) {
        first = false;
        return json({}, 401);
      }
      if (url.includes("/projects"))
        return json({ results: [{ id: "p1", name: "Inbox", inbox_project: true }] });
      return json({ id: "t9", content: "Llamar", project_id: "p1", priority: 3 });
    };
    let n = 0;
    const provider = new TodoistTasksProvider(
      conn,
      { accessToken: async (force = false) => (force ? `fresh${++n}` : "old") },
      fetchImpl,
    );
    const task = await provider.create({ title: "Llamar", priority: "medium" });
    expect(task.priority).toBe("medium");
    const posts = calls.filter((c) => c.url.endsWith("/tasks"));
    expect(posts.map((c) => c.auth)).toEqual(["Bearer old", "Bearer fresh1"]);
    expect(JSON.parse(posts[1]!.body!)).toEqual({ content: "Llamar", priority: 3 });
  });

  it("a legacy token without refresh asks to reconnect once it's refused", async () => {
    const marked: string[] = [];
    const tokens = new TodoistTokenProvider(
      { connectionId: conn.connectionId, workspaceId: "w" },
      {
        vault: {
          read: async () => ({
            accessToken: "a",
            accessTokenExpiresAt: "2036-01-01T00:00:00Z",
            refreshToken: null,
            scopes: [],
          }),
          write: async () => {},
          remove: async () => {},
        },
        config: () => ({ clientId: "c", clientSecret: "s", redirectUri: "https://x" }),
        onReauthorizationRequired: async (_r, code) => void marked.push(code),
      },
    );
    expect(await tokens.accessToken()).toBe("a");
    await expect(tokens.accessToken(true)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    expect(marked).toEqual(["invalid_grant"]);
  });
});
