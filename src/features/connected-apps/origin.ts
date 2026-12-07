import "server-only";

import { headers } from "next/headers";

/** The address this request reached ELISE at (only used when NEXT_PUBLIC_APP_URL is unset). */
export async function requestOrigin(): Promise<string> {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
