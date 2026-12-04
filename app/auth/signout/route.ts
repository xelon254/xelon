import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getRequestOrigin } from "@/lib/auth/paths";
import { getSupabaseEnv } from "@/lib/supabase/config";

export async function POST(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/", getRequestOrigin(request)), {
    status: 303,
  });

  const env = getSupabaseEnv();
  if (!env) {
    return response;
  }

  try {
    // Bind cookie writes to the redirect response so the session is cleared
    // even though we return a redirect rather than the route's default body.
    const supabase = createServerClient(env.url, env.anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    });

    await supabase.auth.signOut();
  } catch {
    // Redirect anyway; the client-side session check will catch any residue.
  }

  return response;
}