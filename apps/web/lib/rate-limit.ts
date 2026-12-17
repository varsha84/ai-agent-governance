/**
 * In-memory fixed-window rate limiter. Per server instance only, which is enough for a hackathon:
 * it stops a runaway loop, not a determined attacker.
 */
export class RateLimiter {
  private readonly hits = new Map<string, { windowStart: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Returns true if the call is allowed, and counts it. */
  allow(key: string, now = Date.now()): boolean {
    const entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      if (this.hits.size > 10_000) this.prune(now);
      this.hits.set(key, { windowStart: now, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }

  /** True if `n` more calls still fit in the current window. Counts nothing. */
  hasRoom(key: string, n: number, now = Date.now()): boolean {
    const entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) return n <= this.limit;
    return entry.count + n <= this.limit;
  }

  /** Counts `n` calls at once, all or nothing. Returns false (and counts nothing) if they don't fit. */
  allowMany(key: string, n: number, now = Date.now()): boolean {
    if (!this.hasRoom(key, n, now)) return false;
    const entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      if (this.hits.size > 10_000) this.prune(now);
      this.hits.set(key, { windowStart: now, count: n });
    } else {
      entry.count += n;
    }
    return true;
  }

  reset(): void {
    this.hits.clear();
  }

  private prune(now: number) {
    for (const [key, entry] of this.hits) {
      if (now - entry.windowStart >= this.windowMs) this.hits.delete(key);
    }
  }
}

/** POST /v1/agents: at most 10 registrations per IP per minute (architecture.md). */
export const registrationLimiter = new RateLimiter(10, 60_000);

/** POST /v1/events: at most 1,000 events per token per minute (architecture.md). */
export const eventLimiter = new RateLimiter(1000, 60_000);

/** Client IP as reported by the platform's proxy (Vercel sets x-forwarded-for). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return request.headers.get("x-real-ip")?.trim() || "unknown";
}
