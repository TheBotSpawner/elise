import { NextResponse } from "next/server";

import { externalAppsEnabled, revokeToken } from "@/application/oauth-server";

import { notFound } from "../../external-http";

export const dynamic = "force-dynamic";

/** RFC 7009 revocation: either token ends the connection. Always 200, even for unknown tokens. */
export async function POST(request: Request) {
  if (!externalAppsEnabled()) return notFound();
  const token = new URLSearchParams(await request.text()).get("token");
  if (token && token.length <= 200) await revokeToken(token);
  return new NextResponse(null, { status: 200, headers: { "cache-control": "no-store" } });
}
