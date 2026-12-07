import { externalApprovalStatus } from "@/application/external-tools";

import { withCaller } from "../../shared";

export const dynamic = "force-dynamic";

/** GET /api/v1/approvals/{id}: a change this app asked for, and its result once approved. */
export function GET(request: Request, { params }: RouteContext<"/api/v1/approvals/[id]">) {
  return withCaller(request, async ({ caller }) =>
    Response.json(await externalApprovalStatus(caller, (await params).id), {
      headers: { "cache-control": "no-store" },
    }),
  );
}
