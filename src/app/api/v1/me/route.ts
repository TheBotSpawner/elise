import { externalIdentity } from "@/application/external-tools";

import { withCaller } from "../shared";

export const dynamic = "force-dynamic";

/** Who this token acts for: name, workspace, timezone, today, scopes. Never an email. */
export function GET(request: Request) {
  return withCaller(request, async ({ caller }) =>
    Response.json(await externalIdentity(caller), { headers: { "cache-control": "no-store" } }),
  );
}
