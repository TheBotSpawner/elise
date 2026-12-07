import "server-only";

import { z } from "zod";

import { AppError } from "@/core/errors";

/**
 * OAuth Client ID Metadata Documents (ADR-142): an app's client_id is an HTTPS URL that serves
 * its name and redirect URIs. Only allowlisted hosts are fetched (no SSRF into anything else),
 * without redirects, with a short timeout and a size cap.
 */
export interface ClientMetadata {
  clientId: string;
  name: string;
  host: string;
  redirectUris: string[];
}

const MAX_BYTES = 16_384;

const documentSchema = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(100).optional(),
  redirect_uris: z.array(z.string()).min(1).max(20),
});

/** The client_id itself, before anything is fetched: https, allowlisted host, a real path. */
export function parseClientId(clientId: string, allowedHosts: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(clientId);
  } catch {
    throw new AppError("VALIDATION_ERROR", "client_id must be a URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    url.pathname === "/" ||
    url.href !== clientId
  )
    throw new AppError("VALIDATION_ERROR", "client_id is not a valid client metadata URL");
  if (!allowedHosts.includes(url.hostname))
    throw new AppError("PERMISSION_DENIED", "This app can't connect to ELISE");
  return url;
}

/** https only, no credentials or fragments: the URI the code will be sent to. */
export function isSafeRedirectUri(uri: string): boolean {
  try {
    const url = new URL(uri);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

export async function fetchClientMetadata(
  clientId: string,
  allowedHosts: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<ClientMetadata> {
  const url = parseClientId(clientId, allowedHosts);
  let body: string;
  try {
    const res = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`status ${res.status}`);
    body = await res.text();
  } catch (cause) {
    throw new AppError("PROVIDER_UNAVAILABLE", "Could not read the app's client metadata", {
      cause,
    });
  }
  if (body.length > MAX_BYTES)
    throw new AppError("VALIDATION_ERROR", "Client metadata document is too large");
  let parsed: z.infer<typeof documentSchema>;
  try {
    parsed = documentSchema.parse(JSON.parse(body));
  } catch (cause) {
    throw new AppError("VALIDATION_ERROR", "Client metadata document is invalid", { cause });
  }
  if (parsed.client_id !== clientId)
    throw new AppError("VALIDATION_ERROR", "Client metadata document is for another client");
  const redirectUris = parsed.redirect_uris.filter(isSafeRedirectUri);
  if (redirectUris.length === 0)
    throw new AppError("VALIDATION_ERROR", "Client metadata has no usable redirect URI");
  return {
    clientId,
    name: parsed.client_name ?? url.hostname,
    host: url.hostname,
    redirectUris,
  };
}
