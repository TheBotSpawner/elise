import { NextResponse } from "next/server";

import { InsufficientScopeError } from "@/application/external-tools";
import { handleMcpMessage } from "@/application/mcp-server";
import {
  authenticateBearer,
  externalAppsEnabled,
  externalUrls,
  type ExternalCaller,
} from "@/application/oauth-server";
import { toAppError } from "@/core/errors";
import { logger } from "@/infrastructure/observability/logger";

import { insufficientScope, notFound, originOf, unauthorized } from "../external-http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Browser origins allowed to call (DNS-rebinding protection); servers send no Origin at all. */
const CLIENT_ORIGINS = ["https://chatgpt.com", "https://claude.ai", "https://claude.com"];

const rpcError = (status: number, code: number, message: string) =>
  NextResponse.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status });

/**
 * ELISE's remote MCP endpoint (ADR-142), Streamable HTTP without sessions: one JSON-RPC message
 * per POST, a JSON answer. Every request is authenticated and scoped on its own.
 */
export async function POST(request: Request) {
  if (!externalAppsEnabled()) return notFound();
  const origin = originOf(request);
  const { issuer, mcp } = externalUrls(origin);
  const browserOrigin = request.headers.get("origin");
  if (browserOrigin && browserOrigin !== issuer && !CLIENT_ORIGINS.includes(browserOrigin))
    return rpcError(403, -32600, "Origin not allowed");

  const authorization = request.headers.get("authorization");
  let caller: ExternalCaller | null;
  try {
    caller = await authenticateBearer(authorization, mcp);
  } catch (error) {
    const e = toAppError(error);
    if (e.code === "PERMISSION_DENIED") return rpcError(403, -32600, e.message);
    logger.error("mcp.auth_failed", { reference: e.referenceId, cause: e.cause });
    return rpcError(503, -32603, "ELISE is temporarily unavailable");
  }
  if (!caller) return unauthorized(mcp, origin, Boolean(authorization));

  let message: unknown;
  try {
    message = await request.json();
  } catch {
    return rpcError(400, -32700, "Parse error");
  }
  if (Array.isArray(message)) return rpcError(400, -32600, "Batching is not supported");

  const requestId = request.headers.get("x-request-id") ?? crypto.randomUUID();
  try {
    const response = await handleMcpMessage(caller, message, {
      requestId,
      approvalsUrl: `${issuer}/approvals`,
    });
    if (!response) return new NextResponse(null, { status: 202 });
    return NextResponse.json(response, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof InsufficientScopeError) return insufficientScope(mcp, origin, error.scope);
    const e = toAppError(error);
    logger.error("mcp.failed", { reference: e.referenceId, request_id: requestId, cause: e.cause });
    return rpcError(500, -32603, "Internal error");
  }
}

/** No server-initiated streams and no sessions in this server. */
const notAllowed = () => new NextResponse(null, { status: 405, headers: { allow: "POST" } });
export const GET = notAllowed;
export const DELETE = notAllowed;
