import {
  matchTaskLists,
  type CreateTaskInput,
  type Task,
  type TaskList,
  type TaskPriority,
  type TaskProvider,
  type TaskQuery,
  type UpdateTaskInput,
} from "@/core/capabilities/tasks";
import { AppError } from "@/core/errors";
import { makeExternalRef, parseExternalRef } from "@/core/providers/refs";
import { addDays } from "@/core/time";
import type {
  ConnectionRef,
  CredentialVault,
  StoredCredential,
} from "@/infrastructure/providers/google/credentials";

import { refreshTodoistToken, TODOIST_API, type FetchLike, type TodoistOAuthConfig } from "./oauth";

/**
 * Todoist as a TaskProvider (ADR-148), on the unified API v1. Projects are lists (the Inbox is
 * the default), sub-tasks are Todoist's own `parent_id`, and priority is Todoist's own (p1 =
 * ELISE high). Labels stay ELISE's layer, like Google's (ADR-050).
 */

const REFRESH_MARGIN_MS = 60_000;
/** Pages of 200; enough for any real open-task account. */
const MAX_PAGES = 10;
/** Todoist answers completed tasks for at most a 3-month window per call. */
const COMPLETED_WINDOW_DAYS = 89;

/** A valid access token for one connection; refreshes and rotates; fails closed when revoked. */
export class TodoistTokenProvider {
  private cached: StoredCredential | null = null;
  constructor(
    private readonly ref: ConnectionRef,
    private readonly deps: {
      vault: CredentialVault;
      config: () => TodoistOAuthConfig;
      onReauthorizationRequired: (ref: ConnectionRef, code: string) => Promise<void>;
      fetchImpl?: FetchLike;
      now?: () => number;
    },
  ) {}

  async accessToken(forceRefresh = false): Promise<string> {
    const now = this.deps.now?.() ?? Date.now();
    const current = this.cached ?? (await this.deps.vault.read(this.ref));
    if (!current) return this.reauthorize("missing_credentials");
    this.cached = current;
    if (!forceRefresh && Date.parse(current.accessTokenExpiresAt) - REFRESH_MARGIN_MS > now)
      return current.accessToken;
    // A legacy app's token has no refresh: once refused, only reconnecting helps.
    if (!current.refreshToken) return this.reauthorize("invalid_grant");
    // ponytail: no refresh lease; two concurrent refreshes of a rotating token can race (one
    // loses → reconnect). Add the lease Google uses if that shows up in the logs.
    try {
      const t = await refreshTodoistToken(
        this.deps.config(),
        current.refreshToken,
        this.deps.fetchImpl,
        now,
      );
      const next: StoredCredential = {
        accessToken: t.accessToken,
        accessTokenExpiresAt: t.expiresAt.toISOString(),
        refreshToken: t.refreshToken ?? current.refreshToken,
        scopes: current.scopes,
      };
      await this.deps.vault.write(this.ref, next);
      this.cached = next;
      return next.accessToken;
    } catch (error) {
      if (error instanceof AppError && error.code === "AUTH_EXPIRED")
        await this.deps.onReauthorizationRequired(this.ref, "invalid_grant");
      throw error;
    }
  }

  private async reauthorize(code: string): Promise<never> {
    await this.deps.onReauthorizationRequired(this.ref, code);
    throw new AppError("AUTH_EXPIRED", "This Todoist account needs to be reconnected", {
      recovery: "reconnect",
    });
  }
}

export interface TProject {
  id: string;
  name: string;
  inbox_project?: boolean;
  is_inbox_project?: boolean;
  is_archived?: boolean;
}

export interface TTask {
  id: string;
  content: string;
  description?: string;
  project_id: string;
  parent_id?: string | null;
  /** 1 normal … 4 urgent (Todoist's p1). */
  priority?: number;
  child_order?: number;
  checked?: boolean;
  is_deleted?: boolean;
  added_at?: string;
  updated_at?: string | null;
  completed_at?: string | null;
  due?: { date: string; is_recurring?: boolean } | null;
}

const FROM_PRIORITY: Record<number, TaskPriority> = { 4: "high", 3: "medium", 2: "low" };
const TO_PRIORITY: Record<TaskPriority, number> = { high: 4, medium: 3, low: 2 };

export interface TodoistConnectionInfo {
  connectionId: string;
  label: string;
}

export function normalizeTodoistTask(
  t: TTask,
  project: TProject | undefined,
  conn: TodoistConnectionInfo,
): Task {
  const added = t.added_at ?? new Date(0).toISOString();
  const ref = (id: string) => makeExternalRef(conn.connectionId, "task", id);
  return {
    id: ref(t.id),
    title: t.content.trim() || "(untitled)",
    description: t.description || null,
    notes: null,
    status: t.checked ? "completed" : "pending",
    priority: FROM_PRIORITY[t.priority ?? 1] ?? null,
    category: null,
    parentId: t.parent_id ? ref(t.parent_id) : null,
    ...(t.child_order !== undefined ? { position: String(t.child_order).padStart(8, "0") } : {}),
    dueDate: t.due?.date ? t.due.date.slice(0, 10) : null,
    completedAt: t.checked ? (t.completed_at ?? t.updated_at ?? added) : null,
    createdAt: added,
    updatedAt: t.updated_at ?? added,
    provenance: {
      providerKey: "todoist",
      connectionId: conn.connectionId,
      externalId: t.id,
      source: conn.label,
      listId: makeExternalRef(conn.connectionId, "list", t.project_id),
      listName: project?.name ?? "Todoist",
      url: `https://app.todoist.com/app/task/${encodeURIComponent(t.id)}`,
    },
  };
}

const isInbox = (p: TProject) => Boolean(p.inbox_project || p.is_inbox_project);

function unsupported(field: string): AppError {
  return new AppError("VALIDATION_ERROR", `Todoist doesn't support ${field}. Leave it out.`, {
    recovery: "review",
  });
}

export class TodoistTasksProvider implements TaskProvider {
  private projects: Promise<TProject[]> | null = null;

  constructor(
    private readonly conn: TodoistConnectionInfo,
    private readonly tokens: Pick<TodoistTokenProvider, "accessToken">,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  /** One API call; a 401 refreshes the token once (Todoist's 477 = expired token). */
  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
    opts: { notFoundAsNull?: boolean } = {},
  ): Promise<T | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.tokens.accessToken(attempt > 0);
      let res: Response;
      try {
        res = await this.fetchImpl(`${TODOIST_API}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body !== undefined ? { "content-type": "application/json" } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
      } catch (cause) {
        throw new AppError("PROVIDER_UNAVAILABLE", "Todoist did not respond", { cause });
      }
      if (res.status === 401 && attempt === 0) continue;
      if (res.status === 404 && opts.notFoundAsNull) return null;
      if (res.status === 401 || res.status === 403)
        throw new AppError("AUTH_EXPIRED", "This Todoist account needs to be reconnected", {
          recovery: "reconnect",
        });
      if (res.status === 404)
        throw new AppError("NOT_FOUND", "That no longer exists in Todoist", { recovery: "review" });
      if (res.status === 429)
        throw new AppError("RATE_LIMITED", "Todoist is busy; try again in a minute", {
          recovery: "retry",
        });
      if (!res.ok)
        throw new AppError("PROVIDER_UNAVAILABLE", "Todoist refused the request", {
          details: { providerCode: String(res.status) },
        });
      if (res.status === 204) return null;
      return (await res.json().catch(() => null)) as T | null;
    }
    return null;
  }

  /** Every page of a cursor-paginated list. */
  private async pages<T>(path: string, key: "results" | "items" = "results"): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const sep = path.includes("?") ? "&" : "?";
      const r: Record<string, unknown> | null = await this.call<Record<string, unknown>>(
        "GET",
        `${path}${sep}limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      );
      out.push(...((r?.[key] as T[] | undefined) ?? []));
      cursor = (r?.next_cursor as string | null | undefined) ?? null;
      if (!cursor) break;
    }
    return out;
  }

  private allProjects(): Promise<TProject[]> {
    this.projects ??= this.pages<TProject>("/projects").then((ps) =>
      ps.filter((p) => !p.is_archived).sort((a, b) => Number(isInbox(b)) - Number(isInbox(a))),
    );
    return this.projects;
  }

  private async project(id: string) {
    return (await this.allProjects()).find((p) => p.id === id);
  }

  private parse(ref: string, kind: "task" | "list"): string {
    const parsed = parseExternalRef(ref);
    if (!parsed || parsed.connectionId !== this.conn.connectionId || parsed.parts[0] !== kind)
      throw new AppError(
        "VALIDATION_ERROR",
        `That ${kind === "task" ? "task" : "task list"} does not belong to this account`,
        { recovery: "review" },
      );
    return parsed.parts[1]!;
  }

  private async normalize(t: TTask) {
    return normalizeTodoistTask(t, await this.project(t.project_id), this.conn);
  }

  async listLists(): Promise<TaskList[]> {
    return (await this.allProjects()).map((p, i) => ({
      id: makeExternalRef(this.conn.connectionId, "list", p.id),
      name: p.name,
      isDefault: i === 0,
      provenance: {
        providerKey: "todoist",
        connectionId: this.conn.connectionId,
        source: this.conn.label,
      },
    }));
  }

  async renameList(listRef: string, name: string): Promise<TaskList> {
    const id = this.parse(listRef, "list");
    await this.call("POST", `/projects/${encodeURIComponent(id)}`, { name: name.trim() });
    this.projects = null;
    const list = (await this.listLists()).find((l) => l.id === listRef);
    if (!list) throw new AppError("NOT_FOUND", "That list doesn't exist", { recovery: "review" });
    return list;
  }

  async list(query: TaskQuery): Promise<Task[]> {
    const [open, done] = await Promise.all([
      query.status === "completed" ? [] : this.pages<TTask>("/tasks"),
      query.status === "open"
        ? []
        : this.pages<TTask>(
            `/tasks/completed/by_completion_date?since=${encodeURIComponent(
              `${addDays(new Date().toISOString().slice(0, 10), -COMPLETED_WINDOW_DAYS)}T00:00:00Z`,
            )}&until=${encodeURIComponent(new Date().toISOString())}`,
            "items",
          ),
    ]);
    const tasks = await Promise.all(
      [...open, ...done.map((t) => ({ ...t, checked: true }))]
        .filter((t) => !t.is_deleted)
        .map((t) => this.normalize(t)),
    );
    const search = query.search?.toLowerCase();
    return tasks
      .filter(
        (t) =>
          (!query.dueFrom || (t.dueDate !== null && t.dueDate >= query.dueFrom)) &&
          (!query.dueTo || (t.dueDate !== null && t.dueDate <= query.dueTo)) &&
          (!query.noDueDate || !t.dueDate) &&
          (!search ||
            t.title.toLowerCase().includes(search) ||
            (t.description ?? "").toLowerCase().includes(search)),
      )
      .sort((a, b) =>
        query.status === "completed"
          ? (b.completedAt ?? "").localeCompare(a.completedAt ?? "")
          : (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"),
      )
      .slice(0, query.limit);
  }

  async get(taskId: string): Promise<Task | null> {
    const id = this.parse(taskId, "task");
    const t = await this.call<TTask>("GET", `/tasks/${encodeURIComponent(id)}`, undefined, {
      notFoundAsNull: true,
    });
    return t && !t.is_deleted ? this.normalize(t) : null;
  }

  /** A project of this account by its ref or its name ("Trabajo"). */
  private async resolveList(ref: string): Promise<string> {
    if (parseExternalRef(ref)) return this.parse(ref, "list");
    const projects = await this.allProjects();
    const matches = matchTaskLists(projects, ref);
    if (matches.length === 1) return matches[0]!.id;
    throw new AppError(
      "VALIDATION_ERROR",
      matches.length
        ? `Several projects in ${this.conn.label} match "${ref}": ${matches.map((l) => l.name).join(", ")}. Ask which one.`
        : `${this.conn.label} has no project called "${ref}". Projects: ${projects.map((p) => p.name).join(", ")}.`,
      { recovery: "review" },
    );
  }

  async create(input: CreateTaskInput): Promise<Task> {
    if (input.category) throw unsupported("categories");
    const body: Record<string, unknown> = { content: input.title };
    const description = [input.description, input.notes].filter(Boolean).join("\n\n");
    if (description) body.description = description;
    // A sub-task joins its parent's project at Todoist; no project needed.
    if (input.parentTaskId) body.parent_id = this.parse(input.parentTaskId, "task");
    else if (input.list) body.project_id = await this.resolveList(input.list);
    if (input.priority) body.priority = TO_PRIORITY[input.priority];
    if (input.dueDate) body.due_date = input.dueDate;
    const created = await this.call<TTask>("POST", "/tasks", body);
    if (!created) throw new AppError("PROVIDER_UNAVAILABLE", "Todoist didn't create the task");
    return this.normalize(created);
  }

  async update(input: UpdateTaskInput): Promise<Task> {
    if (input.category) throw unsupported("categories");
    if (input.status === "in_progress" || input.status === "cancelled")
      throw unsupported(`the "${input.status}" status`);
    const id = this.parse(input.taskId, "task");
    if (input.list)
      await this.call("POST", `/tasks/${encodeURIComponent(id)}/move`, {
        project_id: await this.resolveList(input.list),
      });
    if (input.status === "pending") await this.reopen(input.taskId);
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.content = input.title;
    if (input.description !== undefined) body.description = input.description ?? "";
    else if (input.notes !== undefined) body.description = input.notes ?? "";
    if (input.priority !== undefined)
      body.priority = input.priority ? TO_PRIORITY[input.priority] : 1;
    if (input.dueDate !== undefined)
      Object.assign(body, input.dueDate ? { due_date: input.dueDate } : { due_string: "no date" });
    if (Object.keys(body).length) {
      const t = await this.call<TTask>("POST", `/tasks/${encodeURIComponent(id)}`, body);
      if (t) return this.normalize(t);
    }
    const current = await this.get(input.taskId);
    if (!current)
      throw new AppError("NOT_FOUND", "That task no longer exists", { recovery: "review" });
    return current;
  }

  /** Todoist's close: a recurring task moves to its next date instead of completing. */
  async complete(taskId: string): Promise<Task> {
    const current = await this.existing(taskId);
    await this.call("POST", `/tasks/${encodeURIComponent(this.parse(taskId, "task"))}/close`);
    return (
      (await this.get(taskId)) ?? {
        ...current,
        status: "completed",
        completedAt: new Date().toISOString(),
      }
    );
  }

  async reopen(taskId: string): Promise<Task> {
    await this.call("POST", `/tasks/${encodeURIComponent(this.parse(taskId, "task"))}/reopen`);
    return this.existing(taskId);
  }

  /** Todoist deletes permanently (and its sub-tasks); the policy engine asks first. */
  async archive(taskId: string): Promise<Task> {
    const current = await this.existing(taskId);
    await this.call("DELETE", `/tasks/${encodeURIComponent(this.parse(taskId, "task"))}`);
    return current;
  }

  private async existing(taskId: string): Promise<Task> {
    const t = await this.get(taskId);
    if (!t) throw new AppError("NOT_FOUND", "That task no longer exists", { recovery: "review" });
    return t;
  }
}
