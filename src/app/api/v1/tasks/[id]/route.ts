import { jsonBody, runTool, withCaller } from "../../shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** PATCH /api/v1/tasks/{id}: change fields. tasks:write. Honors Idempotency-Key. */
export function PATCH(request: Request, { params }: RouteContext<"/api/v1/tasks/[id]">) {
  return withCaller(request, async (ctx) =>
    runTool(ctx, request, "tasks_update", {
      ...(await jsonBody(request)),
      taskId: (await params).id,
    }),
  );
}

/** DELETE /api/v1/tasks/{id}: tasks:delete. Never immediate: 202 until the person approves in ELISE. */
export function DELETE(request: Request, { params }: RouteContext<"/api/v1/tasks/[id]">) {
  return withCaller(request, async (ctx) =>
    runTool(ctx, request, "tasks_delete", { taskId: (await params).id }),
  );
}
