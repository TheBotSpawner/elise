import { authorizationServerMetadata, externalAppsEnabled } from "@/application/oauth-server";

import { discoveryJson, notFound, originOf } from "../../api/external-http";

export const dynamic = "force-dynamic";

/** RFC 8414 authorization server metadata for connected apps (ADR-142). */
export function GET(request: Request) {
  if (!externalAppsEnabled()) return notFound();
  return discoveryJson(authorizationServerMetadata(originOf(request)));
}
