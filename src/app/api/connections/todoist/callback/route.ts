import { NextResponse, type NextRequest } from "next/server";

import { getAuthContext } from "@/application/auth-context";
import { completeTodoistConnection } from "@/application/connections-service";
import { toAppError } from "@/core/errors";
import { trackEvent } from "@/infrastructure/observability/analytics";
import { logger } from "@/infrastructure/observability/logger";

/** Todoist redirects here after consent. Same guarantees as the Google and Notion callbacks. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const back = new URL("/connections", origin);
  const auth = await getAuthContext();
  if (!auth) return NextResponse.redirect(new URL("/login?next=/connections", origin));
  try {
    const connectionId = await completeTodoistConnection(auth, {
      code: searchParams.get("code"),
      state: searchParams.get("state"),
      error: searchParams.get("error"),
      origin,
      onReturnPath: (path) => (back.pathname = path),
    });
    back.searchParams.set("connected", connectionId);
    back.searchParams.set("provider", "todoist");
    trackEvent(auth, "connection_added", { provider: "todoist" });
  } catch (error) {
    const e = toAppError(error);
    logger.warn("connection.todoist_callback_failed", { code: e.code, reference: e.referenceId });
    back.searchParams.set("error", e.code);
  }
  return NextResponse.redirect(back);
}
