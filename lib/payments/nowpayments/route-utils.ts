import type { NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

export async function getSessionUserId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user?.id ?? null;
  } catch {
    return null;
  }
}

export function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first && first.length <= 64) {
    return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length <= 64) {
    return realIp;
  }
  return "unknown";
}

/**
 * Session-cookie payment routes reject cross-site browser requests. The IPN
 * webhook intentionally does not use this helper; it is protected by the
 * NOWPayments HMAC signature instead.
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (fetchSite === "cross-site") {
    return false;
  }
  const origin = request.headers.get("origin");
  if (!origin) {
    return true;
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const headerHost = (
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      request.nextUrl.host
    )
      .split(",")[0]
      .trim()
      .toLowerCase();
    return originHost === headerHost;
  } catch {
    return false;
  }
}
