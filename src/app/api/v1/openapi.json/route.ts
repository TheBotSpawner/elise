import { openApiDocument } from "@/application/external-openapi";
import { externalAppsEnabled } from "@/application/oauth-server";

import { discoveryJson, notFound, originOf } from "../../external-http";

export const dynamic = "force-dynamic";

/** The API contract (ADR-142), public like any API reference. */
export function GET(request: Request) {
  if (!externalAppsEnabled()) return notFound();
  return discoveryJson(openApiDocument(originOf(request)));
}
