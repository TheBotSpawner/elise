import { notFound } from "../../../../external-http";
import { runTool, withCaller } from "../../../shared";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ACTIONS = { complete: "tasks_complete", reopen: "tasks_reopen" } as const;

/** POST /api/v1/tasks/{id}/complete | /reopen. tasks:write. Honors Idempotency-Key. */
export async function POST(
  request: Request,
  { params }: RouteContext<"/api/v1/tasks/[id]/[action]">,
) {
  const { id, action } = await params;
  const tool = ACTIONS[action as keyof typeof ACTIONS];
  if (!tool) return notFound();
  return withCaller(request, (ctx) => runTool(ctx, request, tool, { taskId: id }));
}
