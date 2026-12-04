import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getRequestOrigin } from "@/lib/auth/paths";

import { getSupabaseEnv } from "./config";

const AUTH_ROUTES = new Set(["/login", "/signup"]);

export async function updateSession(request: NextRequest) {
  const env = getSupabaseEnv();

  // Allow the public site to run before Supabase keys are added.
  if (!env) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // Do not remove: getUser() validates the token and triggers a cookie refresh.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname, search } = request.nextUrl;
  const isDashboard = pathname.startsWith("/dashboard");
  const isAdmin = pathname.startsWith("/admin");

  if ((isDashboard || isAdmin) && !user) {
    const redirectUrl = new URL("/login", getRequestOrigin(request));
    redirectUrl.searchParams.set("next", `${pathname}${search}`);
    return withSessionCookies(response, NextResponse.redirect(redirectUrl));
  }

  if (AUTH_ROUTES.has(pathname) && user) {
    const redirectUrl = new URL("/dashboard", getRequestOrigin(request));
    return withSessionCookies(response, NextResponse.redirect(redirectUrl));
  }

  return response;
}

/**
 * Preserve refreshed auth cookies when returning a redirect response.
 */
function withSessionCookies(
  source: NextResponse,
  target: NextResponse,
): NextResponse {
  source.cookies.getAll().forEach((cookie) => {
    target.cookies.set(cookie);
  });
  return target;
}