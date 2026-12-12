import "server-only";

import { z } from "zod";

import { executeToolCall, type ToolCallOutcome } from "@/core/agents/executor";
import { getCapability } from "@/core/capabilities/registry";
import { AppError } from "@/core/errors";
import {
  EXTERNAL_DOMAINS,
  EXTERNAL_TOOL_LIST,
  externalToolByName,
  hasScope,
  type ExternalTool,
} from "@/core/external/scopes";
import { todayIn } from "@/core/time";
import { logger } from "@/infrastructure/observability/logger";
import { rateLimit } from "@/infrastructure/rate-limit";

import { availableCapabilities, createExecutorPorts, toolContext, toolRegistry } from "./elise";
import type { ExternalCaller } from "./oauth-server";

/**
 * The one way a connected app (MCP or REST, ADR-142) runs anything: an allowlisted ELISE tool,
 * if the grant has its scope, through the same executor as Chat and the UI — validation,
 * provider resolution, policy and approvals, idempotency, audit. No business logic lives here.
 */

/** Every write accepts it: the same key never runs the same write twice. */
const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{8,100}$/)
  .describe(
    "Optional. A unique value for this one change; send the same value again only when retrying it.",
  );

export interface ExternalToolSpec {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

/** Insufficient scope: the caller answers 403 with the scope that's missing. */
export class InsufficientScopeError extends AppError {
  constructor(readonly scope: string) {
    super("PERMISSION_DENIED", `This app was not given ${scope}`, { recovery: "review" });
  }
}

function inputSchemaOf(t: ExternalTool): Record<string, unknown> {
  const tool = toolRegistry.get(t.tool)!;
  const schema = z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as {
    type?: string;
    properties?: Record<string, unknown>;
  } & Record<string, unknown>;
  delete schema.$schema;
  if (t.access === "read") return schema;
  return {
    ...schema,
    type: "object",
    properties: {
      ...schema.properties,
      idempotencyKey: z.toJSONSchema(idempotencyKeySchema),
    },
  };
}

const ME: ExternalToolSpec = {
  name: "elise_me",
  title: "ELISE: who and when",
  description:
    'The connected ELISE account: name, workspace, timezone, today\'s date there, and what this app may do. Call it first to resolve relative dates ("el lunes", "mañana").',
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};

const APPROVAL: ExternalToolSpec = {
  name: "approvals_get",
  title: "ELISE: approval status",
  description:
    "Whether a change that waits for the user's approval in ELISE was approved, rejected or is still pending, and its result. Only for approvals this app requested.",
  inputSchema: {
    type: "object",
    properties: { approvalId: { type: "string", format: "uuid" } },
    required: ["approvalId"],
    additionalProperties: false,
  },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};

/** What this grant may call right now: its scopes, and only capabilities that are available. */
export async function listExternalTools(caller: ExternalCaller): Promise<ExternalToolSpec[]> {
  const bindings = await createExecutorPorts(caller.auth).loadBindings();
  const available = availableCapabilities(bindings);
  const tools = EXTERNAL_TOOL_LIST.filter(
    (t) =>
      hasScope(caller.grant.scopes, t.scope) &&
      // Internal capabilities (Nutrition) need no binding: ELISE itself implements them.
      (available.has(t.domain) || getCapability(t.domain).internal === true),
  ).map((t): ExternalToolSpec => {
    const tool = toolRegistry.get(t.tool)!;
    return {
      name: t.name,
      title: t.tool,
      description: tool.description,
      inputSchema: inputSchemaOf(t),
      annotations: {
        readOnlyHint: t.access === "read",
        destructiveHint: t.access === "delete",
        idempotentHint: t.access === "read",
        openWorldHint: false,
      },
    };
  });
  return [ME, APPROVAL, ...tools];
}

export interface ExternalCallOptions {
  requestId: string;
  idempotencyKey?: string | null;
}

/** Runs one exposed tool for this grant. Throws InsufficientScopeError / AppError. */
export async function runExternalTool(
  caller: ExternalCaller,
  name: string,
  rawArgs: unknown,
  options: ExternalCallOptions,
): Promise<ToolCallOutcome> {
  const t = externalToolByName(name);
  if (!t) throw new AppError("NOT_FOUND", `Unknown tool "${name}"`, { recovery: "review" });
  if (!hasScope(caller.grant.scopes, t.scope)) throw new InsufficientScopeError(t.scope);
  // ponytail: per-instance limits (rate-limit.ts); a shared store if abuse across instances matters.
  rateLimit(`ext:${caller.grant.id}`, 120, 60_000);
  if (t.access !== "read") rateLimit(`ext-write:${caller.grant.id}`, 30, 60_000);

  const { idempotencyKey: keyInArgs, ...args } =
    rawArgs && typeof rawArgs === "object" ? (rawArgs as Record<string, unknown>) : {};
  const key = options.idempotencyKey ?? keyInArgs;
  if (key !== undefined && key !== null && !idempotencyKeySchema.safeParse(key).success)
    throw new AppError("VALIDATION_ERROR", "idempotencyKey: 8–100 letters, digits or ._:-", {
      recovery: "review",
    });

  const started = Date.now();
  const ctx = {
    ...toolContext(caller.auth, "external"),
    external: {
      grantId: caller.grant.id,
      client: caller.grant.clientHost,
      requestId: options.requestId,
    },
  };
  const outcome = await executeToolCall(createExecutorPorts(caller.auth), ctx, {
    name: t.tool,
    args,
    idempotencyKey: typeof key === "string" ? `ext:${caller.grant.id}:${key}` : null,
  });
  logger.info("external.tool", {
    request_id: options.requestId,
    grant_id: caller.grant.id,
    client: caller.grant.clientHost,
    tool: t.name,
    status: outcome.status,
    error_code: outcome.status === "failed" ? outcome.error.code : null,
    latency_ms: Date.now() - started,
  });
  return outcome;
}

/** elise_me / GET /api/v1/me: no email, no ids beyond the workspace's. */
export async function externalIdentity(caller: ExternalCaller) {
  const { auth } = caller;
  const { data: workspace } = await auth.db
    .from("workspaces")
    .select("id, name")
    .eq("id", auth.workspaceId)
    .maybeSingle();
  return {
    name: auth.profile.displayName,
    workspace: workspace ? { id: workspace.id, name: workspace.name } : { id: auth.workspaceId },
    timezone: auth.profile.timezone,
    today: todayIn(auth.profile.timezone),
    locale: auth.profile.locale,
    scopes: caller.grant.scopes,
    domains: EXTERNAL_DOMAINS.filter((d) => caller.grant.scopes.some((s) => s.startsWith(`${d}:`))),
  };
}

/** An approval this grant asked for (never anyone else's), with the action's result once run. */
export async function externalApprovalStatus(caller: ExternalCaller, approvalId: string) {
  if (!z.uuid().safeParse(approvalId).success)
    throw new AppError("VALIDATION_ERROR", "approvalId must be a UUID", { recovery: "review" });
  const { db, workspaceId } = caller.auth;
  const { data: approval } = await db
    .from("approvals")
    .select("id, action_id, status, summary, expires_at")
    .eq("id", approvalId)
    .eq("workspace_id", workspaceId)
    .maybeSingle();
  const { data: mine } = approval
    ? await db
        .from("tool_executions")
        .select("id")
        .eq("workspace_id", workspaceId)
        .eq("action_id", approval.action_id)
        .eq("result_metadata->>grantId", caller.grant.id)
        .limit(1)
    : { data: null };
  if (!approval || !mine?.length) throw new AppError("NOT_FOUND", "Approval not found");
  const { data: action } = await db
    .from("actions")
    .select("status, error_code, result_reference")
    .eq("id", approval.action_id)
    .maybeSingle();
  return {
    approvalId: approval.id,
    status: approval.status,
    summary: approval.summary,
    expiresAt: approval.expires_at,
    action: action
      ? {
          status: action.status,
          errorCode: action.error_code,
          output: (action.result_reference as { output?: unknown } | null)?.output ?? null,
        }
      : null,
  };
}

/** A tool outcome as plain data for the app, with the next step spelled out. */
export function describeOutcome(outcome: ToolCallOutcome, approvalsUrl: string) {
  switch (outcome.status) {
    case "succeeded":
      return { ok: true, status: "succeeded" as const, result: outcome.output };
    case "approval_required":
      return {
        ok: true,
        status: "approval_required" as const,
        approvalId: outcome.approvalId,
        summary: outcome.summary,
        approveUrl: approvalsUrl,
        note: "Nothing changed yet. The user must approve this inside ELISE; then check approvals_get. Never say it was done.",
      };
    case "clarification_required":
      return {
        ok: false,
        status: "clarification_required" as const,
        question: outcome.question,
        options: outcome.options.map((o) => ({ label: o.label, account: o.account })),
        note: "Ask the user which account, then call again with `destination` set to its label.",
      };
    case "rejected":
      return {
        ok: false,
        status: "rejected" as const,
        note: "ELISE does not allow this change for that account (read-only).",
      };
    case "failed":
      return { ok: false, status: "failed" as const, error: outcome.error };
  }
}
