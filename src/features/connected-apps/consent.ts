"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { requireAuthContext } from "@/application/auth-context";
import {
  checkAuthorizeRequest,
  denyAuthorization,
  issueAuthorizationCode,
  requireExternalApps,
} from "@/application/oauth-server";
import { AppError } from "@/core/errors";
import { normalizeScopes } from "@/core/external/scopes";

import { requestOrigin } from "./origin";

/**
 * The consent decision (ADR-142). The original request travels back as data and is validated
 * again from scratch — client document, exact redirect URI, PKCE — before anything is issued.
 * Web only: not exposed to ELISE Desktop's RPC.
 */
export async function decideAuthorization(form: FormData): Promise<void> {
  requireExternalApps();
  const auth = await requireAuthContext();
  const origin = await requestOrigin();
  const params = z
    .record(z.string(), z.string())
    .parse(JSON.parse(String(form.get("request") ?? "{}")));
  const check = await checkAuthorizeRequest(params, origin);
  if (check.kind === "error") throw new AppError("VALIDATION_ERROR", check.message);
  if (check.kind === "redirect") redirect(check.url);
  if (form.get("decision") !== "allow") redirect(denyAuthorization(check.request, origin));
  const scopes = normalizeScopes(form.getAll("scope").map(String));
  if (scopes.length === 0) redirect(denyAuthorization(check.request, origin));
  redirect(await issueAuthorizationCode(auth, check.request, scopes, origin));
}
