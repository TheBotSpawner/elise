import {
  externalAppsEnabled,
  externalUrls,
  protectedResourceMetadata,
} from "@/application/oauth-server";

import { discoveryJson, notFound, originOf } from "../../../api/external-http";

export const dynamic = "force-dynamic";

/**
 * RFC 9728 protected resource metadata (ADR-142): /api/mcp (also the bare document) and /api/v1.
 */
export async function GET(
  request: Request,
  { params }: RouteContext<"/.well-known/oauth-protected-resource/[[...path]]">,
) {
  if (!externalAppsEnabled()) return notFound();
  const origin = originOf(request);
  const { mcp, api } = externalUrls(origin);
  const path = ((await params).path ?? []).join("/");
  const resource = path === "" || path === "api/mcp" ? mcp : path === "api/v1" ? api : null;
  if (!resource) return notFound();
  return discoveryJson(protectedResourceMetadata(resource, origin));
}
