import {
  createClient as createSupabaseClient,
  type SupabaseClient,
} from "@supabase/supabase-js";

import { getSupabaseEnv, SUPABASE_SETUP_MESSAGE } from "./config";

let cached: { key: string; client: SupabaseClient } | null = null;

/**
 * Cookie-free anon client for public market data routes. Avoids creating a
 * request-bound SSR client and calling auth.getUser() on every poll.
 */
export function getPublicSupabaseClient(): SupabaseClient {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error(SUPABASE_SETUP_MESSAGE);
  }

  const key = `${env.url}\n${env.anonKey}`;
  if (cached?.key === key) {
    return cached.client;
  }

  const client = createSupabaseClient(env.url, env.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cached = { key, client };
  return client;
}
