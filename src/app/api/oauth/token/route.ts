import { NextResponse } from "next/server";

import { exchangeToken, externalAppsEnabled } from "@/application/oauth-server";
import { toAppError } from "@/core/errors";
import { logger } from "@/infrastructure/observability/logger";
import { rateLimit } from "@/infrastructure/rate-limit";

import { notFound } from "../../external-http";

export const dynamic = "force-dynamic";

/** OAuth token endpoint for connected apps (ADR-142): code + PKCE, and refresh. Public clients. */
export async function POST(request: Request) {
  if (!externalAppsEnabled()) return notFound();
  const headers = { "cache-control": "no-store", pragma: "no-cache" };
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return NextResponse.json(
      { error: "invalid_request", error_description: "Use application/x-www-form-urlencoded" },
      { status: 400, headers },
    );
  try {
    const form = new URLSearchParams(await request.text());
    rateLimit(`oauth-token:${form.get("client_id") ?? "?"}`, 60, 60_000);
    const { status, body } = await exchangeToken(form);
    return NextResponse.json(body, { status, headers });
  } catch (error) {
    if (toAppError(error).code === "RATE_LIMITED")
      return NextResponse.json(
        { error: "slow_down", error_description: "Too many requests" },
        { status: 429, headers },
      );
    logger.warn("oauth.token_failed", { cause: error });
    return NextResponse.json(
      { error: "temporarily_unavailable", error_description: "Try again shortly" },
      { status: 503, headers },
    );
  }
}
