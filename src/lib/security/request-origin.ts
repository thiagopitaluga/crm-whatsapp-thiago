/** Validate browser mutations when the app is served behind a reverse proxy. */
export function hasValidSameOrigin(request: Request): boolean {
  const originHeader = request.headers.get('origin');
  if (!originHeader) return false;

  let origin: string;
  try {
    const parsed = new URL(originHeader);
    if (
      parsed.username ||
      parsed.password ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash
    )
      return false;
    origin = parsed.origin;
  } catch {
    return false;
  }

  const allowed = new Set<string>();
  try {
    allowed.add(new URL(request.url).origin);
  } catch {
    // The proxy origin below remains available when the upstream URL is internal.
  }
  const configuredSite = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configuredSite) {
    try {
      allowed.add(new URL(configuredSite).origin);
    } catch {
      // Ignore malformed optional configuration.
    }
  }

  const forwardedHost = request.headers
    .get('x-forwarded-host')
    ?.split(',')[0]
    .trim();
  const forwardedProto = request.headers
    .get('x-forwarded-proto')
    ?.split(',')[0]
    .trim();
  if (
    forwardedHost &&
    (forwardedProto === 'http' || forwardedProto === 'https')
  ) {
    try {
      allowed.add(new URL(`${forwardedProto}://${forwardedHost}`).origin);
    } catch {
      // Ignore malformed proxy headers.
    }
  }

  return allowed.has(origin);
}
