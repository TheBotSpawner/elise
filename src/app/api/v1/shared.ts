import "server-only";

import { NextResponse } from "next/server";

import {
  describeOutcome,
  InsufficientScopeError,
  runExternalTool,
} from "@/application/external-tools";
import {
  authenticateBearer,
  externalAppsEnabled,
  externalUrls,
  type ExternalCaller,
} from "@/application/oauth-server";
import type { ToolCallOutcome } from "@/core/agents/executor";
import { AppError, toAppError, toPublicError, type ErrorCode } from "@/core/errors";
import { logger } from "@/infrastructure/observability/logger";

import { insufficientScope, notFound, originOf, unauthorized } from "../external-http";

/**
 * ELISE public REST API v1 (ADR-142): the same grants, scopes and tools as MCP, as resources.
 * Errors are stable: { error: { code, message, retryable, recovery, referenceId } }.
 */

const STATUS: Partial<Record<ErrorCode, number>> = {
  VALIDATION_ERROR: 400,
  AUTH_ERROR: 401,
  PERMISSION_DENIED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  BUDGET_EXCEEDED: 429,
  CAPABILITY_UNAVAILABLE: 503,
  PROVIDER_UNAVAILABLE: 502,
  TIMEOUT: 504,
  AUTH_EXPIRED: 409,
};

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export const errorResponse = (error: unknown) => {
  const e = toAppError(error);
  if (e.code === "INTERNAL_ERROR")
    logger.error("api_v1.failed", { reference: e.referenceId, cause: e.cause });
  return json({ error: toPublicError(e) }, STATUS[e.code] ?? 500);
};

export interface ApiContext {
  caller: ExternalCaller;
  requestId: string;
  approvalsUrl: string;
}

/** Authenticates (resource-bound bearer token) and runs the handler; every failure is shaped. */
export async function withCaller(
  request: Request,
  handler: (ctx: ApiContext) => Promise<Response>,
): Promise<Response> {
  if (!externalAppsEnabled()) return notFound();
  const origin = originOf(request);
  const { api, issuer } = externalUrls(origin);
  const authorization = request.headers.get("authorization");
  try {
    const caller = await authenticateBearer(authorization, api);
    if (!caller) return unauthorized(api, origin, Boolean(authorization));
    return await handler({
      caller,
      requestId: request.headers.get("x-request-id") ?? crypto.randomUUID(),
      approvalsUrl: `${issuer}/approvals`,
    });
  } catch (error) {
    if (error instanceof InsufficientScopeError) return insufficientScope(api, origin, error.scope);
    return errorResponse(error);
  }
}

/** succeeded → 200/201 · approval → 202 · which account → 409 · not allowed → 403 · failed → by code. */
export function outcomeResponse(
  outcome: ToolCallOutcome,
  ctx: ApiContext,
  successStatus = 200,
): Response {
  const body = describeOutcome(outcome, ctx.approvalsUrl);
  switch (outcome.status) {
    case "succeeded":
      return json(body, successStatus);
    case "approval_required":
      return json(body, 202);
    case "clarification_required":
      return json(body, 409);
    case "rejected":
      return json(body, 403);
    case "failed":
      return json({ error: outcome.error }, STATUS[outcome.error.code] ?? 500);
  }
}

export async function runTool(
  ctx: ApiContext,
  request: Request,
  name: string,
  args: unknown,
  successStatus = 200,
) {
  const outcome = await runExternalTool(ctx.caller, name, args, {
    requestId: ctx.requestId,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
  return outcomeResponse(outcome, ctx, successStatus);
}

/** A JSON object body, or {} for an empty one. Anything else is a 400. */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    value = null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError("VALIDATION_ERROR", "Body must be a JSON object", { recovery: "review" });
  return value as Record<string, unknown>;
}
