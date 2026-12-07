import { jsonBody, runTool, withCaller } from "../shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Query string → tasks.list input (validated there). Unknown parameters are ignored. */
function listArgs(url: URL) {
  const q = url.searchParams;
  const args: Record<string, unknown> = {};
  for (const key of ["status", "due", "search", "priority", "label", "destination"])
    if (q.get(key)) args[key] = q.get(key);
  if (q.get("limit")) args.limit = Number(q.get("limit"));
  return args;
}

/** GET /api/v1/tasks: open tasks by default, across the person's task accounts. tasks:read */
export function GET(request: Request) {
  return withCaller(request, (ctx) =>
    runTool(ctx, request, "tasks_list", listArgs(new URL(request.url))),
  );
}

/** POST /api/v1/tasks: create one task. tasks:write. Honors Idempotency-Key. */
export function POST(request: Request) {
  return withCaller(request, async (ctx) =>
    runTool(ctx, request, "tasks_create", await jsonBody(request), 201),
  );
}
