/**
 * Only allow same-origin relative paths for post-auth redirects.
 * Prevents open-redirect abuse via ?next=https://evil.example
 */
export function sanitizeNextPath(
  value: string | string[] | undefined,
  fallback = "/dashboard",
): string {
  const raw = Array.isArray(value) ? value[0] : value;

  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) {
    return fallback;
  }

  return raw;
}

export function authCallbackUrl(
  origin: string,
  nextPath: string,
): string {
  return `${origin}/auth/callback?next=${encodeURIComponent(nextPath)}`;
}

/**
 * Public origin as the browser sees it. Behind a proxy Next builds
 * request.url from its internal server address, so derive the origin
 * from the forwarded headers instead.
 */
export function getRequestOrigin(request: {
  headers: { get(name: string): string | null };
  nextUrl: { protocol: string; host: string };
}): string {
  const pick = (name: string) =>
    request.headers.get(name)?.split(",")[0]?.trim() || undefined;

  const host = pick("x-forwarded-host") ?? pick("host") ?? request.nextUrl.host;
  const protocol =
    pick("x-forwarded-proto") ?? request.nextUrl.protocol.replace(/:$/, "");

  return `${protocol}://${host}`;
}
