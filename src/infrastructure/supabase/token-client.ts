import "server-only";

import { createClient } from "@supabase/supabase-js";

import { supabasePublicConfig } from "@/config/env";

import type { Database } from "./database.types";
import type { ServerSupabase } from "./server";

/**
 * A Supabase client acting as one person through their own access token (a connected app's
 * session, ADR-142): publishable key + that person's JWT, so RLS applies exactly as in the UI.
 */
export function createClientForAccessToken(accessToken: string): ServerSupabase {
  const { url, publishableKey } = supabasePublicConfig();
  return createClient<Database>(url, publishableKey, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Exchanges a refresh token for a new session (Supabase rotates the refresh token). */
export async function refreshSupabaseSession(refreshToken: string) {
  const { url, publishableKey } = supabasePublicConfig();
  const anon = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session) return null;
  return {
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at ?? null,
  };
}
