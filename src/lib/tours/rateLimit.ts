/**
 * Small in-memory rate limiter, per key (usually an IP address).
 *
 * In-memory means per serverless instance, so this is a speed bump against
 * someone guessing promo codes in a loop, not a hard guarantee. That is all
 * the promo endpoint needs: a wrong guess reveals nothing but "not valid".
 */
interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

export function rateLimit(
  key: string,
  opts: { limit: number; windowMs: number; now?: number }
): { allowed: boolean; retryAfterSeconds: number } {
  const now = opts.now ?? Date.now();
  const bucket = buckets.get(key);

  if (!bucket || bucket.resetAt <= now) {
    // Keep the map from growing without bound on a long-lived instance.
    if (buckets.size > 5000) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
    }
    buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  bucket.count += 1;
  if (bucket.count > opts.limit) {
    return { allowed: false, retryAfterSeconds: Math.ceil((bucket.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-nf-client-connection-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]
    ?? request.headers.get("x-real-ip");
  return forwarded?.trim() || "unknown";
}

/** Tests only. */
export function resetRateLimits(): void {
  buckets.clear();
}
