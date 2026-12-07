import "server-only";

import { NextResponse } from "next/server";

import { externalUrls } from "@/application/oauth-server";
import { ALL_SCOPES } from "@/core/external/scopes";

/** Shared HTTP pieces for connected apps (ADR-142): discovery challenges and plain errors. */

const READ_SCOPES = ALL_SCOPES.filter((s) => s.endsWith(":read")).join(" ");

export const originOf = (request: Request) => new URL(request.url).origin;

/** RFC 9728 path-inserted metadata URL for a resource ("…/api/mcp"). */
export function resourceMetadataUrl(resource: string, origin: string) {
  const { issuer } = externalUrls(origin);
  return `${issuer}/.well-known/oauth-protected-resource${new URL(resource).pathname}`;
}

export function bearerChallenge(
  resource: string,
  origin: string,
  extra: { error?: "invalid_token" | "insufficient_scope"; scope?: string } = {},
) {
  const parts = [`resource_metadata="${resourceMetadataUrl(resource, origin)}"`];
  if (extra.error) parts.push(`error="${extra.error}"`);
  parts.push(`scope="${extra.scope ?? READ_SCOPES}"`);
  return `Bearer ${parts.join(", ")}`;
}

export const unauthorized = (resource: string, origin: string, hadToken: boolean) =>
  NextResponse.json(
    { error: "unauthorized", error_description: "Sign in to ELISE to connect this app" },
    {
      status: 401,
      headers: {
        "www-authenticate": bearerChallenge(
          resource,
          origin,
          hadToken ? { error: "invalid_token" } : {},
        ),
        "cache-control": "no-store",
      },
    },
  );

export const insufficientScope = (resource: string, origin: string, scope: string) =>
  NextResponse.json(
    { error: "insufficient_scope", error_description: `This app was not given ${scope}`, scope },
    {
      status: 403,
      headers: {
        "www-authenticate": bearerChallenge(resource, origin, {
          error: "insufficient_scope",
          scope,
        }),
        "cache-control": "no-store",
      },
    },
  );

export const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

/** Public discovery documents: cacheable briefly, readable from any origin. */
export const discoveryJson = (body: unknown) =>
  NextResponse.json(body, {
    headers: { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" },
  });
